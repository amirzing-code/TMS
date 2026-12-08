// Navigation definition shared by the sidebar, bottom nav, More page and search palette.
export const NAV = [
  { key: 'dashboard', label: 'Dashboard', icon: 'layout-dashboard', href: '#/dashboard', group: 'main' },
  { key: 'customers', label: 'Customers', icon: 'users', href: '#/customers', group: 'main' },
  { key: 'measurements', label: 'Measurements', icon: 'ruler', href: '#/measurements', group: 'main' },
  { key: 'orders', label: 'Orders', icon: 'clipboard-list', href: '#/orders', group: 'main' },
  { key: 'production', label: 'Production', icon: 'square-kanban', href: '#/production', group: 'main' },
  { key: 'catalog', label: 'Clothing Catalog', icon: 'shirt', href: '#/catalog', group: 'main' },
  { key: 'invoices', label: 'Invoices', icon: 'file-text', href: '#/invoices', group: 'finance' },
  { key: 'payments', label: 'Payments', icon: 'wallet', href: '#/payments', group: 'finance' },
  { key: 'expenses', label: 'Expenses', icon: 'banknote', href: '#/expenses', group: 'finance' },
  { key: 'reports', label: 'Reports', icon: 'chart-column', href: '#/reports', group: 'finance' },
  { key: 'backup', label: 'Backup & Restore', icon: 'database-backup', href: '#/backup', group: 'system' },
  { key: 'settings', label: 'Settings', icon: 'settings', href: '#/settings', group: 'system' },
];

export const BOTTOM_NAV = [
  { key: 'dashboard', label: 'Home', icon: 'house', href: '#/dashboard' },
  { key: 'customers', label: 'Customers', icon: 'users', href: '#/customers' },
  { key: 'orders', label: 'Orders', icon: 'clipboard-list', href: '#/orders' },
  { key: 'payments', label: 'Payments', icon: 'wallet', href: '#/payments' },
  { key: 'more', label: 'More', icon: 'ellipsis', href: '#/more' },
];

/** Which nav key is active for a route path. */
export function navKeyFor(path) {
  const seg = path.split('/')[1] || 'dashboard';
  return seg;
}
