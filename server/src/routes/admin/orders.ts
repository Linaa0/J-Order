import { Router, type Request } from 'express';
import { z } from 'zod';
import { ORDER_STATUSES, ORDER_STATUS_LABELS, PAYMENT_STATUS_LABELS, type OrderStatus } from '@jgo/shared';
import { getDb } from '../../db/client';
import { customers as customersTable, orderNotes } from '../../db/schema';
import { idParam, isoDate, optionalText, parse, timeHHMM } from '../../lib/validate';
import { authOf, qArray, withTx } from '../../http/util';
import { requirePermission } from '../../http/auth';

import { eq } from 'drizzle-orm';
import { notFound } from '../../lib/errors';
import { audit } from '../../services/audit';
import { createOrder, transitionOrder } from '../../services/orders';
import { getOrderDetail, listOrders, type OrderListFilters } from '../../services/orderQueries';
import { removeOrderFromGroupHook } from '../../services/dispatch';
import { sendExport } from '../../services/exporter';
import { sendInvoicePdf } from '../../services/invoice';
import { getSettings } from '../../services/settings';

export const adminOrdersRouter = Router();

const filterSchema = z.object({
  q: z.string().max(100).optional(),
  classification: z.enum(['SINGLE', 'GROUPED']).optional(),
  productId: z.coerce.number().int().positive().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  sort: z.enum(['createdAt', 'total', 'weight', 'orderNumber', 'preferredDate']).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});

function filtersFrom(req: Request): OrderListFilters {
  const f = parse(filterSchema, req.query);
  return {
    ...f,
    status: qArray(req.query.status),
    paymentStatus: qArray(req.query.paymentStatus),
    deliveryStatus: qArray(req.query.deliveryStatus),
  };
}

adminOrdersRouter.get('/', requirePermission('orders.view'), async (req, res) => {
  res.json(await listOrders(getDb(), filtersFrom(req), authOf(req)));
});

adminOrdersRouter.get('/export', requirePermission('orders.export'), async (req, res) => {
  const a = authOf(req);
  const format = req.query.format === 'pdf' ? 'pdf' : 'xlsx';
  const data = await listOrders(getDb(), { ...filtersFrom(req), page: 1, pageSize: 5000 }, a);
  const settings = await getSettings();
  await audit(getDb(), a, { action: 'orders.export', entityType: 'report', summary: `Exported ${data.rows.length} orders (${format})` });
  await sendExport(res, format, {
    company: settings.company.name,
    title: 'Orders',
    subtitle: [req.query.from && `From ${req.query.from}`, req.query.to && `to ${req.query.to}`, req.query.q && `search "${req.query.q}"`].filter(Boolean).join(' ') || 'All orders',
    filename: `orders-${new Date().toISOString().slice(0, 10)}`,
    columns: [
      { header: '#', key: 'rowNumber', width: 5, type: 'number' },
      { header: 'Order No.', key: 'orderNumber', width: 16 },
      { header: 'Customer', key: 'customerName', width: 22 },
      { header: 'TIN', key: 'tin', width: 11 },
      { header: 'Purchase code', key: 'purchaseCode', width: 12 },
      { header: 'Products', key: 'products', width: 30 },
      { header: 'Total qty', key: 'totalQuantity', width: 8, type: 'number' },
      { header: 'Weight (kg)', key: 'totalWeightKg', width: 10, type: 'weight' },
      { header: 'Total (RWF)', key: 'total', width: 12, type: 'money' },
      { header: 'Payment method', key: 'paymentMethod', width: 13 },
      { header: 'Payment status', key: 'paymentStatusLabel', width: 13 },
      { header: 'Order status', key: 'statusLabel', width: 13 },
      { header: 'Class', key: 'classification', width: 8 },
      { header: 'Group', key: 'groupRef', width: 13 },
      { header: 'Truck', key: 'truck', width: 10 },
      { header: 'Driver', key: 'driver', width: 14 },
      { header: 'Order date', key: 'createdAt', width: 15, type: 'datetime' },
    ],
    rows: data.rows.map((r: any) => ({
      ...r,
      products: r.items.map((i: any) => `${i.name} × ${i.quantity}`).join('; '),
      paymentStatusLabel: PAYMENT_STATUS_LABELS[r.paymentStatus as keyof typeof PAYMENT_STATUS_LABELS],
      statusLabel: ORDER_STATUS_LABELS[r.status as OrderStatus],
      groupRef: r.group?.reference ?? '',
      truck: r.delivery?.truck?.registrationNumber ?? '',
      driver: r.delivery?.driver?.name ?? '',
    })),
    totals: {
      totalQuantity: data.rows.reduce((s: number, r: any) => s + r.totalQuantity, 0),
      totalWeightKg: data.rows.reduce((s: number, r: any) => s + Number(r.totalWeightKg), 0),
      total: data.rows.reduce((s: number, r: any) => s + Number(r.total), 0),
    },
  });
});

