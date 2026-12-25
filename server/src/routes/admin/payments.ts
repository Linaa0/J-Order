import { Router } from 'express';
import { and, desc, eq, gte, ilike, inArray, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { PAYMENT_RECORD_STATUS_LABELS } from '@jgo/shared';
import { getDb } from '../../db/client';
import { customers, orders, paymentMethods, payments, users } from '../../db/schema';
import { decimalString, idParam, isoDate, optionalText, paginationSchema, parse } from '../../lib/validate';
import { addDays, kigaliDayStartUtc } from '../../lib/time';
import { authOf, qArray, withTx } from '../../http/util';
import { requireAnyPermission, requirePermission } from '../../http/auth';
import { recordStaffPayment, refundPayment, rejectPayment, verifyPayment } from '../../services/payments';
import { sendExport } from '../../services/exporter';
import { getSettings } from '../../services/settings';
import { audit } from '../../services/audit';

export const adminPaymentsRouter = Router();

/**
 * Finance's to-do list: orders Sales has accepted that still need their
 * payment confirmed, each with the payments the customer has declared.
 */
adminPaymentsRouter.get('/queue', requirePermission('payments.view'), async (_req, res) => {
  const db = getDb();
  const rows = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      status: orders.status,
      total: orders.total,
      amountPaid: orders.amountPaid,
      paymentStatus: orders.paymentStatus,
      deliveryWay: orders.deliveryWay,
      reviewedAt: orders.reviewedAt,
      createdAt: orders.createdAt,
      customerName: customers.displayName,
      customerPhone: customers.phone,
      paymentMethod: paymentMethods.name,
      paymentMethodId: orders.paymentMethodId,
    })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .innerJoin(paymentMethods, eq(paymentMethods.id, orders.paymentMethodId))
    .where(eq(orders.status, 'AWAITING_PAYMENT'))
    .orderBy(orders.reviewedAt);
  const ids = rows.map((r) => r.id);
  const pays = ids.length
    ? await db
        .select({ id: payments.id, orderId: payments.orderId, reference: payments.reference, amount: payments.amount, status: payments.status, providerReference: payments.providerReference, payerPhone: payments.payerPhone, paidAt: payments.paidAt, method: paymentMethods.name, source: payments.source })
        .from(payments)
        .innerJoin(paymentMethods, eq(paymentMethods.id, payments.methodId))
        .where(inArray(payments.orderId, ids))
        .orderBy(payments.id)
    : [];
  res.json({
    orders: rows.map((r) => ({ ...r, outstanding: (Number(r.total) - Number(r.amountPaid)).toFixed(2), payments: pays.filter((p) => p.orderId === r.id) })),
  });
});

function paymentWhere(q: Record<string, unknown>) {
  const conds = [];
  const status = qArray(q.status);
  if (status) conds.push(inArray(payments.status, status as never));
  if (q.methodId) conds.push(eq(payments.methodId, Number(q.methodId)));
  if (typeof q.q === 'string' && q.q.trim()) {
    const like = `%${q.q.trim()}%`;
    conds.push(or(ilike(payments.reference, like), ilike(payments.providerReference, like), ilike(orders.orderNumber, like), ilike(customers.displayName, like)));
  }
  if (typeof q.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(q.from)) conds.push(gte(payments.paidAt, kigaliDayStartUtc(q.from)));
  if (typeof q.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(q.to)) conds.push(lt(payments.paidAt, kigaliDayStartUtc(addDays(q.to, 1))));
  return conds.length ? and(...conds) : undefined;
}

async function queryPayments(q: Record<string, unknown>, page: number, pageSize: number) {
  const where = paymentWhere(q);
  const verifier = sql<string>`(select full_name from users vu where vu.id = ${payments.verifiedById})`;
  const [{ n, sum }] = await getDb()
    .select({ n: sql<number>`count(*)::int`, sum: sql<string>`coalesce(sum(${payments.amount}),0)` })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .innerJoin(customers, eq(customers.id, payments.customerId))
    .where(where);
  const rows = await getDb()
    .select({
      p: payments,
      orderNumber: orders.orderNumber,
      orderTotal: orders.total,
      orderPaid: orders.amountPaid,
      customerName: customers.displayName,
      method: paymentMethods.name,
      submittedBy: users.fullName,
      verifiedBy: verifier,
    })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .innerJoin(customers, eq(customers.id, payments.customerId))
    .innerJoin(paymentMethods, eq(paymentMethods.id, payments.methodId))
    .leftJoin(users, eq(users.id, payments.submittedById))
    .where(where)
    .orderBy(desc(payments.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { total: Number(n), sum: Number(sum).toFixed(2), rows };
}

adminPaymentsRouter.get('/', requirePermission('payments.view'), async (req, res) => {
  const p = parse(paginationSchema, req.query);
  const { total, sum, rows } = await queryPayments(req.query, p.page, p.pageSize);
  res.json({
    total,
    sum,
    page: p.page,
    pageSize: p.pageSize,
    rows: rows.map((r) => ({
      ...r.p,
      orderNumber: r.orderNumber,
      orderTotal: r.orderTotal,
      orderOutstanding: (Number(r.orderTotal) - Number(r.orderPaid)).toFixed(2),
      customerName: r.customerName,
      method: r.method,
      submittedBy: r.submittedBy,
      verifiedBy: r.verifiedBy,
    })),
  });
});

/** Orders with an outstanding balance (unpaid and partially paid). */
adminPaymentsRouter.get('/outstanding', requirePermission('payments.view'), async (req, res) => {
  const p = parse(paginationSchema, req.query);
  const where = and(sql`${orders.status} not in ('CANCELLED')`, sql`${orders.total} > ${orders.amountPaid}`);
  const [{ n, sum }] = await getDb()
    .select({ n: sql<number>`count(*)::int`, sum: sql<string>`coalesce(sum(${orders.total} - ${orders.amountPaid}),0)` })
    .from(orders)
    .where(where);
  const rows = await getDb()
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      customerName: customers.displayName,
      customerPhone: customers.phone,
      status: orders.status,
      paymentStatus: orders.paymentStatus,
      total: orders.total,
      amountPaid: orders.amountPaid,
      outstanding: sql<string>`${orders.total} - ${orders.amountPaid}`,
      method: paymentMethods.name,
      payOnDelivery: paymentMethods.payOnDelivery,
      createdAt: orders.createdAt,
      ageDays: sql<number>`extract(day from now() - ${orders.createdAt})::int`,
    })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .innerJoin(paymentMethods, eq(paymentMethods.id, orders.paymentMethodId))
    .where(where)
    .orderBy(orders.createdAt)
    .limit(p.pageSize)
    .offset((p.page - 1) * p.pageSize);
  res.json({ total: Number(n), sum: Number(sum).toFixed(2), page: p.page, pageSize: p.pageSize, rows: rows.map((r) => ({ ...r, outstanding: Number(r.outstanding).toFixed(2) })) });
});

