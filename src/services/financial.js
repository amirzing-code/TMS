// Centralised financial calculations. UI components must use these functions rather than
// summing amounts themselves, so every screen agrees.
//
// Definitions (also shown in Reports):
//  - Sales Revenue:        value of non-cancelled orders, by order date (work sold/booked).
//  - Payments Received:    cash actually received (payment records), by payment date.
//  - Outstanding:          amount still owed on non-cancelled orders = billed − paid.
//                          "Billed" is the total of the order's issued invoices, or the order
//                          total when no invoice has been issued yet.
//  - Expenses:             business expenses, by expense date.
//  - Net Cash Flow:        Payments Received − Expenses.

import { getAll, getById, getVersion } from './storage.js';
import { round2 } from '../utils/format.js';
import { inRange, monthKey } from '../utils/date.js';
import { t } from '../i18n/i18n.js';

const cents = (n) => Math.round((Number(n) || 0) * 100);
const fromCents = (c) => c / 100;
const sum = (arr, f) => fromCents(arr.reduce((a, x) => a + cents(f(x)), 0));

// Cache helpers that invalidate whenever the database changes.
let cacheVersion = -1;
let cache = {};
function memo(key, fn) {
  if (cacheVersion !== getVersion()) { cacheVersion = getVersion(); cache = {}; }
  if (!(key in cache)) cache[key] = fn();
  return cache[key];
}

// ---------------- Orders ----------------

export function itemUnitPrice(item) {
  const c = item.customPrice;
  return c !== null && c !== undefined && c !== '' ? Number(c) : Number(item.unitPrice) || 0;
}

export function itemTotal(item) {
  return round2(itemUnitPrice(item) * (Number(item.quantity) || 0));
}

/** Calculate order totals from its items, charges and discount. */
export function orderTotals(order) {
  const itemsSubtotal = sum(order.items || [], itemTotal);
  const chargesTotal = sum(order.charges || [], (c) => c.amount);
  const subtotal = round2(itemsSubtotal + chargesTotal);
  const dv = Number(order.discountValue) || 0;
  const discountAmount = order.discountType === 'percent' ? round2(subtotal * Math.min(dv, 100) / 100) : round2(dv);
  const total = round2(subtotal - discountAmount);
  return { itemsSubtotal, chargesTotal, subtotal, discountAmount, total };
}

// ---------------- Invoices & payments ----------------

export function invoiceTotals(inv) {
  const subtotal = sum(inv.items || [], (it) => round2((Number(it.quantity) || 0) * (Number(it.unitPrice) || 0)));
  const discount = round2(inv.discount || 0);
  const taxable = round2(subtotal - discount);
  const taxAmount = inv.taxRate ? round2(taxable * Number(inv.taxRate) / 100) : 0;
  return { subtotal, discount, taxAmount, total: round2(taxable + taxAmount) };
}

function paymentsByInvoice() {
  return memo('pbi', () => {
    const m = new Map();
    for (const p of getAll('payments')) {
      if (!m.has(p.invoiceId)) m.set(p.invoiceId, []);
      m.get(p.invoiceId).push(p);
    }
    for (const list of m.values()) list.sort((a, b) => (a.date + a.createdAt).localeCompare(b.date + b.createdAt));
    return m;
  });
}

function invoicesByOrder() {
  return memo('ibo', () => {
    const m = new Map();
    for (const inv of getAll('invoices')) {
      if (!inv.orderId) continue;
      if (!m.has(inv.orderId)) m.set(inv.orderId, []);
      m.get(inv.orderId).push(inv);
    }
    return m;
  });
}

export const paymentsForInvoice = (invoiceId) => paymentsByInvoice().get(invoiceId) || [];
export const invoicesForOrder = (orderId) => invoicesByOrder().get(orderId) || [];
export const paymentsForOrder = (orderId) => invoicesForOrder(orderId).flatMap((i) => paymentsForInvoice(i.id));

export function invoicePaid(invoiceId) {
  return sum(paymentsForInvoice(invoiceId), (p) => p.amount);
}

/** Effective invoice status: draft | issued | partial | paid | cancelled. */
export function invoiceStatus(inv) {
  if (inv.state === 'cancelled') return 'cancelled';
  if (inv.state === 'draft') return 'draft';
  const paid = invoicePaid(inv.id);
  if (paid >= inv.total && inv.total >= 0) return 'paid';
  if (paid > 0) return 'partial';
  return 'issued';
}