adminOrdersRouter.get('/:id', requirePermission('orders.view'), async (req, res) => {
  res.json({ order: await getOrderDetail(getDb(), parse(idParam, req.params.id), authOf(req)) });
});

adminOrdersRouter.get('/:id/invoice', requirePermission('orders.view'), async (req, res) => {
  const order = await getOrderDetail(getDb(), parse(idParam, req.params.id), authOf(req));
  sendInvoicePdf(res, order, await getSettings());
});

adminOrdersRouter.post('/:id/status', async (req, res) => {
  const a = authOf(req);
  const { status, reason } = parse(z.object({ status: z.enum(ORDER_STATUSES), reason: z.string().trim().max(500).optional().nullable() }), req.body);
  const order = await withTx((tx) =>
    transitionOrder(tx, a, parse(idParam, req.params.id), status, reason ?? null, { removeFromGroup: removeOrderFromGroupHook }),
  );
  res.json({ order });
});

adminOrdersRouter.post('/:id/notes', requirePermission('orders.notes'), async (req, res) => {
  const a = authOf(req);
  const { body } = parse(z.object({ body: z.string().trim().min(1).max(2000) }), req.body);
  const orderId = parse(idParam, req.params.id);
  const note = await withTx(async (tx) => {
    const [n] = await tx.insert(orderNotes).values({ orderId, authorId: a.user.id, body }).returning();
    await audit(tx, a, { action: 'order.note', entityType: 'order', entityId: orderId, summary: `Internal note added` });
    return n;
  });
  res.status(201).json({ note });
});

/** Phone / walk-in order placed by staff for a customer. Same rules as customer orders. */
adminOrdersRouter.post('/', requirePermission('orders.create'), async (req, res) => {
  const a = authOf(req);
  const input = parse(
    z.object({
      customerId: z.number().int().positive(),
      items: z.array(z.object({ productId: z.number().int().positive(), quantity: z.number().int().positive() })).min(1, 'Add at least one product'),
      addressId: z.number().int().positive(),
      deliveryInstructions: optionalText(500),
      preferredDate: isoDate.optional().nullable(),
      preferredWindowStart: timeHHMM.optional().nullable(),
      preferredWindowEnd: timeHHMM.optional().nullable(),
      paymentMethodId: z.number().int().positive(),
      staffNote: optionalText(1000),
      idempotencyKey: z.string().min(8).max(80).optional().nullable(),
    }),
    req.body,
  );
  const [c] = await getDb().select({ id: customersTable.id }).from(customersTable).where(eq(customersTable.id, input.customerId));
  if (!c) throw notFound('Customer');
  const result = await withTx(async (tx) => {
    const r = await createOrder(tx, a, input.customerId, input);
    if (!r.duplicate) {
      await tx.insert(orderNotes).values({ orderId: r.order.id, authorId: a.user.id, body: `Order taken by ${a.user.fullName} on behalf of the customer.${input.staffNote ? ` ${input.staffNote}` : ''}` });
    }
    return r;
  });
  res.status(result.duplicate ? 200 : 201).json({ order: result.order, duplicate: result.duplicate });
});
