import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Executor } from '../db/client';
import { inventory, inventoryMovements, orderItems, products, stockReservations } from '../db/schema';
import { notFound, unprocessable } from '../lib/errors';
import type { AuthContext } from '../http/auth';
import { audit } from './audit';
import { notifyStaff } from './notifications';

interface InvRow {
  productId: number;
  physicalQty: number;
  reservedQty: number;
}

async function lockInventory(tx: Executor, productIds: number[]): Promise<Map<number, InvRow>> {
  const ids = [...new Set(productIds)].sort((a, b) => a - b); // consistent lock order prevents deadlocks
  if (!ids.length) return new Map();
  const rows = await tx
    .select({ productId: inventory.productId, physicalQty: inventory.physicalQty, reservedQty: inventory.reservedQty })
    .from(inventory)
    .where(inArray(inventory.productId, ids))
    .orderBy(asc(inventory.productId))
    .for('update');
  const map = new Map(rows.map((r) => [r.productId, r]));
  for (const id of ids) {
    if (!map.has(id)) {
      await tx.insert(inventory).values({ productId: id }).onConflictDoNothing();
      map.set(id, { productId: id, physicalQty: 0, reservedQty: 0 });
    }
  }
  return map;
}

async function maybeAlertLowStock(tx: Executor, productId: number, availableBefore: number, availableAfter: number) {
  const [p] = await tx.select({ name: products.name, threshold: products.lowStockThreshold }).from(products).where(eq(products.id, productId));
  if (!p) return;
  if (availableBefore > p.threshold && availableAfter <= p.threshold) {
    await notifyStaff(tx, 'inventory.manage', 'STAFF_LOW_STOCK', { productName: p.name, available: availableAfter, threshold: p.threshold }, '/admin/inventory');
  }
}

/** Checks (without reserving) that each requested quantity is currently available. */
export async function assertAvailable(tx: Executor, lines: { productId: number; quantity: number; name: string }[]) {
  const ids = lines.map((l) => l.productId);
  if (!ids.length) return;
  const rows = await tx.select().from(inventory).where(inArray(inventory.productId, ids));
  const map = new Map(rows.map((r) => [r.productId, r.physicalQty - r.reservedQty]));
  const short = lines.filter((l) => (map.get(l.productId) ?? 0) < l.quantity);
  if (short.length) {
    throw unprocessable(
      `Insufficient stock for ${short.map((s) => `${s.name} (available ${Math.max(0, map.get(s.productId) ?? 0)})`).join(', ')}.`,
      'INSUFFICIENT_STOCK',
      { products: short.map((s) => ({ productId: s.productId, requested: s.quantity, available: Math.max(0, map.get(s.productId) ?? 0) })) },
    );
  }
}

/**
 * Sets stock aside for every line of an order (when Sales accepts it, or when
 * an order is delivered again). Lines that already hold an active reservation
 * are skipped, so calling it twice is harmless.
 */
export async function reserveForOrder(tx: Executor, orderId: number) {
  const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  const existing = await tx
    .select({ orderItemId: stockReservations.orderItemId })
    .from(stockReservations)
    .where(and(eq(stockReservations.orderId, orderId), eq(stockReservations.status, 'ACTIVE')));
  const done = new Set(existing.map((e) => e.orderItemId));
  const todo = items.filter((i) => !done.has(i.id));
  const inv = await lockInventory(tx, todo.map((i) => i.productId));
  const short: string[] = [];
  for (const item of todo) {
    const row = inv.get(item.productId)!;
    if (row.physicalQty - row.reservedQty < item.quantity) {
      short.push(`${item.productName} (needs ${item.quantity}, available ${Math.max(0, row.physicalQty - row.reservedQty)})`);
    }
  }
  if (short.length) throw unprocessable(`Not enough stock in the store for ${short.join(', ')}. Record the incoming stock first.`, 'INSUFFICIENT_STOCK');
  for (const item of todo) {
    const row = inv.get(item.productId)!;
    const before = row.physicalQty - row.reservedQty;
    row.reservedQty += item.quantity;
    await tx
      .update(inventory)
      .set({ reservedQty: sql`${inventory.reservedQty} + ${item.quantity}`, updatedAt: new Date() })
      .where(eq(inventory.productId, item.productId));
    await tx.insert(stockReservations).values({ orderId, orderItemId: item.id, productId: item.productId, quantity: item.quantity });
    await maybeAlertLowStock(tx, item.productId, before, before - item.quantity);
  }
}

/** Releases active reservations (order cancelled / rejected after approval). */
export async function releaseForOrder(tx: Executor, orderId: number) {
  const active = await tx
    .select()
    .from(stockReservations)
    .where(and(eq(stockReservations.orderId, orderId), eq(stockReservations.status, 'ACTIVE')));
  if (!active.length) return;
  await lockInventory(tx, active.map((r) => r.productId));
  for (const r of active) {
    await tx
      .update(inventory)
      .set({ reservedQty: sql`${inventory.reservedQty} - ${r.quantity}`, updatedAt: new Date() })
      .where(eq(inventory.productId, r.productId));
    await tx.update(stockReservations).set({ status: 'RELEASED', releasedAt: new Date() }).where(eq(stockReservations.id, r.id));
  }
}

/**
 * Takes an order's reserved stock out of the store when the storekeeper hands
 * it to a driver. Physical and reserved stock both decrease. The partial
 * unique index on inventory_movements guarantees a reservation is never
 * deducted twice.
 */
