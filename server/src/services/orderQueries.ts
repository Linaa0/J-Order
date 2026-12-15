import { and, asc, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import type { Executor } from '../db/client';
import {
  auditLogs,
  customers,
  deliveries,
  deliveryGroupOrders,
  deliveryGroups,
  deliveryStatusHistory,
  deliveryStops,
  drivers,
  orderItems,
  orderNotes,
  orderStatusHistory,
  orders,
  paymentMethods,
  paymentTransactions,
  payments,
  stockReservations,
  trucks,
  users,
} from '../db/schema';
import { notFound } from '../lib/errors';
import { addDays, kigaliDayStartUtc } from '../lib/time';
import type { AuthContext } from '../http/auth';

export function maskSensitive(value: string | null | undefined, auth: AuthContext | undefined): string | null {
  if (!value) return null;
  if (auth?.permissions.has('customers.view_sensitive')) return value;
  return value.length <= 3 ? '•••' : `${'•'.repeat(Math.max(3, value.length - 3))}${value.slice(-3)}`;
}

export interface OrderListFilters {
  q?: string;
  status?: string[];
  paymentStatus?: string[];
  classification?: 'SINGLE' | 'GROUPED';
  productId?: number;
  deliveryStatus?: string[];
  from?: string;
  to?: string;
  customerId?: number;
  sort?: 'createdAt' | 'total' | 'weight' | 'orderNumber' | 'preferredDate';
  dir?: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

function buildWhere(f: OrderListFilters): SQL | undefined {
  const conds: SQL[] = [];
  if (f.q?.trim()) {
    const like = `%${f.q.trim().replace(/[%_]/g, (m) => '\\' + m)}%`;
    conds.push(
      or(
        ilike(orders.orderNumber, like),
        ilike(customers.displayName, like),
        ilike(customers.tin, like),
        ilike(customers.purchaseCode, like),
        ilike(customers.phone, like),
      )!,
    );
  }
  if (f.status?.length) conds.push(inArray(orders.status, f.status as never));
  if (f.paymentStatus?.length) conds.push(inArray(orders.paymentStatus, f.paymentStatus as never));
  if (f.classification) conds.push(eq(orders.classification, f.classification));
  if (f.customerId) conds.push(eq(orders.customerId, f.customerId));
  if (f.productId) conds.push(sql`exists (select 1 from order_items oi where oi.order_id = ${orders.id} and oi.product_id = ${f.productId})`);
  if (f.deliveryStatus?.length) {
    conds.push(
      sql`exists (select 1 from delivery_stops s join deliveries d on d.id = s.delivery_id where s.order_id = ${orders.id} and d.status in (${sql.join(
        f.deliveryStatus.map((s) => sql`${s}`),
        sql`, `,
      )}) and s.id = (select max(s2.id) from delivery_stops s2 where s2.order_id = ${orders.id}))`,
    );
  }
  if (f.from) conds.push(gte(orders.createdAt, kigaliDayStartUtc(f.from)));
  if (f.to) conds.push(lt(orders.createdAt, kigaliDayStartUtc(addDays(f.to, 1))));
  return conds.length ? and(...conds) : undefined;
}

/** Latest delivery assignment per order (group, truck, driver, trip status). */
async function loadAssignments(tx: Executor, orderIds: number[]) {
  if (!orderIds.length) return new Map();
  const stopRows = await tx
    .select({
      orderId: deliveryStops.orderId,
      stopId: deliveryStops.id,
      stopStatus: deliveryStops.status,
      sequence: deliveryStops.sequence,
      plannedArrival: deliveryStops.plannedArrival,
      deliveryId: deliveries.id,
      deliveryRef: deliveries.reference,
      deliveryStatus: deliveries.status,
      plannedDate: deliveries.plannedDate,
      truckCode: trucks.code,
      truckReg: trucks.registrationNumber,
      driverName: users.fullName,
      driverPhone: drivers.phone,
    })
    .from(deliveryStops)
    .innerJoin(deliveries, eq(deliveries.id, deliveryStops.deliveryId))
    .innerJoin(trucks, eq(trucks.id, deliveries.truckId))
    .leftJoin(drivers, eq(drivers.id, deliveries.driverId))
    .leftJoin(users, eq(users.id, drivers.userId))
    .where(inArray(deliveryStops.orderId, orderIds))
    .orderBy(desc(deliveryStops.id));
  const groupRows = await tx
    .select({ orderId: deliveryGroupOrders.orderId, groupId: deliveryGroups.id, reference: deliveryGroups.reference, status: deliveryGroups.status, active: deliveryGroupOrders.active, linkId: deliveryGroupOrders.id })
    .from(deliveryGroupOrders)
    .innerJoin(deliveryGroups, eq(deliveryGroups.id, deliveryGroupOrders.groupId))
    .where(inArray(deliveryGroupOrders.orderId, orderIds))
    .orderBy(desc(deliveryGroupOrders.id));
  const map = new Map<number, any>();
  for (const id of orderIds) {
    const stop = stopRows.find((s) => s.orderId === id && s.stopStatus !== 'REMOVED') ?? null;
    const group = groupRows.find((g) => g.orderId === id && g.active) ?? groupRows.find((g) => g.orderId === id && g.status === 'COMPLETED') ?? null;
    map.set(id, {
      group: group ? { id: group.groupId, reference: group.reference, status: group.status } : null,
      delivery: stop
        ? {
            id: stop.deliveryId,
            reference: stop.deliveryRef,
            status: stop.deliveryStatus,
            plannedDate: stop.plannedDate,
            stopStatus: stop.stopStatus,
            sequence: stop.sequence,
            plannedArrival: stop.plannedArrival,
            truck: { code: stop.truckCode, registrationNumber: stop.truckReg },
            driver: stop.driverName ? { name: stop.driverName, phone: stop.driverPhone } : null,
          }
        : null,
    });
  }
  return map;
}

export async function listOrders(tx: Executor, f: OrderListFilters, auth?: AuthContext) {
  const where = buildWhere(f);
  const sortCol = {
    createdAt: orders.createdAt,
    total: orders.total,
    weight: orders.totalWeightKg,
    orderNumber: orders.orderNumber,
    preferredDate: orders.preferredDate,
  }[f.sort ?? 'createdAt'];
  const order = f.dir === 'asc' ? asc(sortCol) : desc(sortCol);
  const [{ count }] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(where);
  const rows = await tx
    .select({
      order: orders,
      customerName: customers.displayName,
      customerType: customers.customerType,
      tin: customers.tin,
      purchaseCode: customers.purchaseCode,
      customerPhone: customers.phone,
      paymentMethod: paymentMethods.name,
      payOnDelivery: paymentMethods.payOnDelivery,
    })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .innerJoin(paymentMethods, eq(paymentMethods.id, orders.paymentMethodId))
    .where(where)
    .orderBy(order, desc(orders.id))
    .limit(f.pageSize)
    .offset((f.page - 1) * f.pageSize);
  const ids = rows.map((r) => r.order.id);
  const items = ids.length
    ? await tx
        .select({ orderId: orderItems.orderId, productId: orderItems.productId, name: orderItems.productName, quantity: orderItems.quantity, lineWeightKg: orderItems.lineWeightKg, lineTotal: orderItems.lineTotal })
        .from(orderItems)
        .where(inArray(orderItems.orderId, ids))
    : [];
  const assignments = await loadAssignments(tx, ids);
  return {
    total: Number(count),
    page: f.page,
    pageSize: f.pageSize,
    rows: rows.map((r, i) => ({
      rowNumber: (f.page - 1) * f.pageSize + i + 1,
      ...r.order,
      customerName: r.customerName,
      customerType: r.customerType,
      tin: maskSensitive(r.tin, auth),
      purchaseCode: maskSensitive(r.purchaseCode, auth),
      customerPhone: auth?.permissions.has('customers.view') ? r.customerPhone : null,
      paymentMethod: r.paymentMethod,
      payOnDelivery: r.payOnDelivery,
      outstanding: (Number(r.order.total) - Number(r.order.amountPaid)).toFixed(2),
      items: items.filter((it) => it.orderId === r.order.id),
      ...assignments.get(r.order.id),
    })),
  };
}

/** Full order detail for staff (or the owning customer, with internal data removed). */
export async function getOrderDetail(tx: Executor, orderId: number, auth: AuthContext, asCustomer = false) {
  const [row] = await tx
    .select({ order: orders, customer: customers, method: paymentMethods })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .innerJoin(paymentMethods, eq(paymentMethods.id, orders.paymentMethodId))
    .where(eq(orders.id, orderId));
  if (!row) throw notFound('Order');
  if (asCustomer && row.order.customerId !== auth.customerId) throw notFound('Order');

  const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(asc(orderItems.id));
  const payRows = await tx
    .select({ p: payments, method: paymentMethods.name, verifiedBy: users.fullName })
    .from(payments)
    .innerJoin(paymentMethods, eq(paymentMethods.id, payments.methodId))
    .leftJoin(users, eq(users.id, payments.verifiedById))
    .where(eq(payments.orderId, orderId))
    .orderBy(asc(payments.id));
  const history = await tx
    .select({ h: orderStatusHistory, actor: users.fullName })
    .from(orderStatusHistory)
    .leftJoin(users, eq(users.id, orderStatusHistory.actorId))
    .where(eq(orderStatusHistory.orderId, orderId))
    .orderBy(asc(orderStatusHistory.id));
  const assignment = (await loadAssignments(tx, [orderId])).get(orderId);

  // Stop details (for proof of delivery) — latest stop
  const [stop] = await tx.select().from(deliveryStops).where(eq(deliveryStops.orderId, orderId)).orderBy(desc(deliveryStops.id)).limit(1);
  const deliveryUpdates = stop
    ? await tx
        .select({ h: deliveryStatusHistory, actor: users.fullName })
        .from(deliveryStatusHistory)
        .leftJoin(users, eq(users.id, deliveryStatusHistory.actorId))
        .where(and(eq(deliveryStatusHistory.deliveryId, stop.deliveryId), or(eq(deliveryStatusHistory.stopId, stop.id), sql`${deliveryStatusHistory.stopId} is null`)))
        .orderBy(asc(deliveryStatusHistory.id))
    : [];

  const base = {
    ...row.order,
    outstanding: (Number(row.order.total) - Number(row.order.amountPaid)).toFixed(2),
    paymentMethod: { id: row.method.id, name: row.method.name, kind: row.method.kind, payOnDelivery: row.method.payOnDelivery, instructions: row.method.instructions, requiresReference: row.method.requiresReference },
    items,
    payments: payRows.map((r) => ({
      id: r.p.id,
      reference: r.p.reference,
      amount: r.p.amount,
      status: r.p.status,
      method: r.method,
      providerReference: r.p.providerReference,
      paidAt: r.p.paidAt,
      verifiedAt: r.p.verifiedAt,
      verifiedBy: asCustomer ? null : r.verifiedBy,
      failureReason: r.p.failureReason,
      source: r.p.source,
    })),
    statusHistory: history
      .filter((h) => !asCustomer || h.h.field !== 'CLASSIFICATION')
      .map((h) => ({ ...h.h, actor: asCustomer ? null : h.actor })),
    delivery: assignment?.delivery
      ? {
          ...assignment.delivery,
          driver: assignment.delivery.driver ? { name: assignment.delivery.driver.name, phone: asCustomer && !['SCHEDULED', 'IN_PROGRESS'].includes(assignment.delivery.status) ? null : assignment.delivery.driver.phone } : null,
        }
      : null,
    proofOfDelivery: stop && ['DELIVERED', 'FAILED'].includes(stop.status)
      ? {
          status: stop.status,
          completedAt: stop.completedAt,
          recipientName: stop.recipientName,
          customerConfirmed: stop.customerConfirmed,
          signaturePath: stop.signaturePath,
          photoPath: stop.photoPath,
          notes: stop.notes,
          failureReason: stop.failureReason,
          cashCollected: stop.cashCollected,
        }
      : null,
    deliveryUpdates: deliveryUpdates.map((d) => ({ ...d.h, actor: asCustomer ? null : d.actor })),
  };

  if (asCustomer) {
    return {
      ...base,
      group: null,
      customer: { displayName: row.customer.displayName, phone: row.customer.phone, email: row.customer.email, tin: row.customer.tin, purchaseCode: row.customer.purchaseCode },
    };
  }

  const notes = await tx
    .select({ n: orderNotes, author: users.fullName })
    .from(orderNotes)
    .innerJoin(users, eq(users.id, orderNotes.authorId))
    .where(eq(orderNotes.orderId, orderId))
    .orderBy(desc(orderNotes.id));
  const auditTrail = await tx
    .select({ a: auditLogs, actor: users.fullName })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.actorId))
    .where(and(eq(auditLogs.entityType, 'order'), eq(auditLogs.entityId, String(orderId))))
    .orderBy(desc(auditLogs.id))
    .limit(100);
  const groupHistory = await tx
    .select({ link: deliveryGroupOrders, reference: deliveryGroups.reference, groupStatus: deliveryGroups.status, addedBy: users.fullName })
    .from(deliveryGroupOrders)
    .innerJoin(deliveryGroups, eq(deliveryGroups.id, deliveryGroupOrders.groupId))
    .leftJoin(users, eq(users.id, deliveryGroupOrders.addedById))
    .where(eq(deliveryGroupOrders.orderId, orderId))
    .orderBy(asc(deliveryGroupOrders.id));
  const reservations = await tx.select().from(stockReservations).where(eq(stockReservations.orderId, orderId));
  const txns = payRows.length
    ? await tx
        .select({ t: paymentTransactions, actor: users.fullName })
        .from(paymentTransactions)
        .leftJoin(users, eq(users.id, paymentTransactions.actorId))
        .where(inArray(paymentTransactions.paymentId, payRows.map((p) => p.p.id)))
        .orderBy(asc(paymentTransactions.id))
    : [];
  const [reviewer] = row.order.reviewedById
    ? await tx.select({ name: users.fullName }).from(users).where(eq(users.id, row.order.reviewedById))
    : [];

  return {
    ...base,
    group: assignment?.group ?? null,
    reviewedBy: reviewer?.name ?? null,
    customer: {
      id: row.customer.id,
      displayName: row.customer.displayName,
      customerType: row.customer.customerType,
      contactPerson: row.customer.contactPerson,
      phone: auth.permissions.has('customers.view') ? row.customer.phone : null,
      email: auth.permissions.has('customers.view_sensitive') ? row.customer.email : null,
      tin: maskSensitive(row.customer.tin, auth),
      purchaseCode: maskSensitive(row.customer.purchaseCode, auth),
      verificationStatus: row.customer.verificationStatus,
    },
    notes: notes.map((n) => ({ ...n.n, author: n.author })),
    auditTrail: auditTrail.map((a) => ({ ...a.a, actor: a.actor })),
    groupHistory: groupHistory.map((g) => ({ ...g.link, reference: g.reference, groupStatus: g.groupStatus, addedBy: g.addedBy })),
    reservations,
    paymentTransactions: txns.map((t) => ({ ...t.t, actor: t.actor })),
  };
}
