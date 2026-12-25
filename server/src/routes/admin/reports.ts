import { Router } from 'express';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DELIVERY_AREA_LABELS, findWay, ORDER_STATUS_LABELS, PROBLEM_CATEGORY_LABELS, type DeliveryArea, type OrderStatus } from '@jgo/shared';
import { getDb } from '../../db/client';
import { parse, isoDate } from '../../lib/validate';
import { addDays, kigaliDayStartUtc, resolveRange } from '../../lib/time';
import { authOf } from '../../http/util';
import { requirePermission } from '../../http/auth';
import { forbidden } from '../../lib/errors';
import { getOverview, rows } from '../../services/analytics';
import { audit } from '../../services/audit';
import { sendExport, type ExportTable } from '../../services/exporter';
import { getSettings } from '../../services/settings';

export const adminReportsRouter = Router();

const rangeSchema = z.object({
  preset: z.enum(['today', 'yesterday', 'this_week', 'this_month', 'last_month', 'last_30_days', 'custom']).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

adminReportsRouter.get('/overview', requirePermission('reports.view'), async (req, res) => {
  const a = authOf(req);
  const r = parse(rangeSchema, req.query);
  const range = resolveRange(r.preset, r.from, r.to);
  res.json(await getOverview(getDb(), range, a.permissions.has('reports.financial')));
});

const REPORTS = ['orders', 'handovers', 'problems', 'payments', 'sales', 'inventory', 'customers'] as const;
const FINANCIAL: (typeof REPORTS)[number][] = ['payments', 'sales'];

adminReportsRouter.get('/export/:type', requirePermission('reports.export'), async (req, res) => {
  const a = authOf(req);
  const type = parse(z.enum(REPORTS), req.params.type);
  if (FINANCIAL.includes(type) && !a.permissions.has('reports.financial')) throw forbidden('Financial reports require the financial reporting permission.');
  const r = parse(rangeSchema.extend({ format: z.enum(['xlsx', 'pdf']).default('xlsx') }), req.query);
  const range = resolveRange(r.preset, r.from, r.to);
  const start = kigaliDayStartUtc(range.from);
  const end = kigaliDayStartUtc(addDays(range.to, 1));
  const s = await getSettings();
  const db = getDb();
  const subtitle = `Period ${range.from} to ${range.to}`;
  let table: Omit<ExportTable, 'company' | 'subtitle'>;

  switch (type) {
    case 'orders': {
      const data = await rows(db, sql`
        select o.order_number, c.display_name as customer, o.status, o.payment_status, o.delivery_area, o.delivery_way, o.total_quantity, o.total_weight_kg, o.total, o.amount_paid, o.total - o.amount_paid as outstanding, o.created_at, o.delivered_at,
          (select string_agg(oi.product_name || ' × ' || oi.quantity, '; ') from order_items oi where oi.order_id = o.id) as products
        from orders o join customers c on c.id = o.customer_id
        where o.created_at >= ${start} and o.created_at < ${end} order by o.created_at`);
      table = {
        title: 'Orders report',
        filename: `orders-report-${range.from}-${range.to}`,
        columns: [
          { header: 'Order', key: 'order_number', width: 15 },
          { header: 'Customer', key: 'customer', width: 20 },
          { header: 'Products', key: 'products', width: 28 },
          { header: 'Qty', key: 'total_quantity', width: 6, type: 'number' },
          { header: 'Weight kg', key: 'total_weight_kg', width: 9, type: 'weight' },
          { header: 'Total', key: 'total', width: 11, type: 'money' },
          { header: 'Paid', key: 'amount_paid', width: 11, type: 'money' },
          { header: 'Status', key: 'status', width: 13 },
          { header: 'Payment', key: 'payment_status', width: 13 },
          { header: 'Area', key: 'area', width: 11 },
          { header: 'Delivery way', key: 'way', width: 12 },
          { header: 'Ordered', key: 'created_at', width: 14, type: 'datetime' },
          { header: 'Received', key: 'delivered_at', width: 14, type: 'datetime' },
        ],
        rows: data.map((d) => ({
          ...d,
          status: ORDER_STATUS_LABELS[d.status as OrderStatus] ?? d.status,
          area: DELIVERY_AREA_LABELS[d.delivery_area as DeliveryArea] ?? '',
          way: findWay(s.deliveryWays, d.delivery_way)?.label ?? '',
        })),
        totals: {
          total_quantity: data.reduce((x, d) => x + Number(d.total_quantity), 0),
          total_weight_kg: data.reduce((x, d) => x + Number(d.total_weight_kg), 0),
          total: data.reduce((x, d) => x + Number(d.total), 0),
          amount_paid: data.reduce((x, d) => x + Number(d.amount_paid), 0),
        },
      };
      if (!a.permissions.has('reports.financial')) {
        table.columns = table.columns.filter((c) => !['total', 'amount_paid'].includes(c.key));
      }
      break;
    }
    case 'handovers': {
      const data = await rows(db, sql`
        select h.reference, h.handed_over_at as created_at, h.delivery_way, h.driver_name, h.driver_phone, h.vehicle_plate, h.order_count, h.total_weight_kg, h.trips,
          h.special_case, u.full_name as handed_over_by,
          (select string_agg(o.order_number, ', ' order by o.order_number) from orders o where o.handover_id = h.id) as orders
        from handovers h join users u on u.id = h.handed_over_by_id
        where h.status = 'HANDED_OVER' and h.handed_over_at >= ${start} and h.handed_over_at < ${end} order by h.handed_over_at`);
      table = {
        title: 'Trips handed to drivers',
        filename: `handovers-${range.from}-${range.to}`,
        columns: [
          { header: 'Trip', key: 'reference', width: 15 },
          { header: 'Date', key: 'created_at', width: 14, type: 'datetime' },
          { header: 'Delivery way', key: 'way', width: 12 },
          { header: 'Driver', key: 'driver_name', width: 16 },
          { header: 'Phone', key: 'driver_phone', width: 13 },
          { header: 'Vehicle', key: 'vehicle_plate', width: 10 },
          { header: 'Orders', key: 'order_count', width: 7, type: 'number' },
          { header: 'Order numbers', key: 'orders', width: 30 },
          { header: 'Load kg', key: 'total_weight_kg', width: 9, type: 'weight' },
          { header: 'Trips', key: 'trips', width: 6, type: 'number' },
          { header: 'Special case', key: 'special', width: 9 },
          { header: 'By', key: 'handed_over_by', width: 14 },
        ],
        rows: data.map((d) => ({ ...d, way: findWay(s.deliveryWays, d.delivery_way)?.label ?? d.delivery_way, special: d.special_case ? 'Below minimum' : '' })),
        totals: {
          order_count: data.reduce((x, d) => x + Number(d.order_count), 0),
          total_weight_kg: data.reduce((x, d) => x + Number(d.total_weight_kg), 0),
          trips: data.reduce((x, d) => x + Number(d.trips), 0),
        },
      };
      break;
    }
    case 'problems': {
      const data = await rows(db, sql`
        select o.order_number, c.display_name as customer, p.category, p.description, p.created_at, p.outcome, p.resolution, p.resolved_at, u.full_name as resolved_by
        from order_problems p join orders o on o.id = p.order_id join customers c on c.id = o.customer_id left join users u on u.id = p.resolved_by_id
        where p.created_at >= ${start} and p.created_at < ${end} order by p.created_at`);
      table = {
        title: 'Problems reported by customers',
        filename: `problems-${range.from}-${range.to}`,
        columns: [
          { header: 'Order', key: 'order_number', width: 15 },
          { header: 'Customer', key: 'customer', width: 18 },
          { header: 'Problem', key: 'category_label', width: 18 },
          { header: 'Details', key: 'description', width: 30 },
          { header: 'Reported', key: 'created_at', width: 14, type: 'datetime' },
          { header: 'Outcome', key: 'outcome_label', width: 13 },
          { header: 'What was done', key: 'resolution', width: 30 },
          { header: 'By', key: 'resolved_by', width: 14 },
        ],
        rows: data.map((d) => ({
          ...d,
          category_label: PROBLEM_CATEGORY_LABELS[d.category as keyof typeof PROBLEM_CATEGORY_LABELS] ?? d.category,
          outcome_label: d.outcome === 'RESOLVED' ? 'Resolved' : d.outcome === 'REDELIVER' ? 'Delivered again' : 'Open',
        })),
      };
      break;
    }
    case 'payments': {
      const data = await rows(db, sql`
        select p.reference, o.order_number, c.display_name as customer, m.name as method, p.provider_reference, p.amount, p.status, p.paid_at, p.verified_at, u.full_name as verified_by
        from payments p join orders o on o.id = p.order_id join customers c on c.id = p.customer_id join payment_methods m on m.id = p.method_id left join users u on u.id = p.verified_by_id
        where p.paid_at >= ${start} and p.paid_at < ${end} order by p.paid_at`);
      table = {
        title: 'Payments report',
        filename: `payments-report-${range.from}-${range.to}`,
        columns: [
          { header: 'Reference', key: 'reference', width: 14 },
          { header: 'Order', key: 'order_number', width: 15 },
          { header: 'Customer', key: 'customer', width: 20 },
          { header: 'Method', key: 'method', width: 12 },
          { header: 'Provider ref', key: 'provider_reference', width: 14 },
          { header: 'Amount', key: 'amount', width: 11, type: 'money' },
          { header: 'Status', key: 'status', width: 13 },
          { header: 'Paid', key: 'paid_at', width: 14, type: 'datetime' },
          { header: 'Verified', key: 'verified_at', width: 14, type: 'datetime' },
          { header: 'Verified by', key: 'verified_by', width: 14 },
        ],
        rows: data,
        totals: { amount: data.filter((d) => d.status === 'VERIFIED').reduce((x, d) => x + Number(d.amount), 0) },
      };
      break;
    }
    case 'sales': {
      const data = await rows(db, sql`
        select p.sku, oi.product_name, p.cylinder_size_kg, sum(oi.quantity)::int as quantity, sum(oi.line_weight_kg) as weight, sum(oi.line_total) as revenue, count(distinct o.id)::int as orders
        from order_items oi join orders o on o.id = oi.order_id join products p on p.id = oi.product_id
        where o.status = 'DELIVERED' and o.delivered_at >= ${start} and o.delivered_at < ${end}
        group by p.sku, oi.product_name, p.cylinder_size_kg order by p.cylinder_size_kg`);
      table = {
        title: 'Sales report (delivered orders)',
        filename: `sales-${range.from}-${range.to}`,
        columns: [
          { header: 'SKU', key: 'sku', width: 12 },
          { header: 'Product', key: 'product_name', width: 24 },
          { header: 'Size kg', key: 'cylinder_size_kg', width: 8, type: 'weight' },
          { header: 'Orders', key: 'orders', width: 8, type: 'number' },
          { header: 'Units sold', key: 'quantity', width: 10, type: 'number' },
          { header: 'Weight kg', key: 'weight', width: 10, type: 'weight' },
          { header: 'Revenue', key: 'revenue', width: 13, type: 'money' },
        ],
        rows: data,
        totals: { quantity: data.reduce((x, d) => x + Number(d.quantity), 0), weight: data.reduce((x, d) => x + Number(d.weight), 0), revenue: data.reduce((x, d) => x + Number(d.revenue), 0) },
      };
      break;
    }
    case 'inventory': {
      const data = await rows(db, sql`
        select p.sku, p.name, i.physical_qty, i.reserved_qty, i.physical_qty - i.reserved_qty as available,
          coalesce((select sum(quantity_delta) from inventory_movements m where m.product_id = p.id and m.quantity_delta > 0 and m.created_at >= ${start} and m.created_at < ${end}), 0)::int as received,
          coalesce((select -sum(quantity_delta) from inventory_movements m where m.product_id = p.id and m.movement_type = 'DELIVERY' and m.created_at >= ${start} and m.created_at < ${end}), 0)::int as delivered,
          coalesce((select sum(quantity_delta) from inventory_movements m where m.product_id = p.id and m.movement_type in ('ADJUSTMENT_IN','ADJUSTMENT_OUT','RETURN') and m.created_at >= ${start} and m.created_at < ${end}), 0)::int as adjustments
        from products p left join inventory i on i.product_id = p.id order by p.sort_order, p.cylinder_size_kg`);
      table = {
        title: 'Inventory report',
        filename: `inventory-report-${range.from}-${range.to}`,
        columns: [
          { header: 'SKU', key: 'sku', width: 12 },
          { header: 'Product', key: 'name', width: 24 },
          { header: 'Received', key: 'received', width: 9, type: 'number' },
          { header: 'Delivered', key: 'delivered', width: 9, type: 'number' },
          { header: 'Adjustments', key: 'adjustments', width: 10, type: 'number' },
          { header: 'Physical now', key: 'physical_qty', width: 10, type: 'number' },
          { header: 'Reserved now', key: 'reserved_qty', width: 10, type: 'number' },
          { header: 'Available now', key: 'available', width: 10, type: 'number' },
        ],
        rows: data,
      };
      break;
    }
    case 'customers': {
      const data = await rows(db, sql`
        select c.display_name, c.customer_type, c.phone, c.verification_status,
          count(o.id) filter (where o.created_at >= ${start} and o.created_at < ${end})::int as orders,
          coalesce(sum(o.total) filter (where o.created_at >= ${start} and o.created_at < ${end} and o.status not in ('CANCELLED','REJECTED')),0) as value,
          coalesce(sum(o.total - o.amount_paid) filter (where o.status not in ('CANCELLED','REJECTED')),0) as outstanding,
          max(o.created_at) as last_order
        from customers c left join orders o on o.customer_id = c.id group by c.id order by orders desc, c.display_name`);
      table = {
        title: 'Customer report',
        filename: `customers-${range.from}-${range.to}`,
        columns: [
          { header: 'Customer', key: 'display_name', width: 24 },
          { header: 'Type', key: 'customer_type', width: 10 },
          { header: 'Phone', key: 'phone', width: 13 },
          { header: 'Verified', key: 'verification_status', width: 10 },
          { header: 'Orders', key: 'orders', width: 7, type: 'number' },
          { header: 'Order value', key: 'value', width: 12, type: 'money' },
          { header: 'Outstanding', key: 'outstanding', width: 12, type: 'money' },
          { header: 'Last order', key: 'last_order', width: 14, type: 'datetime' },
        ],
        rows: data,
      };
      if (!a.permissions.has('reports.financial')) table.columns = table.columns.filter((c) => !['value', 'outstanding'].includes(c.key));
      break;
    }
  }
  await audit(db, a, { action: 'report.export', entityType: 'report', entityId: type, summary: `Exported ${type} report (${r.format}) for ${range.from} – ${range.to}` });
  await sendExport(res, r.format, { ...table!, company: s.company.name, subtitle });
});

