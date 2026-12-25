import { and, asc, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import type { Executor } from '../db/client';
import {
  auditLogs,
  customers,
  handovers,
  orderItems,
  orderNotes,
  orderProblems,
  orderStatusHistory,
  orders,
  paymentMethods,
  paymentTransactions,
  payments,
  stockReservations,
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
  deliveryWay?: string;
  deliveryArea?: string;
  productId?: number;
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
  if (f.deliveryWay) conds.push(eq(orders.deliveryWay, f.deliveryWay as never));
  if (f.deliveryArea) conds.push(eq(orders.deliveryArea, f.deliveryArea as never));
  if (f.customerId) conds.push(eq(orders.customerId, f.customerId));
  if (f.productId) conds.push(sql`exists (select 1 from order_items oi where oi.order_id = ${orders.id} and oi.product_id = ${f.productId})`);
  if (f.from) conds.push(gte(orders.createdAt, kigaliDayStartUtc(f.from)));
  if (f.to) conds.push(lt(orders.createdAt, kigaliDayStartUtc(addDays(f.to, 1))));
  return conds.length ? and(...conds) : undefined;
}

/** The handover (driver) for each order that has left the store. */
async function loadHandovers(tx: Executor, handoverIds: (number | null)[]) {
  const ids = [...new Set(handoverIds.filter((x): x is number => !!x))];
  if (!ids.length) return new Map<number, typeof handovers.$inferSelect>();
  const rows = await tx.select().from(handovers).where(inArray(handovers.id, ids));
  return new Map(rows.map((h) => [h.id, h]));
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
  const hos = await loadHandovers(tx, rows.map((r) => r.order.handoverId));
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
      handover: r.order.handoverId
        ? (({ id, reference, status, driverName, driverPhone, vehiclePlate, createdAt, handedOverAt }) =>
            auth && !auth.customerId
              ? { id, reference, status, driverName, driverPhone, vehiclePlate, createdAt: handedOverAt ?? createdAt }
              : status === 'HANDED_OVER'
                ? { id, reference, status, driverName, driverPhone, vehiclePlate, createdAt: handedOverAt }
                : null)(hos.get(r.order.handoverId)!)
        : null,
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
  const [handover] = row.order.handoverId
    ? await tx
        .select({ h: handovers, by: users.fullName })
        .from(handovers)
        .leftJoin(users, eq(users.id, handovers.handedOverById))
        .where(eq(handovers.id, row.order.handoverId))
    : [];
  const problemRows = await tx
    .select({ p: orderProblems, reporter: users.fullName })
    .from(orderProblems)
    .innerJoin(users, eq(users.id, orderProblems.reportedById))
    .where(eq(orderProblems.orderId, orderId))
    .orderBy(asc(orderProblems.id));
  const resolverIds = problemRows.map((p) => p.p.resolvedById).filter((x): x is number => !!x);
  const resolvers = resolverIds.length ? await tx.select({ id: users.id, name: users.fullName }).from(users).where(inArray(users.id, resolverIds)) : [];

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
      // Only entries this version understands (older versions also recorded classification and WhatsApp events).
      .filter((h) => (asCustomer ? ['STATUS', 'PAYMENT'] : ['STATUS', 'PAYMENT', 'DELIVERY_WAY']).includes(h.h.field))
      .map((h) => ({ ...h.h, actor: asCustomer ? null : h.actor })),
    // Customers only see the driver once the trip has left the store.
    handover: handover && (!asCustomer || handover.h.status === 'HANDED_OVER')
      ? {
          status: handover.h.status,
          id: handover.h.id,
          reference: handover.h.reference,
          deliveryWay: handover.h.deliveryWay,
          driverName: handover.h.driverName,
          driverPhone: handover.h.driverPhone,
          vehiclePlate: handover.h.vehiclePlate,
          createdAt: handover.h.handedOverAt ?? handover.h.createdAt,
          trips: handover.h.trips,
          orderCount: asCustomer ? undefined : handover.h.orderCount,
          totalWeightKg: asCustomer ? undefined : handover.h.totalWeightKg,
          specialCase: asCustomer ? undefined : handover.h.specialCase,
          handedOverBy: asCustomer ? null : handover.by,
          notes: asCustomer ? null : handover.h.notes,
        }
      : null,
    problems: problemRows.map((p) => ({
      id: p.p.id,
      category: p.p.category,
      description: p.p.description,
      createdAt: p.p.createdAt,
      reportedBy: asCustomer ? null : p.reporter,
      outcome: p.p.outcome,
      resolution: p.p.resolution,
      resolvedAt: p.p.resolvedAt,
      resolvedBy: asCustomer ? null : (resolvers.find((r) => r.id === p.p.resolvedById)?.name ?? null),
    })),
  };

  if (asCustomer) {
    return {
      ...base,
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
    reservations,
    paymentTransactions: txns.map((t) => ({ ...t.t, actor: t.actor })),
  };
}
