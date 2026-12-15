import type { Request, Response } from 'express';

/**
 * Lightweight API reference served at GET /api/docs. Every state-changing
 * request must send `X-Requested-With: jgo-web` and the session cookie.
 */
const ENDPOINTS: [string, string, string, string][] = [
  // method, path, permission / audience, description
  ['POST', '/api/auth/register', 'public', 'Register a customer account (individual or business)'],
  ['POST', '/api/auth/login', 'public', 'Sign in; sets an httpOnly session cookie'],
  ['POST', '/api/auth/logout', 'any', 'Revoke the current session'],
  ['GET', '/api/auth/me', 'any', 'Current user, role and permissions'],
  ['POST', '/api/auth/verify-email/request|confirm', 'any/public', 'E-mail verification'],
  ['POST', '/api/auth/forgot-password', 'public', 'Request a password reset link'],
  ['POST', '/api/auth/reset-password', 'public', 'Reset password with a token'],
  ['POST', '/api/auth/change-password', 'any', 'Change own password'],
  ['GET', '/api/public/catalogue', 'public', 'Active products with live availability'],
  ['GET', '/api/public/payment-methods', 'public', 'Active payment methods'],
  ['GET', '/api/public/config', 'public', 'Company, branding, scheduling and fee settings'],
  ['GET/PUT', '/api/customer/profile', 'customer', 'Own profile'],
  ['GET/POST/PUT/DELETE', '/api/customer/addresses[/:id]', 'customer', 'Saved delivery addresses'],
  ['GET/POST', '/api/customer/orders', 'customer', 'List / place orders'],
  ['GET', '/api/customer/orders/:id', 'customer', 'Order detail and tracking'],
  ['POST', '/api/customer/orders/:id/cancel', 'customer', 'Cancel (pending / under review only)'],
  ['POST', '/api/customer/orders/:id/payments', 'customer', 'Declare a payment (pending verification)'],
  ['GET', '/api/customer/orders/:id/invoice', 'customer', 'Pro-forma invoice / receipt PDF'],
  ['GET', '/api/customer/dashboard', 'customer', 'Dashboard summary'],
  ['GET', '/api/notifications', 'any', 'In-app notifications'],
  ['GET', '/api/admin/orders', 'orders.view', 'Orders table with filters, sorting, pagination'],
  ['GET', '/api/admin/orders/export?format=xlsx|pdf', 'orders.export', 'Export filtered orders'],
  ['GET', '/api/admin/orders/:id', 'orders.view', 'Order detail incl. history, payments, delivery, audit'],
  ['POST', '/api/admin/orders/:id/status', 'orders.review|process|cancel', 'Status transition (validated state machine)'],
  ['POST', '/api/admin/orders/:id/notes', 'orders.notes', 'Internal note'],
  ['GET', '/api/admin/customers[/:id]', 'customers.view', 'Customers (TIN / purchase code masked without customers.view_sensitive)'],
  ['POST', '/api/admin/customers/:id/verification', 'customers.manage', 'Verify / unverify customer'],
  ['GET', '/api/admin/payments', 'payments.view', 'Payments'],
  ['GET', '/api/admin/payments/outstanding', 'payments.view', 'Orders with balances'],
  ['POST', '/api/admin/payments', 'payments.record', 'Record a received payment'],
  ['POST', '/api/admin/payments/:id/verify|reject|refund', 'payments.verify|refund', 'Payment verification workflow'],
  ['GET', '/api/admin/dispatch/board', 'dispatch.view', 'Dispatcher operations board'],
  ['GET', '/api/admin/dispatch/suggestions', 'dispatch.view', 'Grouping engine suggestions'],
  ['GET/POST', '/api/admin/dispatch/groups', 'dispatch.view / manage_groups', 'Delivery groups'],
  ['POST', '/api/admin/dispatch/groups/:id/orders | split | dissolve, /groups/merge', 'dispatch.manage_groups', 'Edit groups'],
  ['GET', '/api/admin/dispatch/truck-options?weightKg=', 'dispatch.view', 'Truck evaluation and recommendation'],
  ['POST', '/api/admin/dispatch/deliveries', 'dispatch.assign', 'Plan a trip (truck, driver, route)'],
  ['POST', '/api/admin/dispatch/deliveries/:id/driver|truck|replan|cancel', 'dispatch.assign', 'Manage trips before departure'],
  ['POST', '/api/admin/dispatch/deliveries/:id/stops/:stopId/remove', 'dispatch.override', 'Remove a stop from a trip in progress'],
  ['GET/POST/PUT', '/api/admin/fleet/trucks[/:id]', 'fleet.view / manage', 'Trucks, status, maintenance, history'],
  ['GET/POST/PUT', '/api/admin/fleet/drivers[/:id]', 'drivers.view / manage', 'Drivers'],
  ['GET/POST/PUT', '/api/admin/products[/:id]', 'products.manage', 'Products, prices, weights, images'],
  ['GET', '/api/admin/inventory', 'inventory.view', 'Physical / reserved / available stock'],
  ['POST', '/api/admin/inventory/receive|adjust', 'inventory.manage', 'Stock receipts and adjustments'],
  ['GET', '/api/admin/reports/overview', 'reports.view', 'KPIs and chart data (financial fields need reports.financial)'],
  ['GET', '/api/admin/reports/export/:type', 'reports.export', 'orders|deliveries|payments|sales|inventory|fleet|customers'],
  ['GET/POST/PUT', '/api/admin/users, /roles', 'users.manage / roles.manage', 'Staff accounts and RBAC'],
  ['GET/PUT', '/api/admin/settings[/:key]', 'settings.manage', 'Configuration'],
  ['GET', '/api/admin/audit-logs', 'audit.view', 'Audit trail'],
  ['GET', '/api/driver/trips[/:id]', 'deliveries.execute', 'Driver trips'],
  ['POST', '/api/driver/trips/:id/start, /stops/:stopId/arrive|complete, /issues', 'deliveries.execute', 'Trip execution & proof of delivery (idempotent via clientMutationId)'],
  ['POST', '/api/driver/location', 'deliveries.execute', 'Share real device location during a trip'],
];

export function apiDocs(_req: Request, res: Response) {
  res.json({
    name: 'Jibu Gas One API',
    authentication: 'Session cookie (jgo_session, httpOnly). State-changing requests require header X-Requested-With: jgo-web.',
    errors: '{ error: { code, message, details } } with HTTP 400/401/403/404/409/422/429/500',
    endpoints: ENDPOINTS.map(([method, path, access, description]) => ({ method, path, access, description })),
  });
}
