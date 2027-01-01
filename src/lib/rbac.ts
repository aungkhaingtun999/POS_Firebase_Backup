import type {
  AppRoute,
  EffectiveRole,
  RolePermissions,
  StoreSettings,
  UserRole,
} from '../types/erp';
import { isRouteEnabledForStore } from './businessMode';

export function emailToMemberKey(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_')
    .slice(0, 80);
}

export function buildInviteId(storeId: string, memberKey: string): string {
  return `${storeId.slice(0, 40)}_${memberKey.slice(0, 80)}`;
}

export const ROLE_LABELS: Record<EffectiveRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  manager: 'Manager',
  cashier: 'Cashier',
  waiter: 'Waiter',
  kitchen: 'Kitchen Staff',
  warehouse: 'Warehouse',
  viewer: 'Viewer',
};

export const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  admin: 'Full store access and can manage staff accounts (except other admins).',
  manager: 'Daily operations, tables, menu, pricing, expenses, refunds, and reports.',
  cashier: 'POS checkout, cash shifts, split bills, customer lookup, and receipts.',
  waiter: 'Floor plan, table orders, modifiers, course firing, and QR table orders.',
  kitchen: 'Kitchen Display System (KDS) station queue and order prep status updates.',
  warehouse: 'Products catalog, inventory FIFO/recipes, purchases, and suppliers.',
  viewer: 'Read-only visibility into dashboards, sales, catalog, and reports.',
};

export const ALL_PERMISSION_KEYS: (keyof RolePermissions)[] = [
  'pos',
  'tables',
  'kitchen',
  'menu',
  'recipes',
  'qrOrdering',
  'sales',
  'refund',
  'products',
  'inventory',
  'pricing',
  'purchases',
  'expenses',
  'shifts',
  'customers',
  'suppliers',
  'reports',
  'importBackup',
  'audit',
  'settings',
  'users',
];

export const PERMISSION_LABELS: Record<keyof RolePermissions, string> = {
  pos: 'POS Checkout',
  tables: 'Tables & Floor Plan',
  kitchen: 'Kitchen Display (KDS)',
  menu: 'Menu & Modifiers',
  recipes: 'Recipes & Ingredients',
  qrOrdering: 'QR & Online Orders',
  sales: 'Sales History',
  refund: 'Process Refunds',
  products: 'Manage Products',
  inventory: 'Inventory & FIFO',
  pricing: 'Pricing Engine',
  purchases: 'Purchases (PO)',
  expenses: 'Operating Expenses',
  shifts: 'Cash Register Shifts',
  customers: 'Customers',
  suppliers: 'Suppliers',
  reports: 'Financial Reports',
  importBackup: 'Import & Backup',
  audit: 'Audit Trail',
  settings: 'Store Settings',
  users: 'User Control',
};

export const OWNER_PERMISSIONS: RolePermissions = {
  pos: true,
  tables: true,
  kitchen: true,
  menu: true,
  recipes: true,
  qrOrdering: true,
  sales: true,
  refund: true,
  products: true,
  inventory: true,
  pricing: true,
  purchases: true,
  expenses: true,
  shifts: true,
  customers: true,
  suppliers: true,
  reports: true,
  importBackup: true,
  audit: true,
  settings: true,
  users: true,
};

