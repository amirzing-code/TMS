import * as db from './storage.js';
import { orderTotals, paymentsForOrder, invoicesForOrder, orderFinance } from './financial.js';
import { uuid } from '../utils/id-generator.js';
import { today, nowISO, daysBetween, addDays } from '../utils/date.js';
import { round2 } from '../utils/format.js';
import { statusLabel } from './seed.js';
import { t, td } from '../i18n/i18n.js';
import { createInvoiceFromOrder } from './invoice.js';
import { recordPayment } from './payment.js';

export const ACTIVE_STATUSES = ['pending', 'confirmed', 'cutting', 'sewing', 'fitting', 'alteration'];
export const IN_PRODUCTION = ['cutting', 'sewing', 'fitting', 'alteration'];
export const CLOSED_STATUSES = ['ready', 'collected', 'cancelled'];

/** Normalise form data into a stored order (prices are snapshots, totals recalculated). */
function build(data, existing = null) {
  const customer = db.getById('customers', data.customerId);
  const items = (data.items || []).map((it) => {
    const ct = db.getById('clothingTypes', it.clothingTypeId);
    return {
      id: it.id || uuid(),
      clothingTypeId: it.clothingTypeId || '',
      name: (it.name || ct?.name || '').trim(),
      category: it.category || ct?.category || '',
      quantity: Number(it.quantity),
      unitPrice: round2(it.unitPrice),          // catalog price snapshot at time of ordering
      customPrice: it.customPrice === '' || it.customPrice === null || it.customPrice === undefined ? null : round2(it.customPrice),
      measurementId: it.measurementId || '',
      fabric: (it.fabric || '').trim(),
      notes: (it.notes || '').trim(),
      status: it.status || existing?.items?.find((x) => x.id === it.id)?.status || 'pending',
    };
  });
  const charges = (data.charges || []).filter((c) => c.name && c.name.trim()).map((c) => ({ id: c.id || uuid(), name: c.name.trim(), amount: round2(c.amount) }));
  const draft = {
    customerId: data.customerId,
    customerSnapshot: customer ? { name: customer.name, phone: customer.phone, code: customer.code } : existing?.customerSnapshot || {},
    orderDate: data.orderDate || today(),
    dueDate: data.dueDate || '',
    items, charges,
    discountType: data.discountType === 'percent' ? 'percent' : 'amount',
    discountValue: round2(data.discountValue || 0),
    depositAmount: round2(data.depositAmount || 0),
    fabricInfo: (data.fabricInfo || '').trim(),
    notes: (data.notes || '').trim(),
    instructions: (data.instructions || '').trim(),
  };
  return { ...draft, ...orderTotals(draft) };
}

/**
 * Create an order. Optionally issue an invoice and record a deposit payment in the same
 * atomic transaction.
 */
export function createOrder(data, { issueInvoice = false, deposit = null } = {}) {
  return db.transaction(() => {
    const rec = build(data);
    const status = data.status || db.getSettings().app.defaultOrderStatus || 'confirmed';
    const order = db.create('orders', {
      ...rec,
      number: db.nextNumber('order', rec.orderDate),
      status,
      collectionDate: '',
      statusHistory: [{ status, at: nowISO(), notes: 'Order created' }],
      fittings: [], alterations: [],
    });
    if (issueInvoice || (deposit && Number(deposit.amount) > 0)) {
      const inv = createInvoiceFromOrder(order.id, { state: 'issued', date: rec.orderDate });
      if (deposit && Number(deposit.amount) > 0) {
        recordPayment({ invoiceId: inv.id, amount: deposit.amount, method: deposit.method, date: deposit.date || rec.orderDate, notes: 'Deposit', type: 'deposit' });
      }
    }
    return db.getById('orders', order.id);
  });
}

/** Update an order's details. Status is changed separately through setStatus(). */
export function updateOrder(id, data) {
  const cur = db.getById('orders', id);
  if (!cur) throw new Error(t('Order not found.'));
  return db.update('orders', id, { ...build(data, cur), number: cur.number });
}

export function setStatus(id, status, notes = '') {
  const o = db.getById('orders', id);
  if (!o) throw new Error(t('Order not found.'));
  if (o.status === status && !notes) return o;
  const patch = {
    status,
    statusHistory: [...(o.statusHistory || []), { status, at: nowISO(), notes: notes.trim() }],
  };
  if (status === 'collected') patch.collectionDate = today();
  else if (o.status === 'collected') patch.collectionDate = '';
  if (status === 'ready') patch.readyDate = today();
  return db.update('orders', id, patch);
}

