import * as db from './storage.js';
import { invoiceTotals, invoiceFinance, invoiceStatus, paymentsForInvoice, itemUnitPrice, orderTotals } from './financial.js';
import { uuid } from '../utils/id-generator.js';
import { today, addDays } from '../utils/date.js';
import { round2 } from '../utils/format.js';
import { t } from '../i18n/i18n.js';

export const INVOICE_STATUS = {
  draft: { label: 'Draft', tone: 'neutral' },
  issued: { label: 'Issued', tone: 'info' },
  partial: { label: 'Partially Paid', tone: 'warning' },
  paid: { label: 'Paid', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
};

export function customerSnapshot(customerId) {
  const c = db.getById('customers', customerId);
  if (!c) return {};
  return { name: c.name, code: c.code, phone: c.phone, email: c.email, address: c.address };
}

/** Invoice lines snapshotted from an order's items and additional charges. */
export function linesFromOrder(order) {
  const lines = order.items.map((it) => ({
    id: uuid(),
    name: it.name,
    description: [it.fabric && `Fabric: ${it.fabric}`, it.notes].filter(Boolean).join(' · '),
    quantity: it.quantity,
    unitPrice: itemUnitPrice(it),
  }));
  for (const c of order.charges || []) lines.push({ id: uuid(), name: c.name, description: 'Additional charge', quantity: 1, unitPrice: c.amount });
  return lines;
}

function build(data) {
  const items = (data.items || []).map((it) => ({
    id: it.id || uuid(),
    name: String(it.name || '').trim(),
    description: String(it.description || '').trim(),
    quantity: Number(it.quantity),
    unitPrice: round2(it.unitPrice),
    total: round2(Number(it.quantity) * Number(it.unitPrice)),
  }));
  const rec = {
    orderId: data.orderId || '',
    customerId: data.customerId,
    customerSnapshot: data.customerSnapshot || customerSnapshot(data.customerId),
    date: data.date || today(),
    dueDate: data.dueDate || '',
    items,
    discount: round2(data.discount || 0),
    taxLabel: data.taxLabel || '',
    taxRate: Number(data.taxRate) || 0,
    notes: (data.notes || '').trim(),
    state: data.state || 'issued',
  };
  return { ...rec, ...invoiceTotals(rec) };
}

export function createInvoiceFromOrder(orderId, { state = 'issued', date = today() } = {}) {
  const order = db.getById('orders', orderId);
  if (!order) throw new Error(t('Order not found.'));
  if (order.status === 'cancelled') throw new Error(t('Cannot invoice a cancelled order.'));
  const s = db.getSettings().invoice;
  return db.transaction(() => db.create('invoices', {
    ...build({
      orderId, customerId: order.customerId, date, state,
      dueDate: order.dueDate || addDays(date, s.defaultDueDays || 7),
      items: linesFromOrder(order),
      discount: orderTotals(order).discountAmount,
      taxLabel: s.taxEnabled ? s.taxLabel : '',
      taxRate: s.taxEnabled ? s.taxRate : 0,
    }),
    number: db.nextNumber('invoice', date),
  }));
}

export function updateInvoice(id, data) {
  const cur = db.getById('invoices', id);
  if (!cur) throw new Error(t('Invoice not found.'));
  const rec = build({ ...cur, ...data, customerSnapshot: cur.customerSnapshot });
  if (rec.state === 'cancelled' && paymentsForInvoice(id).length) throw new Error(t('An invoice with payments cannot be cancelled. Delete or move its payments first.'));
  if (rec.state === 'draft' && paymentsForInvoice(id).length) throw new Error(t('An invoice with payments cannot be set back to draft.'));
  const paid = invoiceFinance(cur).paid;
  if (rec.total < paid && !db.getSettings().invoice.allowOverpayment) throw new Error(t('The new total ({total}) is less than the amount already paid ({paid}).', { total: rec.total.toFixed(2), paid: paid.toFixed(2) }));
  return db.update('invoices', id, { ...rec, number: cur.number });
}

/** Re-copy lines from the current order (explicit user action only — invoices are snapshots). */
export function refreshInvoiceFromOrder(id) {
  const inv = db.getById('invoices', id);
  const order = db.getById('orders', inv.orderId);
  if (!order) throw new Error(t('The linked order no longer exists.'));
  return updateInvoice(id, { items: linesFromOrder(order), discount: orderTotals(order).discountAmount });
}

/** Update the customer snapshot to the customer's current details (explicit action). */
export function refreshInvoiceCustomer(id) {
  const inv = db.getById('invoices', id);
  return db.update('invoices', id, { customerSnapshot: customerSnapshot(inv.customerId) });
}

export function setInvoiceState(id, state) {
  return updateInvoice(id, { state });
}

export function deleteInvoice(id) {
  if (paymentsForInvoice(id).length) throw new Error(t('This invoice has payments. Delete its payments first, or keep the invoice.'));
  return db.remove('invoices', id);
}

export function searchInvoices(q) {
  const s = String(q || '').trim().toLowerCase();
  const all = db.getAll('invoices');
  if (!s) return all;
  return all.filter((i) => i.number.toLowerCase().includes(s)
    || (i.customerSnapshot?.name || '').toLowerCase().includes(s)
    || (db.getById('orders', i.orderId)?.number || '').toLowerCase().includes(s));
}

export { invoiceFinance, invoiceStatus };
