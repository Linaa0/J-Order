import { Router } from 'express';
import multer from 'multer';
import { asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { INVENTORY_MOVEMENT_LABELS, PRODUCT_STATUSES } from '@jgo/shared';
import { getDb } from '../../db/client';
import { inventory, inventoryMovements, orders, productCategories, productPriceHistory, products, stockReservations, users } from '../../db/schema';
import { badRequest, notFound } from '../../lib/errors';
import { decimalString, idParam, optionalText, paginationSchema, parse } from '../../lib/validate';
import { saveImage } from '../../lib/uploads';
import { config } from '../../config';
import { authOf, withTx } from '../../http/util';
import { requireAnyPermission, requirePermission } from '../../http/auth';
import { audit } from '../../services/audit';
import { adjustStock, receiveStock } from '../../services/inventory';
import { sendExport } from '../../services/exporter';
import { getSettings } from '../../services/settings';

export const adminProductsRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });

/* ------------------------------------------------------------ categories */

adminProductsRouter.get('/categories', requireAnyPermission('products.manage', 'inventory.view', 'orders.view'), async (_req, res) => {
  res.json({ categories: await getDb().select().from(productCategories).orderBy(asc(productCategories.sortOrder), asc(productCategories.name)) });
});

const categorySchema = z.object({ name: z.string().trim().min(2).max(100), description: optionalText(500), sortOrder: z.number().int().default(0), active: z.boolean().default(true) });

adminProductsRouter.post('/categories', requirePermission('products.manage'), async (req, res) => {
  const a = authOf(req);
  const input = parse(categorySchema, req.body);
  const c = await withTx(async (tx) => {
    const [c] = await tx.insert(productCategories).values(input).returning();
    await audit(tx, a, { action: 'category.create', entityType: 'category', entityId: c.id, summary: `Category "${c.name}" created` });
    return c;
  });
  res.status(201).json({ category: c });
});

adminProductsRouter.put('/categories/:id', requirePermission('products.manage'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  const input = parse(categorySchema, req.body);
  await withTx(async (tx) => {
    await tx.update(productCategories).set(input).where(eq(productCategories.id, id));
    await audit(tx, a, { action: 'category.update', entityType: 'category', entityId: id, summary: `Category "${input.name}" updated` });
  });
  res.json({ ok: true });
});

/* -------------------------------------------------------------- products */

adminProductsRouter.get('/', requireAnyPermission('products.manage', 'inventory.view', 'orders.view'), async (_req, res) => {
  const rows = await getDb()
    .select({ p: products, category: productCategories.name, physical: inventory.physicalQty, reserved: inventory.reservedQty })
    .from(products)
    .innerJoin(productCategories, eq(productCategories.id, products.categoryId))
    .leftJoin(inventory, eq(inventory.productId, products.id))
    .orderBy(asc(productCategories.sortOrder), asc(products.sortOrder), asc(products.cylinderSizeKg));
  res.json({
    products: rows.map((r) => ({
      ...r.p,
      category: r.category,
      physicalQty: r.physical ?? 0,
      reservedQty: r.reserved ?? 0,
      availableQty: (r.physical ?? 0) - (r.reserved ?? 0),
      lowStock: (r.physical ?? 0) - (r.reserved ?? 0) <= r.p.lowStockThreshold,
    })),
  });
});

const productSchema = z.object({
  sku: z.string().trim().min(2).max(40).toUpperCase(),
  name: z.string().trim().min(2).max(160),
  categoryId: z.number().int().positive(),
  cylinderSizeKg: decimalString({ min: 0.1, scale: 3 }),
  deliveryWeightKg: decimalString({ min: 0.1, scale: 3 }),
  unitPrice: decimalString({ min: 0 }),
  description: optionalText(2000),
  status: z.enum(PRODUCT_STATUSES).default('ACTIVE'),
  lowStockThreshold: z.number().int().min(0).max(100000).optional(),
  sortOrder: z.number().int().default(0),
});