export function setItemStatus(orderId, itemId, status) {
  const o = db.getById('orders', orderId);
  const items = o.items.map((it) => (it.id === itemId ? { ...it, status } : it));
  return db.update('orders', orderId, { items });
}

/** Cancel an order. Unpaid invoices are cancelled with it; invoices with payments are kept. */
export function cancelOrder(id, reason = '') {
  return db.transaction(() => {
    for (const inv of invoicesForOrder(id)) {
      const hasPay = db.getAll('payments').some((p) => p.invoiceId === inv.id);
      if (!hasPay && inv.state !== 'cancelled') db.update('invoices', inv.id, { state: 'cancelled' });
    }
    return setStatus(id, 'cancelled', reason || 'Order cancelled');
  });
}

export function orderDeleteBlockers(id) {
  return { payments: paymentsForOrder(id).length, invoices: invoicesForOrder(id).length };
}

/** Delete an order. Not allowed when payments exist (cancel instead); its unpaid invoices are deleted too. */
export function deleteOrder(id) {
  if (paymentsForOrder(id).length) throw new Error(t('This order has payments recorded. Cancel the order instead, or delete its payments first.'));
  return db.transaction(() => {
    for (const inv of invoicesForOrder(id)) db.remove('invoices', inv.id);
    db.remove('orders', id);
  });
}

export function duplicateOrder(id) {
  const o = db.getById('orders', id);
  if (!o) throw new Error(t('Order not found.'));
  const days = o.dueDate ? Math.max(0, daysBetween(o.orderDate, o.dueDate)) : 14;
  return createOrder({
    ...o,
    orderDate: today(),
    dueDate: addDays(today(), days),
    items: o.items.map((it) => ({ ...it, id: undefined, status: 'pending' })),
    charges: o.charges.map((c) => ({ ...c, id: undefined })),
    status: db.getSettings().app.defaultOrderStatus,
  });
}

// ---------- Fittings & alterations ----------

export function addFitting(orderId, { date, time = '', notes = '' }) {
  const o = db.getById('orders', orderId);
  return db.update('orders', orderId, { fittings: [...(o.fittings || []), { id: uuid(), date, time, notes: notes.trim(), done: false, createdAt: nowISO() }] });
}

export function addAlteration(orderId, { date = today(), instructions }) {
  const o = db.getById('orders', orderId);
  return db.update('orders', orderId, { alterations: [...(o.alterations || []), { id: uuid(), date, instructions: instructions.trim(), done: false, createdAt: nowISO() }] });
}

export function toggleSubItem(orderId, list, itemId) {
  const o = db.getById('orders', orderId);
  return db.update('orders', orderId, { [list]: (o[list] || []).map((x) => (x.id === itemId ? { ...x, done: !x.done } : x)) });
}

export function removeSubItem(orderId, list, itemId) {
  const o = db.getById('orders', orderId);
  return db.update('orders', orderId, { [list]: (o[list] || []).filter((x) => x.id !== itemId) });
}

// ---------- Due-date helpers ----------

export function isOverdue(o, ref = today()) {
  return !!o.dueDate && !CLOSED_STATUSES.includes(o.status) && o.dueDate < ref;
}

/** Human description of due date urgency. */
export function dueInfo(o, ref = today()) {
  if (!o.dueDate) return { label: t('No due date'), tone: 'muted', days: null };
  if (o.status === 'collected' || o.status === 'cancelled') return { label: statusLabel(o.status), tone: 'muted', days: null };
  const d = daysBetween(ref, o.dueDate);
  if (o.status === 'ready') return { label: t('Ready'), tone: 'success', days: d };
  if (d < 0) return { label: t('Overdue {n}d', { n: -d }), tone: 'danger', days: d };
  if (d === 0) return { label: t('Due today'), tone: 'warning', days: d };
  if (d === 1) return { label: t('Due tomorrow'), tone: 'warning', days: d };
  if (d <= 7) return { label: t('Due in {n} days', { n: d }), tone: 'info', days: d };
  return { label: t('Due in {n} days', { n: d }), tone: 'muted', days: d };
}

export function orderSummaryText(o) {
  return o.items.map((it) => `${td(it.name)}${it.quantity > 1 ? ` ×${it.quantity}` : ''}`).join(', ');
}

export function searchOrders(q) {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return db.getAll('orders');
  return db.getAll('orders').filter((o) => {
    const c = db.getById('customers', o.customerId);
    return o.number.toLowerCase().includes(s)
      || (c?.name || o.customerSnapshot?.name || '').toLowerCase().includes(s)
      || (c?.phone || '').replace(/\D/g, '').includes(s.replace(/\D/g, '') || '§')
      || o.items.some((it) => it.name.toLowerCase().includes(s));
  });
}

export { orderFinance };
