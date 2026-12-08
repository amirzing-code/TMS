import * as db from './storage.js';
import { invoiceFinance, billingInvoices, paymentsForInvoice } from './financial.js';
import { createInvoiceFromOrder } from './invoice.js';
import { today } from '../utils/date.js';
import { round2, money } from '../utils/format.js';
import { t } from '../i18n/i18n.js';

export const PAYMENT_TYPES = { deposit: 'Deposit', partial: 'Partial Payment', full: 'Full Payment', balance: 'Balance Payment' };

function checkAmount(inv, amount, excludePaymentId, allowOverpay) {
  const others = paymentsForInvoice(inv.id).filter((p) => p.id !== excludePaymentId).reduce((a, p) => a + Math.round(p.amount * 100), 0) / 100;
  const remaining = round2(inv.total - others);
  if (amount > remaining + 0.0001 && !allowOverpay && !db.getSettings().invoice.allowOverpayment) {
    throw new Error(t('Amount exceeds the outstanding balance of {amount}. Tick "Allow overpayment" if this is intended.', { amount: money(Math.max(0, remaining)) }));
  }
  return remaining;
}

/**
 * Record a payment against an invoice. A draft invoice is issued automatically.
 * Payment type is derived (deposit / partial / full) unless given.
 */
export function recordPayment({ invoiceId, amount, date = today(), method, notes = '', reference = '', type = '', allowOverpay = false }) {
  return db.transaction(() => {
    const inv = db.getById('invoices', invoiceId);
    if (!inv) throw new Error(t('Please select a valid invoice.'));
    if (inv.state === 'cancelled') throw new Error(t('Cannot record a payment against a cancelled invoice.'));
    amount = round2(amount);
    if (!(amount > 0)) throw new Error(t('Payment amount must be greater than zero.'));
    const remaining = checkAmount(inv, amount, null, allowOverpay);
    if (inv.state === 'draft') db.update('invoices', inv.id, { state: 'issued' });
    const isFirst = paymentsForInvoice(inv.id).length === 0;
    const derived = amount >= remaining - 0.0001 ? (isFirst ? 'full' : 'balance') : (isFirst ? 'deposit' : 'partial');
    return db.create('payments', {
      number: db.nextNumber('receipt', date),
      invoiceId: inv.id, orderId: inv.orderId || '', customerId: inv.customerId,
      date, amount, method: method || db.getSettings().app.defaultPaymentMethod,
      type: type || derived, reference: String(reference || '').trim(), notes: String(notes || '').trim(),
    });
  });
}

/**
 * Record a payment for an order: uses the order's open invoice, or issues an invoice first.
 */
export function recordOrderPayment(orderId, data) {
  return db.transaction(() => {
    const order = db.getById('orders', orderId);
    if (!order) throw new Error(t('Order not found.'));
    if (order.status === 'cancelled') throw new Error(t('Cannot record a payment for a cancelled order.'));
    let inv = billingInvoices(orderId).find((i) => invoiceFinance(i).balance > 0) || billingInvoices(orderId)[0];
    if (!inv) inv = db.getAll('invoices').find((i) => i.orderId === orderId && i.state === 'draft');
    if (!inv) inv = createInvoiceFromOrder(orderId, { state: 'issued', date: data.date || today() });
    return recordPayment({ ...data, invoiceId: inv.id });
  });
}

export function updatePayment(id, data) {
  const cur = db.getById('payments', id);
  if (!cur) throw new Error(t('Payment not found.'));
  const inv = db.getById('invoices', cur.invoiceId);
  const amount = round2(data.amount ?? cur.amount);
  checkAmount(inv, amount, id, data.allowOverpay);
  return db.update('payments', id, {
    amount,
    date: data.date || cur.date,
    method: data.method || cur.method,
    type: data.type || cur.type,
    reference: String(data.reference ?? cur.reference ?? '').trim(),
    notes: String(data.notes ?? cur.notes ?? '').trim(),
  });
}

/** Deleting a payment automatically updates invoice/order status (statuses are derived live). */
export function deletePayment(id) {
  return db.remove('payments', id);
}

export function searchPayments(q) {
  const s = String(q || '').trim().toLowerCase();
  const all = db.getAll('payments');
  if (!s) return all;
  return all.filter((p) => p.number.toLowerCase().includes(s)
    || (db.getById('customers', p.customerId)?.name || '').toLowerCase().includes(s)
    || (db.getById('invoices', p.invoiceId)?.number || '').toLowerCase().includes(s)
    || (db.getById('orders', p.orderId)?.number || '').toLowerCase().includes(s)
    || (p.reference || '').toLowerCase().includes(s));
}