adminProductsRouter.post('/', requirePermission('products.manage'), async (req, res) => {
  const a = authOf(req);
  const input = parse(productSchema, req.body);
  if (Number(input.deliveryWeightKg) < Number(input.cylinderSizeKg)) throw badRequest('Delivery weight should include the cylinder, so it cannot be less than the gas content.');
  const s = await getSettings();
  const p = await withTx(async (tx) => {
    const [p] = await tx.insert(products).values({ ...input, lowStockThreshold: input.lowStockThreshold ?? s.inventory.defaultLowStockThreshold }).returning();
    await tx.insert(inventory).values({ productId: p.id }).onConflictDoNothing();
    await tx.insert(productPriceHistory).values({ productId: p.id, oldPrice: null, newPrice: p.unitPrice, changedById: a.user.id });
    await audit(tx, a, { action: 'product.create', entityType: 'product', entityId: p.id, summary: `Product ${p.name} (${p.sku}) created at ${p.unitPrice}` });
    return p;
  });
  res.status(201).json({ product: p });
});

adminProductsRouter.put('/:id', requirePermission('products.manage'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  const input = parse(productSchema, req.body);
  if (Number(input.deliveryWeightKg) < Number(input.cylinderSizeKg)) throw badRequest('Delivery weight should include the cylinder, so it cannot be less than the gas content.');
  await withTx(async (tx) => {
    const [before] = await tx.select().from(products).where(eq(products.id, id));
    if (!before) throw notFound('Product');
    await tx.update(products).set({ ...input, lowStockThreshold: input.lowStockThreshold ?? before.lowStockThreshold, updatedAt: new Date() }).where(eq(products.id, id));
    if (Number(before.unitPrice) !== Number(input.unitPrice)) {
      await tx.insert(productPriceHistory).values({ productId: id, oldPrice: before.unitPrice, newPrice: input.unitPrice, changedById: a.user.id });
    }
    // Existing orders keep their price/weight snapshot; only new orders use the new values.
    await audit(tx, a, {
      action: 'product.update',
      entityType: 'product',
      entityId: id,
      summary: `Product ${input.name} updated${Number(before.unitPrice) !== Number(input.unitPrice) ? ` — price ${before.unitPrice} → ${input.unitPrice}` : ''}${Number(before.deliveryWeightKg) !== Number(input.deliveryWeightKg) ? ` — weight ${before.deliveryWeightKg} → ${input.deliveryWeightKg} kg` : ''}`,
      changes: { before: { unitPrice: before.unitPrice, deliveryWeightKg: before.deliveryWeightKg, status: before.status }, after: { unitPrice: input.unitPrice, deliveryWeightKg: input.deliveryWeightKg, status: input.status } },
    });
  });
  res.json({ ok: true });
});

adminProductsRouter.post('/:id/image', requirePermission('products.manage'), upload.single('image'), async (req, res) => {
  const a = authOf(req);
  const id = parse(idParam, req.params.id);
  if (!req.file) throw badRequest('Choose an image to upload.');
  const path = await saveImage(req.file.buffer, 'products');
  await withTx(async (tx) => {
    const [p] = await tx.update(products).set({ imagePath: path, updatedAt: new Date() }).where(eq(products.id, id)).returning();
    if (!p) throw notFound('Product');
    await audit(tx, a, { action: 'product.image', entityType: 'product', entityId: id, summary: `Image updated for ${p.name}` });
  });
  res.json({ imagePath: path });
});

adminProductsRouter.get('/:id/price-history', requirePermission('products.manage'), async (req, res) => {
  const id = parse(idParam, req.params.id);
  const rows = await getDb()
    .select({ h: productPriceHistory, by: users.fullName })
    .from(productPriceHistory)
    .leftJoin(users, eq(users.id, productPriceHistory.changedById))
    .where(eq(productPriceHistory.productId, id))
    .orderBy(desc(productPriceHistory.id));
  res.json({ history: rows.map((r) => ({ ...r.h, changedBy: r.by })) });
});

