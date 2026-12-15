import type { RoleCode } from './enums';

/**
 * Permission catalogue. Every protected API endpoint declares the permission
 * it requires; roles are granted permissions via the role_permissions table
 * (editable by a Super Administrator). The defaults below seed that table.
 */
export const PERMISSIONS = {
  // Orders
  'orders.view': 'View all customer orders',
  'orders.create': 'Place orders on behalf of customers (phone / walk-in)',
  'orders.review': 'Approve or reject orders',
  'orders.process': 'Move orders through processing statuses',
  'orders.cancel': 'Cancel orders',
  'orders.notes': 'Add internal notes to orders',
  'orders.export': 'Export orders to Excel / PDF',
  // Customers
  'customers.view': 'View customer accounts',
  'customers.view_sensitive': 'View TIN, purchase code and full contact details',
  'customers.manage': 'Edit and verify customer accounts',
  // Payments
  'payments.view': 'View payments and balances',
  'payments.record': 'Record payments received',
  'payments.verify': 'Verify or reject payments',
  'payments.refund': 'Record refunds',
  // Dispatch
  'dispatch.view': 'View dispatch operations and delivery groups',
  'dispatch.manage_groups': 'Create, edit, split and merge delivery groups',
  'dispatch.assign': 'Assign trucks and drivers, plan routes',
  'dispatch.override': 'Change deliveries that are already in progress',
  // Deliveries (driver execution)
  'deliveries.execute': 'Execute assigned deliveries (driver)',
  // Fleet & drivers
  'fleet.view': 'View trucks',
  'fleet.manage': 'Register and edit trucks, record maintenance',
  'drivers.view': 'View drivers',
  'drivers.manage': 'Manage driver profiles',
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
  { module: 'Orders', permissions: ['orders.view', 'orders.create', 'orders.review', 'orders.process', 'orders.cancel', 'orders.notes', 'orders.export'] },
  { module: 'Customers', permissions: ['customers.view', 'customers.view_sensitive', 'customers.manage'] },
  { module: 'Payments', permissions: ['payments.view', 'payments.record', 'payments.verify', 'payments.refund'] },
  { module: 'Dispatch', permissions: ['dispatch.view', 'dispatch.manage_groups', 'dispatch.assign', 'dispatch.override', 'deliveries.execute'] },
  { module: 'Fleet & Drivers', permissions: ['fleet.view', 'fleet.manage', 'drivers.view', 'drivers.manage'] },
  { module: 'Products & Inventory', permissions: ['products.manage', 'inventory.view', 'inventory.manage'] },
  { module: 'Reports', permissions: ['reports.view', 'reports.financial', 'reports.export'] },
  { module: 'Administration', permissions: ['users.manage', 'roles.manage', 'settings.manage', 'audit.view', 'branches.manage'] },
];

export const DEFAULT_ROLE_PERMISSIONS: Record<RoleCode, Permission[]> = {
  SUPER_ADMIN: ALL_PERMISSIONS.filter((p) => p !== 'deliveries.execute'),
  ORDER_MANAGER: [
    'orders.view', 'orders.create', 'orders.review', 'orders.process', 'orders.cancel', 'orders.notes', 'orders.export',
    'customers.view', 'customers.view_sensitive', 'customers.manage',
    'payments.view', 'payments.record', 'payments.verify',
    'dispatch.view', 'inventory.view', 'reports.view',
  ],
  DISPATCHER: [
    'orders.view', 'orders.notes', 'customers.view',
    'dispatch.view', 'dispatch.manage_groups', 'dispatch.assign',
    'fleet.view', 'drivers.view', 'inventory.view', 'reports.view',
  ],
  DRIVER: ['deliveries.execute'],
  FINANCE_OFFICER: [
    'orders.view', 'orders.export', 'customers.view', 'customers.view_sensitive',
    'payments.view', 'payments.record', 'payments.verify', 'payments.refund',
    'reports.view', 'reports.financial', 'reports.export',
  ],
  INVENTORY_MANAGER: [
    'orders.view', 'products.manage', 'inventory.view', 'inventory.manage', 'reports.view', 'reports.export',
  ],
  CUSTOMER: [],
};

export const STAFF_ROLES: RoleCode[] = ['SUPER_ADMIN', 'ORDER_MANAGER', 'DISPATCHER', 'FINANCE_OFFICER', 'INVENTORY_MANAGER'];