export const ROLE_DEFAULT_PERMISSIONS: Record<UserRole, RolePermissions> = {
  admin: { ...OWNER_PERMISSIONS },
  manager: {
    pos: true,
    tables: true,
    kitchen: true,
    menu: true,
    recipes: true,
    qrOrdering: true,
    sales: true,
    refund: true,
    products: true,
    inventory: true,
    pricing: true,
    purchases: true,
    expenses: true,
    shifts: true,
    customers: true,
    suppliers: true,
    reports: true,
    importBackup: false,
    audit: true,
    settings: false,
    users: false,
  },
  cashier: {
    pos: true,
    tables: true,
    kitchen: false,
    menu: false,
    recipes: false,
    qrOrdering: true,
    sales: true,
    refund: false,
    products: false,
    inventory: false,
    pricing: false,
    purchases: false,
    expenses: false,
    shifts: true,
    customers: true,
    suppliers: false,
    reports: false,
    importBackup: false,
    audit: false,
    settings: false,
    users: false,
  },
  waiter: {
    pos: false,
    tables: true,
    kitchen: true,
    menu: false,
    recipes: false,
    qrOrdering: true,
    sales: false,
    refund: false,
    products: false,
    inventory: false,
    pricing: false,
    purchases: false,
    expenses: false,
    shifts: false,
    customers: true,
    suppliers: false,
    reports: false,
    importBackup: false,
    audit: false,
    settings: false,
    users: false,
  },
  kitchen: {
    pos: false,
    tables: false,
    kitchen: true,
    menu: false,
    recipes: true,
    qrOrdering: false,
    sales: false,
    refund: false,
    products: false,
    inventory: false,
    pricing: false,
    purchases: false,
    expenses: false,
    shifts: false,
    customers: false,
    suppliers: false,
    reports: false,
    importBackup: false,
    audit: false,
    settings: false,
    users: false,
  },
  warehouse: {
    pos: false,
    tables: false,
    kitchen: false,
    menu: false,
    recipes: true,
    qrOrdering: false,
    sales: false,
    refund: false,
    products: true,
    inventory: true,
    pricing: false,
    purchases: true,
    expenses: false,
    shifts: false,
    customers: false,
    suppliers: true,
    reports: false,
    importBackup: false,
    audit: false,
    settings: false,
    users: false,
  },
  viewer: {
    pos: false,
    tables: true,
    kitchen: true,
    menu: true,
    recipes: true,
    qrOrdering: false,
    sales: true,
    refund: false,
    products: true,
    inventory: true,
    pricing: false,
    purchases: false,
    expenses: false,
    shifts: false,
    customers: true,
    suppliers: true,
    reports: true,
    importBackup: false,
    audit: false,
    settings: false,
    users: false,
  },
};

export function roleDefaultDiscountCap(role: EffectiveRole): number {
  if (role === 'owner' || role === 'admin') return 100;
  if (role === 'manager') return 25;
  if (role === 'cashier') return 10;
  if (role === 'waiter') return 5;
  return 0;
}

export function canAccessRoute(
  route: AppRoute,
  role: EffectiveRole,
  perms: RolePermissions,
  store?: Partial<StoreSettings> | null,
): boolean {
  if (store && !isRouteEnabledForStore(route, store)) {
    return false;
  }
  if (role === 'owner') return true;
  switch (route) {
    case 'dashboard':
      return true;
    case 'pos':
      return perms.pos;
    case 'tables':
      return Boolean(perms.tables || perms.pos || role === 'waiter');
    case 'kitchen':
      return Boolean(perms.kitchen || role === 'kitchen' || role === 'waiter');
    case 'menu':
      return Boolean(perms.menu || perms.products || isManagerUpRole(role));
    case 'recipes':
      return Boolean(perms.recipes || perms.inventory || role === 'kitchen' || isManagerUpRole(role));
    case 'qr_ordering':
      return Boolean(perms.qrOrdering || perms.tables || perms.pos || isManagerUpRole(role));
    case 'sales':
      return perms.sales;
    case 'products':
      return perms.products;
    case 'inventory':
    case 'stock_transfers':
      return perms.inventory;
    case 'barcodes':
      return perms.products || perms.inventory;
    case 'pricing':
      return perms.pricing;
    case 'purchases':
      return perms.purchases;
    case 'expenses':
      return perms.expenses;
    case 'shifts':
      return perms.shifts;
    case 'customers':
      return perms.customers;
    case 'suppliers':
      return perms.suppliers;
    case 'reports':
      return perms.reports;
    case 'approvals':
      return perms.pos || perms.sales || perms.refund || perms.inventory || isManagerUpRole(role);
    case 'import_backup':
      return perms.importBackup;
    case 'users':
      return perms.users || role === 'admin';
    case 'saas_admin':
      return false;
    case 'audit':
      return perms.audit || role === 'admin' || role === 'manager';
    case 'billing_portal':
    case 'settings':
      return perms.settings || role === 'admin';
    default:
      return false;
  }
}

export function getDefaultRoute(
  role: EffectiveRole,
  perms: RolePermissions,
  store?: Partial<StoreSettings> | null,
): AppRoute {
  if (role === 'kitchen' && canAccessRoute('kitchen', role, perms, store)) return 'kitchen';
  if (role === 'waiter' && canAccessRoute('tables', role, perms, store)) return 'tables';
  if (role === 'cashier' && canAccessRoute('pos', role, perms, store)) return 'pos';
  if (role === 'warehouse' && canAccessRoute('inventory', role, perms, store)) return 'inventory';
  return 'dashboard';
}

export function isManagerUpRole(role: EffectiveRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager';
}

export function isOwnerOrAdminRole(role: EffectiveRole): boolean {
  return role === 'owner' || role === 'admin';
}

export function isRestaurantStaffRole(role: EffectiveRole): boolean {
  return isManagerUpRole(role) || role === 'cashier' || role === 'waiter' || role === 'kitchen';
}