/* ------------------------------------------------------------- inventory */

export const adminInventoryRouter = Router();

adminInventoryRouter.get('/', requirePermission('inventory.view'), async (_req, res) => {
  const rows = await getDb()
    .select({
      p: products,
      physical: inventory.physicalQty,
      reserved: inventory.reservedQty,
      updatedAt: inventory.updatedAt,
      in30: sql<number>`(select coalesce(sum(quantity_delta),0)::int from inventory_movements m where m.product_id = ${products.id} and m.quantity_delta > 0 and m.created_at > now() - interval '30 days')`,
      out30: sql<number>`(select coalesce(-sum(quantity_delta),0)::int from inventory_movements m where m.product_id = ${products.id} and m.quantity_delta < 0 and m.created_at > now() - interval '30 days')`,
      pendingDemand: sql<number>`(select coalesce(sum(oi.quantity),0)::int from order_items oi join orders o on o.id = oi.order_id where oi.product_id = ${products.id} and o.status in ('PENDING','UNDER_REVIEW'))`,
    })
    .from(products)
    .leftJoin(inventory, eq(inventory.productId, products.id))
    .orderBy(asc(products.sortOrder), asc(products.cylinderSizeKg));
  res.json({
    stock: rows.map((r) => {
      const physical = r.physical ?? 0;
      const reserved = r.reserved ?? 0;
      return {
        productId: r.p.id,
        sku: r.p.sku,
        name: r.p.name,
        status: r.p.status,
        cylinderSizeKg: r.p.cylinderSizeKg,
        physicalQty: physical,
        reservedQty: reserved,
        availableQty: physical - reserved,
        pendingDemandQty: Number(r.pendingDemand),
        lowStockThreshold: r.p.lowStockThreshold,
        lowStock: physical - reserved <= r.p.lowStockThreshold,
        received30d: Number(r.in30),
        issued30d: Number(r.out30),
        updatedAt: r.updatedAt,
      };
    }),
  });
});

adminInventoryRouter.post('/receive', requirePermission('inventory.manage'), async (req, res) => {
  const a = authOf(req);
  const input = parse(z.object({ productId: z.number().int().positive(), quantity: z.number().int().positive().max(1_000_000), supplierReference: optionalText(80), reason: optionalText(500) }), req.body);
  const m = await withTx((tx) => receiveStock(tx, a, input));
  res.status(201).json({ movement: m });
});

adminInventoryRouter.post('/adjust', requirePermission('inventory.manage'), async (req, res) => {
  const a = authOf(req);
  const input = parse(
    z.object({ productId: z.number().int().positive(), quantityDelta: z.number().int().refine((v) => v !== 0, 'Cannot be zero'), reason: z.string().trim().min(3).max(500), type: z.enum(['ADJUSTMENT', 'RETURN']).optional() }),
    req.body,
  );
  const m = await withTx((tx) => adjustStock(tx, a, input));
  res.status(201).json({ movement: m });
});