export async function consumeForOrder(tx: Executor, orderId: number, actorId: number | null, deliveryRef: string) {
  const active = await tx
    .select()
    .from(stockReservations)
    .where(and(eq(stockReservations.orderId, orderId), eq(stockReservations.status, 'ACTIVE')));
  const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  if (active.length !== items.length) {
    throw unprocessable('Stock reservations for this order are missing or already consumed.', 'RESERVATION_STATE');
  }
  const inv = await lockInventory(tx, active.map((r) => r.productId));
  for (const r of active) {
    const row = inv.get(r.productId)!;
    row.physicalQty -= r.quantity;
    row.reservedQty -= r.quantity;
    await tx
      .update(inventory)
      .set({
        physicalQty: sql`${inventory.physicalQty} - ${r.quantity}`,
        reservedQty: sql`${inventory.reservedQty} - ${r.quantity}`,
        updatedAt: new Date(),
      })
      .where(eq(inventory.productId, r.productId));
    await tx.insert(inventoryMovements).values({
      productId: r.productId,
      movementType: 'DELIVERY',
      quantityDelta: -r.quantity,
      balanceAfter: row.physicalQty,
      referenceType: 'STOCK_RESERVATION',
      referenceId: r.id,
      reason: `Handed to driver (${deliveryRef})`,
      actorId,
    });
    await tx.update(stockReservations).set({ status: 'CONSUMED', consumedAt: new Date() }).where(eq(stockReservations.id, r.id));
  }
}

/** Puts an order's cylinders back into stock (they came back from a delivery that went wrong). */
export async function returnForOrder(tx: Executor, orderId: number, actorId: number | null, reason: string) {
  const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  const inv = await lockInventory(tx, items.map((i) => i.productId));
  for (const item of items) {
    const row = inv.get(item.productId)!;
    row.physicalQty += item.quantity;
    await tx
      .update(inventory)
      .set({ physicalQty: sql`${inventory.physicalQty} + ${item.quantity}`, updatedAt: new Date() })
      .where(eq(inventory.productId, item.productId));
    await tx.insert(inventoryMovements).values({
      productId: item.productId,
      movementType: 'RETURN',
      quantityDelta: item.quantity,
      balanceAfter: row.physicalQty,
      referenceType: 'ORDER_ITEM',
      referenceId: item.id,
      reason,
      actorId,
    });
  }
}

export async function receiveStock(
  tx: Executor,
  actor: AuthContext,
  input: { productId: number; quantity: number; supplierReference?: string | null; reason?: string | null },
) {
  const [p] = await tx.select().from(products).where(eq(products.id, input.productId));
  if (!p) throw notFound('Product');
  const inv = await lockInventory(tx, [input.productId]);
  const row = inv.get(input.productId)!;
  const balance = row.physicalQty + input.quantity;
  await tx.update(inventory).set({ physicalQty: balance, updatedAt: new Date() }).where(eq(inventory.productId, input.productId));
  const [m] = await tx
    .insert(inventoryMovements)
    .values({
      productId: input.productId,
      movementType: 'RECEIPT',
      quantityDelta: input.quantity,
      balanceAfter: balance,
      referenceType: 'RECEIPT',
      supplierReference: input.supplierReference ?? null,
      reason: input.reason ?? null,
      actorId: actor.user.id,
    })
    .returning();
  await audit(tx, actor, {
    action: 'inventory.receive',
    entityType: 'product',
    entityId: p.id,
    summary: `Received ${input.quantity} × ${p.name}${input.supplierReference ? ` (ref ${input.supplierReference})` : ''}`,
    changes: { physicalBefore: row.physicalQty, physicalAfter: balance },
  });
  return m;
}

export async function adjustStock(
  tx: Executor,
  actor: AuthContext,
  input: { productId: number; quantityDelta: number; reason: string; type?: 'ADJUSTMENT' | 'RETURN' },
) {
  const [p] = await tx.select().from(products).where(eq(products.id, input.productId));
  if (!p) throw notFound('Product');
  if (input.quantityDelta === 0) throw unprocessable('Adjustment quantity cannot be zero.');
  const inv = await lockInventory(tx, [input.productId]);
  const row = inv.get(input.productId)!;
  const balance = row.physicalQty + input.quantityDelta;
  if (balance < 0) throw unprocessable('Adjustment would make physical stock negative.', 'NEGATIVE_STOCK');
  if (balance < row.reservedQty)
    throw unprocessable(
      `Adjustment would leave ${balance} in stock but ${row.reservedQty} are reserved for approved orders.`,
      'RESERVED_STOCK',
    );
  await tx.update(inventory).set({ physicalQty: balance, updatedAt: new Date() }).where(eq(inventory.productId, input.productId));
  const type = input.type === 'RETURN' ? 'RETURN' : input.quantityDelta > 0 ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT';
  const [m] = await tx
    .insert(inventoryMovements)
    .values({
      productId: input.productId,
      movementType: type,
      quantityDelta: input.quantityDelta,
      balanceAfter: balance,
      referenceType: 'ADJUSTMENT',
      reason: input.reason,
      actorId: actor.user.id,
    })
    .returning();
  await audit(tx, actor, {
    action: 'inventory.adjust',
    entityType: 'product',
    entityId: p.id,
    summary: `Stock adjustment ${input.quantityDelta > 0 ? '+' : ''}${input.quantityDelta} × ${p.name}: ${input.reason}`,
    changes: { physicalBefore: row.physicalQty, physicalAfter: balance },
  });
  await maybeAlertLowStock(tx, p.id, row.physicalQty - row.reservedQty, balance - row.reservedQty);
  return m;
}