export function invoiceFinance(inv) {
  const paid = invoicePaid(inv.id);
  const balance = inv.state === 'cancelled' ? 0 : round2(inv.total - paid);
  return { total: inv.total, paid, balance: Math.max(0, balance), credit: balance < 0 ? -balance : 0, status: invoiceStatus(inv) };
}

/** Payments recorded before `payment` on the same invoice (for receipts). */
export function previousPayments(payment) {
  const list = paymentsForInvoice(payment.invoiceId);
  const idx = list.findIndex((p) => p.id === payment.id);
  return sum(idx < 0 ? list : list.slice(0, idx), (p) => p.amount);
}

// ---------------- Order finance ----------------

/** Billing invoices: issued (or partially/fully paid) invoices, i.e. not draft and not cancelled. */
export const billingInvoices = (orderId) => invoicesForOrder(orderId).filter((i) => i.state === 'issued');

export function orderFinance(order) {
  if (!order) return { total: 0, billed: 0, paid: 0, balance: 0, paymentStatus: 'unpaid', invoiced: false };
  const invs = billingInvoices(order.id);
  const invoiced = invs.length > 0;
  const billed = invoiced ? sum(invs, (i) => i.total) : round2(order.total);
  const paid = sum(paymentsForOrder(order.id), (p) => p.amount);
  if (order.status === 'cancelled') {
    return { total: order.total, billed: 0, paid, balance: 0, paymentStatus: 'cancelled', invoiced };
  }
  const balance = Math.max(0, round2(billed - paid));
  let paymentStatus = 'unpaid';
  if (paid > 0 && balance <= 0) paymentStatus = 'paid';
  else if (paid > 0) paymentStatus = 'partial';
  else if (billed === 0) paymentStatus = 'paid';
  return { total: order.total, billed, paid, balance, paymentStatus, invoiced };
}

export function customerFinance(customerId) {
  return memo('cf:' + customerId, () => {
    const orders = getAll('orders').filter((o) => o.customerId === customerId);
    const payments = getAll('payments').filter((p) => p.customerId === customerId);
    const outstanding = sum(orders, (o) => orderFinance(o).balance);
    const totalPaid = sum(payments, (p) => p.amount);
    const orderValue = sum(orders.filter((o) => o.status !== 'cancelled'), (o) => o.total);
    return { outstanding, totalPaid, orderValue, orderCount: orders.length };
  });
}

// ---------------- Business summaries ----------------

export function totalOutstanding() {
  return memo('outstanding', () => sum(getAll('orders'), (o) => orderFinance(o).balance));
}

/** Financial summary for a date range (inclusive, YYYY-MM-DD; blank = open). */
export function summary(from, to) {
  return memo(`sum:${from}:${to}`, () => {
    const orders = getAll('orders').filter((o) => o.status !== 'cancelled' && inRange(o.orderDate, from, to));
    const payments = getAll('payments').filter((p) => inRange(p.date, from, to));
    const expenses = getAll('expenses').filter((e) => inRange(e.date, from, to));
    const salesRevenue = sum(orders, (o) => o.total);
    const paymentsReceived = sum(payments, (p) => p.amount);
    const expenseTotal = sum(expenses, (e) => e.amount);
    return {
      salesRevenue, paymentsReceived, expenses: expenseTotal,
      netCashFlow: round2(paymentsReceived - expenseTotal),
      orderCount: orders.length, paymentCount: payments.length, expenseCount: expenses.length,
    };
  });
}

/** Per-month series for charts. */
export function monthlySeries(months) {
  const idx = new Map(months.map((m, i) => [m, i]));
  const z = () => months.map(() => 0);
  const revenue = z(), received = z(), expenses = z();
  const add = (arr, date, amt) => { const i = idx.get(monthKey(date)); if (i !== undefined) arr[i] = round2(arr[i] + Number(amt || 0)); };
  for (const o of getAll('orders')) if (o.status !== 'cancelled') add(revenue, o.orderDate, o.total);
  for (const p of getAll('payments')) add(received, p.date, p.amount);
  for (const e of getAll('expenses')) add(expenses, e.date, e.amount);
  const net = months.map((_, i) => round2(received[i] - expenses[i]));
  return { revenue, received, expenses, net };
}

export function getCustomerName(id) {
  return getById('customers', id)?.name || t('Unknown customer');
}