async function queryMovements(productId: number | undefined, page: number, pageSize: number) {
  const where = productId ? eq(inventoryMovements.productId, productId) : undefined;
  const [{ n }] = await getDb().select({ n: sql<number>`count(*)::int` }).from(inventoryMovements).where(where);
  const rows = await getDb()
    .select({
      m: inventoryMovements,
      product: products.name,
      actor: users.fullName,
      orderNumber: sql<string>`(select o.order_number from order_items oi join orders o on o.id = oi.order_id where ${inventoryMovements.referenceType} = 'ORDER_ITEM' and oi.id = ${inventoryMovements.referenceId})`,
    })
    .from(inventoryMovements)
    .innerJoin(products, eq(products.id, inventoryMovements.productId))
    .leftJoin(users, eq(users.id, inventoryMovements.actorId))
    .where(where)
    .orderBy(desc(inventoryMovements.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { total: Number(n), rows: rows.map((r) => ({ ...r.m, product: r.product, actor: r.actor, orderNumber: r.orderNumber, typeLabel: INVENTORY_MOVEMENT_LABELS[r.m.movementType] })) };
}

adminInventoryRouter.get('/movements', requirePermission('inventory.view'), async (req, res) => {
  const p = parse(paginationSchema, req.query);
  const productId = req.query.productId ? parse(idParam, req.query.productId) : undefined;
  res.json({ ...(await queryMovements(productId, p.page, p.pageSize)), page: p.page, pageSize: p.pageSize });
});

adminInventoryRouter.get('/reservations', requirePermission('inventory.view'), async (req, res) => {
  const rows = await getDb()
    .select({ r: stockReservations, product: products.name, orderNumber: orders.orderNumber, orderStatus: orders.status })
    .from(stockReservations)
    .innerJoin(products, eq(products.id, stockReservations.productId))
    .innerJoin(orders, eq(orders.id, stockReservations.orderId))
    .where(eq(stockReservations.status, (req.query.status as 'ACTIVE') ?? 'ACTIVE'))
    .orderBy(desc(stockReservations.id))
    .limit(500);
  res.json({ reservations: rows.map((r) => ({ ...r.r, product: r.product, orderNumber: r.orderNumber, orderStatus: r.orderStatus })) });
});

adminInventoryRouter.get('/export', requirePermission('inventory.view', 'reports.export'), async (req, res) => {
  const a = authOf(req);
  const s = await getSettings();
  const format = req.query.format === 'pdf' ? 'pdf' : 'xlsx';
  if (req.query.kind === 'movements') {
    const { rows } = await queryMovements(undefined, 1, 10000);
    await audit(getDb(), a, { action: 'inventory.export', entityType: 'report', summary: `Exported stock movements` });
    return sendExport(res, format, {
      company: s.company.name,
      title: 'Stock movements',
      filename: `stock-movements-${new Date().toISOString().slice(0, 10)}`,
      columns: [
        { header: 'Date', key: 'createdAt', width: 15, type: 'datetime' },
        { header: 'Product', key: 'product', width: 20 },
        { header: 'Movement', key: 'typeLabel', width: 16 },
        { header: 'Qty', key: 'quantityDelta', width: 8, type: 'number' },
        { header: 'Balance', key: 'balanceAfter', width: 8, type: 'number' },
        { header: 'Order', key: 'orderNumber', width: 15 },
        { header: 'Supplier ref', key: 'supplierReference', width: 12 },
        { header: 'Reason', key: 'reason', width: 22 },
        { header: 'By', key: 'actor', width: 14 },
      ],
      rows,
    });
  }
  const rows = await getDb()
    .select({ p: products, physical: inventory.physicalQty, reserved: inventory.reservedQty })
    .from(products)
    .leftJoin(inventory, eq(inventory.productId, products.id))
    .orderBy(asc(products.sortOrder));
  await audit(getDb(), a, { action: 'inventory.export', entityType: 'report', summary: `Exported stock levels` });
  await sendExport(res, format, {
    company: s.company.name,
    title: 'Inventory — stock levels',
    filename: `inventory-${new Date().toISOString().slice(0, 10)}`,
    columns: [
      { header: 'SKU', key: 'sku', width: 12 },
      { header: 'Product', key: 'name', width: 24 },
      { header: 'Physical', key: 'physical', width: 10, type: 'number' },
      { header: 'Reserved', key: 'reserved', width: 10, type: 'number' },
      { header: 'Available', key: 'available', width: 10, type: 'number' },
      { header: 'Low-stock threshold', key: 'threshold', width: 12, type: 'number' },
      { header: 'Status', key: 'state', width: 10 },
    ],
    rows: rows.map((r) => {
      const available = (r.physical ?? 0) - (r.reserved ?? 0);
      return { sku: r.p.sku, name: r.p.name, physical: r.physical ?? 0, reserved: r.reserved ?? 0, available, threshold: r.p.lowStockThreshold, state: available <= r.p.lowStockThreshold ? 'LOW' : 'OK' };
    }),
  });
});
