import { sql, type SQL } from 'drizzle-orm';
import type { Executor } from '../db/client';
import { addDays, kigaliDayStartUtc, kigaliToday } from '../lib/time';

export async function rows<T = Record<string, any>>(tx: Executor, query: SQL): Promise<T[]> {
  const r = (await tx.execute(query)) as unknown as { rows: T[] };
  return r.rows;
}

/** Kigali calendar date of a timestamptz column (fixed UTC+2, no DST). */
const kdate = (col: string) => sql.raw(`((${col} at time zone 'UTC') + interval '2 hours')::date`);
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const money = (v: unknown) => (v === null || v === undefined ? '0.00' : Number(v).toFixed(2));

export interface Range {
  from: string;
  to: string;
}

/**
 * Management KPIs and chart series. Everything is computed from database
 * records — nothing is estimated or invented. Financial figures are only
 * returned when `financial` is true.
 */
export async function getOverview(tx: Executor, range: Range, financial: boolean) {
  const start = kigaliDayStartUtc(range.from);
  const end = kigaliDayStartUtc(addDays(range.to, 1));
  const today = kigaliToday();
  const todayStart = kigaliDayStartUtc(today);
  const todayEnd = kigaliDayStartUtc(addDays(today, 1));

  const [k] = await rows(tx, sql`
    select
      count(*) filter (where created_at >= ${start} and created_at < ${end})::int as total_orders,
      count(*) filter (where created_at >= ${todayStart} and created_at < ${todayEnd})::int as orders_today,
      count(*) filter (where status = 'NEW')::int as waiting_sales,
      count(*) filter (where status = 'AWAITING_PAYMENT')::int as waiting_finance,
      count(*) filter (where status = 'READY_AT_STORE')::int as at_store,
      count(*) filter (where status = 'ON_THE_WAY')::int as on_the_way,
      count(*) filter (where status = 'PROBLEM_REPORTED')::int as open_problems,
      count(*) filter (where status in ('DELIVERED','RESOLVED') and delivered_at >= ${start} and delivered_at < ${end})::int as received,
      count(*) filter (where status = 'CANCELLED' and updated_at >= ${start} and updated_at < ${end})::int as cancelled,
      coalesce(sum(total) filter (where created_at >= ${start} and created_at < ${end} and status <> 'CANCELLED'), 0) as order_value,
      coalesce(sum(total - amount_paid) filter (where status <> 'CANCELLED'), 0) as outstanding
    from orders
  `);
  const [sent] = await rows(tx, sql`
    select count(*)::int as handovers, coalesce(sum(order_count),0)::int as orders, coalesce(sum(total_weight_kg),0) as weight,
      coalesce(sum(trips),0)::int as trips, count(*) filter (where special_case)::int as special_cases
    from handovers where status = 'HANDED_OVER' and handed_over_at >= ${start} and handed_over_at < ${end}
  `);
  const [qty] = await rows(tx, sql`
    select coalesce(sum(o.total_quantity),0)::int as quantity from orders o join handovers h on h.id = o.handover_id
    where h.status = 'HANDED_OVER' and h.handed_over_at >= ${start} and h.handed_over_at < ${end}
  `);
  const [problemsN] = await rows(tx, sql`
    select count(*)::int as n from order_problems where created_at >= ${start} and created_at < ${end}
  `);
  const [paid] = await rows(tx, sql`
    select coalesce(sum(amount), 0) as paid from payments where status = 'VERIFIED' and verified_at >= ${start} and verified_at < ${end}
  `);
  const [pendingPay] = await rows(tx, sql`
    select count(*)::int as n, coalesce(sum(amount),0) as amount from payments where status = 'PENDING_VERIFICATION'
  `);

  // Daily trend
  const daily = await rows(tx, sql`
    with days as (select generate_series(${range.from}::date, ${range.to}::date, interval '1 day')::date as day)
    select to_char(days.day, 'YYYY-MM-DD') as day,
      coalesce(count(o.id), 0)::int as orders,
      coalesce(sum(o.total) filter (where o.status <> 'CANCELLED'), 0) as value
    from days left join orders o on ${kdate('o.created_at')} = days.day
    group by days.day order by days.day
  `);
  const dailySent = await rows(tx, sql`
    select to_char(${kdate('handed_over_at')}, 'YYYY-MM-DD') as day, coalesce(sum(order_count),0)::int as sent
    from handovers where status = 'HANDED_OVER' and handed_over_at >= ${start} and handed_over_at < ${end}
    group by 1 order by 1
  `);
  const dailyReceived = await rows(tx, sql`
    select to_char(${kdate('delivered_at')}, 'YYYY-MM-DD') as day, count(*)::int as received
    from orders where delivered_at >= ${start} and delivered_at < ${end}
    group by 1 order by 1
  `);
  const byWay = await rows(tx, sql`
    select delivery_way as way, count(*)::int as handovers, coalesce(sum(order_count),0)::int as orders,
      coalesce(sum(total_weight_kg),0) as weight, coalesce(sum(trips),0)::int as trips, count(*) filter (where special_case)::int as special_cases
    from handovers where status = 'HANDED_OVER' and handed_over_at >= ${start} and handed_over_at < ${end}
    group by 1
  `);
  const problemCategories = await rows(tx, sql`
    select category, count(*)::int as count from order_problems
    where created_at >= ${start} and created_at < ${end} group by 1 order by 2 desc
  `);
  const dailyPaid = await rows(tx, sql`
    select to_char(${kdate('verified_at')}, 'YYYY-MM-DD') as day, coalesce(sum(amount),0) as paid
    from payments where status = 'VERIFIED' and verified_at >= ${start} and verified_at < ${end}
    group by 1 order by 1
  `);
  const monthly = await rows(tx, sql`
    select to_char(${kdate('created_at')}, 'YYYY-MM') as month, count(*)::int as orders,
      coalesce(sum(total) filter (where status <> 'CANCELLED'), 0) as value
    from orders where created_at >= ${kigaliDayStartUtc(addDays(today, -365))}
    group by 1 order by 1
  `);
  const productDemand = await rows(tx, sql`
    select oi.product_id, oi.product_name as name, p.cylinder_size_kg as size,
      sum(oi.quantity)::int as quantity, sum(oi.line_total) as revenue, sum(oi.line_weight_kg) as weight
    from order_items oi join orders o on o.id = oi.order_id join products p on p.id = oi.product_id
    where o.created_at >= ${start} and o.created_at < ${end} and o.status <> 'CANCELLED'
    group by oi.product_id, oi.product_name, p.cylinder_size_kg order by quantity desc
  `);
  const bySize = await rows(tx, sql`
    select p.cylinder_size_kg as size, sum(oi.quantity)::int as quantity, sum(oi.line_total) as revenue
    from order_items oi join orders o on o.id = oi.order_id join products p on p.id = oi.product_id
    where o.created_at >= ${start} and o.created_at < ${end} and o.status <> 'CANCELLED'
    group by p.cylinder_size_kg order by p.cylinder_size_kg
  `);
  const paymentStatus = await rows(tx, sql`
    select payment_status as status, count(*)::int as orders, coalesce(sum(total),0) as value, coalesce(sum(total - amount_paid),0) as outstanding
    from orders where created_at >= ${start} and created_at < ${end} and status <> 'CANCELLED'
    group by 1
  `);
  const byMethod = await rows(tx, sql`
    select m.name as method, count(p.id)::int as payments, coalesce(sum(p.amount),0) as amount
    from payments p join payment_methods m on m.id = p.method_id
    where p.status = 'VERIFIED' and p.verified_at >= ${start} and p.verified_at < ${end}
    group by m.name order by amount desc
  `);
  const topCustomers = await rows(tx, sql`
    select c.id, c.display_name as name, c.customer_type as type, count(o.id)::int as orders,
      coalesce(sum(o.total),0) as value, coalesce(sum(o.total_quantity),0)::int as quantity, max(o.created_at) as last_order
    from orders o join customers c on c.id = o.customer_id
    where o.created_at >= ${start} and o.created_at < ${end} and o.status <> 'CANCELLED'
    group by c.id order by orders desc, value desc limit 10
  `);
  const byWeekday = await rows(tx, sql`
    select extract(isodow from (created_at at time zone 'UTC') + interval '2 hours')::int as dow, count(*)::int as orders
    from orders where created_at >= ${start} and created_at < ${end} group by 1 order by 1
  `);
  const byCustomerType = await rows(tx, sql`
    select c.customer_type as type, count(o.id)::int as orders, coalesce(sum(o.total),0) as value
    from orders o join customers c on c.id = o.customer_id
    where o.created_at >= ${start} and o.created_at < ${end} and o.status <> 'CANCELLED'
    group by 1
  `);

  const f = <T>(v: T) => (financial ? v : null);
  return {
    range,
    financial,
    kpis: {
      totalOrders: num(k.total_orders),
      ordersToday: num(k.orders_today),
      waitingSales: num(k.waiting_sales),
      waitingFinance: num(k.waiting_finance),
      atStore: num(k.at_store),
      onTheWay: num(k.on_the_way),
      openProblems: num(k.open_problems),
      received: num(k.received),
      cancelledOrders: num(k.cancelled),
      handovers: num(sent.handovers),
      ordersSent: num(sent.orders),
      weightSentKg: Number(sent.weight ?? 0).toFixed(1),
      trips: num(sent.trips),
      specialCases: num(sent.special_cases),
      quantitySent: num(qty.quantity),
      problemsReported: num(problemsN.n),
      orderValue: f(money(k.order_value)),
      paidRevenue: f(money(paid.paid)),
      outstanding: f(money(k.outstanding)),
      paymentsAwaitingVerification: num(pendingPay.n),
      paymentsAwaitingAmount: f(money(pendingPay.amount)),
    },
    charts: {
      daily: daily.map((d) => ({
        day: d.day,
        orders: num(d.orders),
        value: f(Number(d.value)),
        paid: f(Number(dailyPaid.find((p) => p.day === d.day)?.paid ?? 0)),
        sent: num(dailySent.find((x) => x.day === d.day)?.sent),
        received: num(dailyReceived.find((x) => x.day === d.day)?.received),
      })),
      monthly: monthly.map((m) => ({ month: m.month, orders: num(m.orders), value: f(Number(m.value)) })),
      productDemand: productDemand.map((p) => ({ productId: p.product_id, name: p.name, size: Number(p.size), quantity: num(p.quantity), revenue: f(Number(p.revenue)), weight: Number(p.weight) })),
      bySize: bySize.map((s) => ({ size: Number(s.size), quantity: num(s.quantity), revenue: f(Number(s.revenue)) })),
      byDeliveryWay: byWay.map((w) => ({ way: w.way, handovers: num(w.handovers), orders: num(w.orders), weightKg: Number(w.weight), trips: num(w.trips), specialCases: num(w.special_cases) })),
      problemCategories: problemCategories.map((p) => ({ category: p.category, count: num(p.count) })),
      paymentStatus: financial ? paymentStatus.map((p) => ({ status: p.status, orders: num(p.orders), value: Number(p.value), outstanding: Number(p.outstanding) })) : null,
      paymentsByMethod: financial ? byMethod.map((m) => ({ method: m.method, payments: num(m.payments), amount: Number(m.amount) })) : null,
      topCustomers: topCustomers.map((c) => ({ id: c.id, name: c.name, type: c.type, orders: num(c.orders), value: f(Number(c.value)), quantity: num(c.quantity), lastOrder: c.last_order })),
      byWeekday: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ dow: d, orders: num(byWeekday.find((w) => num(w.dow) === d)?.orders) })),
      byCustomerType: byCustomerType.map((c) => ({ type: c.type, orders: num(c.orders), value: f(Number(c.value)) })),
    },
  };
}
