import * as db from './storage.js';
import { t } from '../i18n/i18n.js';

const clean = (d) => ({
  name: (d.name || '').trim(),
  phone: (d.phone || '').trim(),
  whatsapp: (d.whatsapp || '').trim(),
  email: (d.email || '').trim(),
  address: (d.address || '').trim(),
  gender: d.gender || '',
  preferredStyle: (d.preferredStyle || '').trim(),
  notes: (d.notes || '').trim(),
});

export function createCustomer(data) {
  return db.transaction(() => db.create('customers', { ...clean(data), code: db.nextCustomerCode(), status: 'active' }));
}

export function updateCustomer(id, data) {
  return db.update('customers', id, clean(data));
}

/** Records that reference a customer. */
export function customerLinks(id) {
  return {
    orders: db.getAll('orders').filter((o) => o.customerId === id).length,
    invoices: db.getAll('invoices').filter((i) => i.customerId === id).length,
    payments: db.getAll('payments').filter((p) => p.customerId === id).length,
    measurements: db.getAll('measurements').filter((m) => m.customerId === id).length,
  };
}

/**
 * Delete a customer. Customers with orders, invoices or payments cannot be deleted
 * (that would break transaction history) — archive them instead. Their measurement
 * records are deleted together with the customer.
 */
export function deleteCustomer(id) {
  const l = customerLinks(id);
  if (l.orders || l.invoices || l.payments) {
    throw new Error(t('This customer has orders, invoices or payments. Archive the customer instead so the history stays intact.'));
  }
  return db.transaction(() => {
    for (const m of db.getAll('measurements').filter((x) => x.customerId === id)) db.remove('measurements', m.id);
    db.remove('customers', id);
  });
}

export function searchCustomers(q, { includeArchived = false } = {}) {
  const s = String(q || '').trim().toLowerCase();
  const digits = s.replace(/\D/g, '');
  return db.getAll('customers', { includeArchived }).filter((c) => {
    if (!s) return true;
    return c.name.toLowerCase().includes(s)
      || (c.code || '').toLowerCase().includes(s)
      || (c.email || '').toLowerCase().includes(s)
      || (digits.length >= 3 && ((c.phone || '').replace(/\D/g, '').includes(digits) || (c.whatsapp || '').replace(/\D/g, '').includes(digits)));
  });
}

export function trackRecentCustomer(id) {
  const list = db.ui.get('recentCustomers', []).filter((x) => x !== id);
  list.unshift(id);
  db.ui.set('recentCustomers', list.slice(0, 8));
}

export function recentCustomers() {
  return db.ui.get('recentCustomers', []).map((id) => db.getById('customers', id)).filter(Boolean);
}
