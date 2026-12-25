import type { RoleCode } from './enums';

/**
 * Permission catalogue. Every protected API endpoint declares the permission
 * it requires; roles are granted permissions via the role_permissions table
 * (editable by a Super Administrator). The defaults below seed that table.
 */
export const PERMISSIONS = {
  // Orders
  'orders.view': 'View all customer orders',
  'orders.create': 'Take orders for customers (phone / walk-in)',
  'orders.accept': 'Accept new orders and choose the delivery way',
  'orders.cancel': 'Cancel orders',
  'orders.problems': 'Follow up problems reported by customers',
  'orders.confirm_delivery': 'Confirm receipt on behalf of a customer',
  'orders.notes': 'Add internal notes to orders',
  'orders.export': 'Export orders to Excel / PDF',
  // Customers
  'customers.view': 'View customer accounts',
  'customers.view_sensitive': 'View TIN, purchase code and full contact details',
  'customers.manage': 'Edit and verify customer accounts',
  // Payments
  'payments.view': 'View payments and balances',
  'payments.record': 'Record payments received',
  'payments.verify': 'Confirm or reject payments',
  'payments.refund': 'Record refunds',
  // Store
  'store.handover': 'Hand paid orders to drivers',
  // Products & inventory
  'products.manage': 'Create and edit products, prices and weights',
  'inventory.view': 'View stock levels and movements',
  'inventory.manage': 'Record incoming stock and adjustments',
  // Reports
  'reports.view': 'View operational analytics',
  'reports.financial': 'View financial analytics and reports',
  'reports.export': 'Export reports',
  // Administration
  'users.manage': 'Manage staff user accounts',
  'roles.manage': 'Manage roles and permissions',
  'settings.manage': 'Manage company and operational settings',
  'audit.view': 'View audit logs',
  'branches.manage': 'Manage branches / depots',
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export const PERMISSION_MODULES: { module: string; permissions: Permission[] }[] = [
  { module: 'Orders', permissions: ['orders.view', 'orders.create', 'orders.accept', 'orders.cancel', 'orders.problems', 'orders.confirm_delivery', 'orders.notes', 'orders.export'] },
  { module: 'Customers', permissions: ['customers.view', 'customers.view_sensitive', 'customers.manage'] },
  { module: 'Payments', permissions: ['payments.view', 'payments.record', 'payments.verify', 'payments.refund'] },
  { module: 'Store', permissions: ['store.handover', 'products.manage', 'inventory.view', 'inventory.manage'] },
  { module: 'Reports', permissions: ['reports.view', 'reports.financial', 'reports.export'] },
  { module: 'Administration', permissions: ['users.manage', 'roles.manage', 'settings.manage', 'audit.view', 'branches.manage'] },
];

/** Default permissions per role. A Super Administrator can change them in Users → Roles. */
export const DEFAULT_ROLE_PERMISSIONS: Record<RoleCode, Permission[]> = {
  SUPER_ADMIN: ALL_PERMISSIONS,
  // Sales Officer: receives orders, chooses the delivery way, follows up problems
  ORDER_MANAGER: [
    'orders.view', 'orders.create', 'orders.accept', 'orders.cancel', 'orders.problems', 'orders.confirm_delivery', 'orders.notes', 'orders.export',
    'customers.view', 'customers.view_sensitive', 'customers.manage',
    'payments.view', 'inventory.view', 'reports.view',
  ],
  // Finance Officer: confirms that orders are paid
  FINANCE_OFFICER: [
    'orders.view', 'orders.notes', 'orders.export', 'customers.view', 'customers.view_sensitive',
    'payments.view', 'payments.record', 'payments.verify', 'payments.refund',
    'reports.view', 'reports.financial', 'reports.export',
  ],
  // Storekeeper: hands paid orders to drivers and keeps the stock
  INVENTORY_MANAGER: [
    'orders.view', 'orders.notes', 'store.handover', 'products.manage', 'inventory.view', 'inventory.manage', 'reports.view',
  ],
  // Not used by this company (kept so older databases stay valid)
  DISPATCHER: [],
  DRIVER: [],
  CUSTOMER: [],
};

/** Roles that can be given to staff accounts. */
export const STAFF_ROLES: RoleCode[] = ['SUPER_ADMIN', 'ORDER_MANAGER', 'FINANCE_OFFICER', 'INVENTORY_MANAGER'];