adminPaymentsRouter.get('/export', requirePermission('payments.view', 'reports.export'), async (req, res) => {
  const a = authOf(req);
  const { rows, sum } = await queryPayments(req.query, 1, 10000);
  const s = await getSettings();
  await audit(getDb(), a, { action: 'payments.export', entityType: 'report', summary: `Exported ${rows.length} payments` });
  await sendExport(res, req.query.format === 'pdf' ? 'pdf' : 'xlsx', {
    company: s.company.name,
    title: 'Payments',
    subtitle: [req.query.from && `From ${req.query.from}`, req.query.to && `to ${req.query.to}`].filter(Boolean).join(' ') || undefined,
    filename: `payments-${new Date().toISOString().slice(0, 10)}`,
    columns: [
      { header: 'Reference', key: 'reference', width: 15 },
      { header: 'Order', key: 'orderNumber', width: 16 },
      { header: 'Customer', key: 'customerName', width: 22 },
      { header: 'Method', key: 'method', width: 13 },
      { header: 'Provider ref', key: 'providerReference', width: 15 },
      { header: 'Amount', key: 'amount', width: 12, type: 'money' },
      { header: 'Status', key: 'statusLabel', width: 13 },
      { header: 'Paid at', key: 'paidAt', width: 15, type: 'datetime' },
      { header: 'Verified by', key: 'verifiedBy', width: 14 },
    ],
    rows: rows.map((r) => ({ ...r.p, orderNumber: r.orderNumber, customerName: r.customerName, method: r.method, verifiedBy: r.verifiedBy, statusLabel: PAYMENT_RECORD_STATUS_LABELS[r.p.status] })),
    totals: { amount: Number(sum) },
  });
});

adminPaymentsRouter.post('/', requirePermission('payments.record'), async (req, res) => {
  const a = authOf(req);
  const input = parse(
    z.object({
      orderId: z.number().int().positive(),
      amount: decimalString({ min: 0.01 }),
      methodId: z.number().int().positive(),
      providerReference: optionalText(100),
      payerPhone: optionalText(30),
      paidAt: z.string().datetime({ offset: true }).optional().nullable().or(isoDate),
      notes: optionalText(500),
      idempotencyKey: z.string().min(8).max(80).optional().nullable(),
    }),
    req.body,
  );
  const payment = await withTx((tx) => recordStaffPayment(tx, a, input));
  res.status(201).json({ payment });
});

adminPaymentsRouter.post('/:id/verify', requirePermission('payments.verify'), async (req, res) => {
  const a = authOf(req);
  const { notes } = parse(z.object({ notes: optionalText(500) }), req.body ?? {});
  await withTx((tx) => verifyPayment(tx, a, parse(idParam, req.params.id), notes));
  res.json({ ok: true });
});

adminPaymentsRouter.post('/:id/reject', requirePermission('payments.verify'), async (req, res) => {
  const a = authOf(req);
  const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
  await withTx((tx) => rejectPayment(tx, a, parse(idParam, req.params.id), reason));
  res.json({ ok: true });
});

adminPaymentsRouter.post('/:id/refund', requirePermission('payments.refund'), async (req, res) => {
  const a = authOf(req);
  const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
  await withTx((tx) => refundPayment(tx, a, parse(idParam, req.params.id), reason));
  res.json({ ok: true });
});

adminPaymentsRouter.get('/methods', requireAnyPermission('payments.view', 'payments.record', 'settings.manage'), async (_req, res) => {
  res.json({ methods: await getDb().select().from(paymentMethods).orderBy(paymentMethods.sortOrder) });
});
