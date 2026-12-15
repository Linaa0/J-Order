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
      count(*) filter (where status in ('PENDING','UNDER_REVIEW'))::int as pending,
      count(*) filter (where status = 'APPROVED')::int as approved,
      count(*) filter (where status in ('PROCESSING','READY_FOR_DISPATCH'))::int as processing,
      count(*) filter (where status in ('ASSIGNED','OUT_FOR_DELIVERY'))::int as in_delivery,
      count(*) filter (where status = 'DELIVERED' and delivered_at >= ${start} and delivered_at < ${end})::int as delivered,
      count(*) filter (where status = 'CANCELLED' and updated_at >= ${start} and updated_at < ${end})::int as cancelled,
      count(*) filter (where status = 'REJECTED' and updated_at >= ${start} and updated_at < ${end})::int as rejected,
      count(*) filter (where created_at >= ${start} and created_at < ${end} and classification = 'SINGLE' and status not in ('CANCELLED','REJECTED'))::int as single_orders,
      count(*) filter (where created_at >= ${start} and created_at < ${end} and classification = 'GROUPED' and status not in ('CANCELLED','REJECTED'))::int as grouped_orders,
      coalesce(sum(total_quantity) filter (where status = 'DELIVERED' and delivered_at >= ${start} and delivered_at < ${end}), 0)::int as quantity_sold,
      coalesce(sum(total_weight_kg) filter (where status = 'DELIVERED' and delivered_at >= ${start} and delivered_at < ${end}), 0) as weight_delivered,
      coalesce(sum(total) filter (where created_at >= ${start} and created_at < ${end} and status not in ('CANCELLED','REJECTED')), 0) as order_value,
      coalesce(sum(total - amount_paid) filter (where status not in ('CANCELLED','REJECTED')), 0) as outstanding
    from orders
  `);
  const [failed] = await rows(tx, sql`
    select count(*)::int as failed from delivery_stops where status = 'FAILED' and completed_at >= ${start} and completed_at < ${end}
  `);
  const [paid] = await rows(tx, sql`
    select coalesce(sum(amount), 0) as paid from payments where status = 'VERIFIED' and verified_at >= ${start} and verified_at < ${end}
  `);
  const [pendingPay] = await rows(tx, sql`
    select count(*)::int as n, coalesce(sum(amount),0) as amount from payments where status = 'PENDING_VERIFICATION'
  `);
  const [fleet] = await rows(tx, sql`
    select
      count(*)::int as total,
      count(*) filter (where exists (select 1 from deliveries d where d.truck_id = t.id and d.status = 'IN_PROGRESS'))::int as active,
      count(*) filter (where t.operational_status = 'ACTIVE' and t.maintenance_status <> 'IN_MAINTENANCE'
        and not exists (select 1 from deliveries d where d.truck_id = t.id and d.status in ('AWAITING_DRIVER','SCHEDULED','IN_PROGRESS')))::int as available,
      count(*) filter (where t.maintenance_status = 'IN_MAINTENANCE')::int as in_maintenance
    from trucks t where t.operational_status <> 'RETIRED'
  `);
  const [util] = await rows(tx, sql`
    select avg(d.total_weight_kg / t.capacity_kg * 100) as avg_util, count(*)::int as trips
    from deliveries d join trucks t on t.id = d.truck_id
    where d.status in ('COMPLETED','PARTIALLY_COMPLETED') and d.completed_at >= ${start} and d.completed_at < ${end}
  `);

  // Daily trend
  const daily = await rows(tx, sql`
    with days as (select generate_series(${range.from}::date, ${range.to}::date, interval '1 day')::date as day)
    select to_char(days.day, 'YYYY-MM-DD') as day,
      coalesce(count(o.id), 0)::int as orders,
      coalesce(sum(o.total) filter (where o.status not in ('CANCELLED','REJECTED')), 0) as value
    from days left join orders o on ${kdate('o.created_at')} = days.day
    group by days.day order by days.day
  `);
  const dailyDeliveries = await rows(tx, sql`
    select to_char(${kdate('completed_at')}, 'YYYY-MM-DD') as day,
      count(*) filter (where status = 'DELIVERED')::int as delivered,
      count(*) filter (where status = 'FAILED')::int as failed
    from delivery_stops where completed_at >= ${start} and completed_at < ${end}
    group by 1 order by 1
  `);
  const dailyPaid = await rows(tx, sql`
    select to_char(${kdate('verified_at')}, 'YYYY-MM-DD') as day, coalesce(sum(amount),0) as paid
    from payments where status = 'VERIFIED' and verified_at >= ${start} and verified_at < ${end}
    group by 1 order by 1
  `);
  const monthly = await rows(tx, sql`
    select to_char(${kdate('created_at')}, 'YYYY-MM') as month, count(*)::int as orders,
      coalesce(sum(total) filter (where status not in ('CANCELLED','REJECTED')), 0) as value
    from orders where created_at >= ${kigaliDayStartUtc(addDays(today, -365))}
    group by 1 order by 1
  `);
  const productDemand = await rows(tx, sql`
    select oi.product_id, oi.product_name as name, p.cylinder_size_kg as size,
      sum(oi.quantity)::int as quantity, sum(oi.line_total) as revenue, sum(oi.line_weight_kg) as weight
    from order_items oi join orders o on o.id = oi.order_id join products p on p.id = oi.product_id
    where o.created_at >= ${start} and o.created_at < ${end} and o.status not in ('CANCELLED','REJECTED')
    group by oi.product_id, oi.product_name, p.cylinder_size_kg order by quantity desc
  `);
  const bySize = await rows(tx, sql`
    select p.cylinder_size_kg as size, sum(oi.quantity)::int as quantity, sum(oi.line_total) as revenue
    from order_items oi join orders o on o.id = oi.order_id join products p on p.id = oi.product_id
    where o.created_at >= ${start} and o.created_at < ${end} and o.status not in ('CANCELLED','REJECTED')
    group by p.cylinder_size_kg order by p.cylinder_size_kg
  `);
  const paymentStatus = await rows(tx, sql`
    select payment_status as status, count(*)::int as orders, coalesce(sum(total),0) as value, coalesce(sum(total - amount_paid),0) as outstanding
    from orders where created_at >= ${start} and created_at < ${end} and status not in ('CANCELLED','REJECTED')
    group by 1
  `);
  const byMethod = await rows(tx, sql`
    select m.name as method, count(p.id)::int as payments, coalesce(sum(p.amount),0) as amount
    from payments p join payment_methods m on m.id = p.method_id
    where p.status = 'VERIFIED' and p.verified_at >= ${start} and p.verified_at < ${end}
    group by m.name order by amount desc
  `);
  const truckUtil = await rows(tx, sql`
    select t.id, t.code, t.registration_number as registration, t.capacity_kg as capacity,
      count(d.id)::int as trips,
      coalesce(sum(d.total_weight_kg),0) as weight,
      avg(d.total_weight_kg / t.capacity_kg * 100) as avg_util,
      coalesce(sum(d.route_distance_km),0) as distance
    from trucks t left join deliveries d on d.truck_id = t.id and d.status in ('COMPLETED','PARTIALLY_COMPLETED') and d.completed_at >= ${start} and d.completed_at < ${end}
    where t.operational_status <> 'RETIRED'
    group by t.id order by t.capacity_kg, t.code
  `);
  const onTime = await rows(tx, sql`
    select
      count(*) filter (where o.preferred_window_end is not null and o.preferred_date is not null
        and ${kdate('s.completed_at')} = o.preferred_date
        and to_char((s.completed_at at time zone 'UTC') + interval '2 hours', 'HH24:MI') <= o.preferred_window_end)::int as on_time,
      count(*) filter (where o.preferred_window_end is not null and o.preferred_date is not null)::int as with_window,
      count(*)::int as delivered
    from delivery_stops s join orders o on o.id = s.order_id
    where s.status = 'DELIVERED' and s.completed_at >= ${start} and s.completed_at < ${end}
  `);
  const failureReasons = await rows(tx, sql`
    select failure_reason as reason, count(*)::int as count from delivery_stops
    where status = 'FAILED' and completed_at >= ${start} and completed_at < ${end} group by 1 order by 2 desc
  `);
  const topCustomers = await rows(tx, sql`
    select c.id, c.display_name as name, c.customer_type as type, count(o.id)::int as orders,
      coalesce(sum(o.total),0) as value, coalesce(sum(o.total_quantity),0)::int as quantity, max(o.created_at) as last_order
    from orders o join customers c on c.id = o.customer_id
    where o.created_at >= ${start} and o.created_at < ${end} and o.status not in ('CANCELLED','REJECTED')
    group by c.id order by orders desc, value desc limit 10
  `);
  const byWeekday = await rows(tx, sql`
    select extract(isodow from (created_at at time zone 'UTC') + interval '2 hours')::int as dow, count(*)::int as orders
    from orders where created_at >= ${start} and created_at < ${end} group by 1 order by 1
  `);
  const byCustomerType = await rows(tx, sql`
    select c.customer_type as type, count(o.id)::int as orders, coalesce(sum(o.total),0) as value
    from orders o join customers c on c.id = o.customer_id
    where o.created_at >= ${start} and o.created_at < ${end} and o.status not in ('CANCELLED','REJECTED')
    group by 1
  `);

  const f = <T>(v: T) => (financial ? v : null);
  return {
    range,
    financial,
    kpis: {
      totalOrders: num(k.total_orders),
      ordersToday: num(k.orders_today),
      pendingOrders: num(k.pending),
      approvedOrders: num(k.approved),
      processingOrders: num(k.processing),
      inDelivery: num(k.in_delivery),
      completedDeliveries: num(k.delivered),
      failedDeliveries: num(failed.failed),
      cancelledOrders: num(k.cancelled),
      rejectedOrders: num(k.rejected),
      singleOrders: num(k.single_orders),
      groupedOrders: num(k.grouped_orders),
      quantitySold: num(k.quantity_sold),
      weightDeliveredKg: Number(k.weight_delivered ?? 0).toFixed(1),
      orderValue: f(money(k.order_value)),
      paidRevenue: f(money(paid.paid)),
      outstanding: f(money(k.outstanding)),
      paymentsAwaitingVerification: num(pendingPay.n),
      paymentsAwaitingAmount: f(money(pendingPay.amount)),
      trucksTotal: num(fleet.total),
      trucksActive: num(fleet.active),
      trucksAvailable: num(fleet.available),
      trucksInMaintenance: num(fleet.in_maintenance),
      truckUtilizationPercent: util.avg_util === null ? null : Math.round(Number(util.avg_util) * 10) / 10,
      completedTrips: num(util.trips),
    },
    charts: {
      daily: daily.map((d) => ({
        day: d.day,
        orders: num(d.orders),
        value: f(Number(d.value)),
        paid: f(Number(dailyPaid.find((p) => p.day === d.day)?.paid ?? 0)),
        delivered: num(dailyDeliveries.find((x) => x.day === d.day)?.delivered),
        failed: num(dailyDeliveries.find((x) => x.day === d.day)?.failed),
      })),
      monthly: monthly.map((m) => ({ month: m.month, orders: num(m.orders), value: f(Number(m.value)) })),
      productDemand: productDemand.map((p) => ({ productId: p.product_id, name: p.name, size: Number(p.size), quantity: num(p.quantity), revenue: f(Number(p.revenue)), weight: Number(p.weight) })),
      bySize: bySize.map((s) => ({ size: Number(s.size), quantity: num(s.quantity), revenue: f(Number(s.revenue)) })),
      singleVsGrouped: [
        { name: 'Single', value: num(k.single_orders) },
        { name: 'Grouped', value: num(k.grouped_orders) },
      ],
      deliveryPerformance: {
        delivered: num(onTime[0]?.delivered),
        failed: num(failed.failed),
        withWindow: num(onTime[0]?.with_window),
        onTime: num(onTime[0]?.on_time),
        failureReasons: failureReasons.map((r) => ({ reason: r.reason, count: num(r.count) })),
      },
      paymentStatus: financial ? paymentStatus.map((p) => ({ status: p.status, orders: num(p.orders), value: Number(p.value), outstanding: Number(p.outstanding) })) : null,
      paymentsByMethod: financial ? byMethod.map((m) => ({ method: m.method, payments: num(m.payments), amount: Number(m.amount) })) : null,
      truckUtilization: truckUtil.map((t) => ({
        id: t.id,
        code: t.code,
        registration: t.registration,
        capacityKg: num(t.capacity),
        trips: num(t.trips),
        weightKg: Number(t.weight),
        avgUtilizationPercent: t.avg_util === null ? null : Math.round(Number(t.avg_util) * 10) / 10,
        distanceKm: Number(t.distance),
      })),
      topCustomers: topCustomers.map((c) => ({ id: c.id, name: c.name, type: c.type, orders: num(c.orders), value: f(Number(c.value)), quantity: num(c.quantity), lastOrder: c.last_order })),
      byWeekday: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ dow: d, orders: num(byWeekday.find((w) => num(w.dow) === d)?.orders) })),
      byCustomerType: byCustomerType.map((c) => ({ type: c.type, orders: num(c.orders), value: f(Number(c.value)) })),
    },
  };
}
