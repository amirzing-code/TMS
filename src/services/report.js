// Report definitions. Each report returns { columns, rows, summary, chart } from real records.
import * as db from './storage.js';
import { orderFinance, invoiceFinance, itemTotal, summary as finSummary, customerFinance } from './financial.js';
import { statusLabel, methodLabel, categoryLabel, ORDER_STATUSES, PAYMENT_METHODS, EXPENSE_CATEGORIES } from './seed.js';
import { INVOICE_STATUS } from './invoice.js';
import { PAYMENT_TYPES } from './payment.js';
import { dueInfo, isOverdue, orderSummaryText } from './order.js';
import { inRange, monthKey, yearOf, today } from '../utils/date.js';
import { money, fmtDate, fmtMonth, round2 } from '../utils/format.js';
import { t, td, getLang } from '../i18n/i18n.js';

/** Same English text, different Malay wording depending on context (e.g. invoice vs order due date). */
const tCtx = (en, key) => (getLang() === 'en' ? en : t(key));

export const REPORTS = [
  { key: 'daily', label: 'Daily Sales' },
  { key: 'monthly', label: 'Monthly Sales' },
  { key: 'yearly', label: 'Yearly Sales' },
  { key: 'customers', label: 'Customer Report' },
  { key: 'orders', label: 'Order Report' },
  { key: 'production', label: 'Production Report' },
  { key: 'payments', label: 'Payment Report' },
  { key: 'outstanding', label: 'Outstanding Invoice Report' },
  { key: 'expenses', label: 'Expense Report' },
  { key: 'clothing', label: 'Clothing Type Sales Report' },
];

const M = (label, value) => ({ label: t(label), value, align: 'right', money: true });
const custName = (id) => db.getById('customers', id)?.name || t('Unknown');

/** Orders matching the common filters. */
function filteredOrders(f, { dateField = 'orderDate' } = {}) {
  return db.getAll('orders').filter((o) => {
    if (!inRange(o[dateField], f.from, f.to)) return false;
    if (f.customerId && o.customerId !== f.customerId) return false;
    if (f.clothingTypeId && !o.items.some((it) => it.clothingTypeId === f.clothingTypeId)) return false;
    if (f.orderStatus && o.status !== f.orderStatus) return false;
    if (f.paymentStatus && orderFinance(o).paymentStatus !== f.paymentStatus) return false;
    return true;
  });
}

function periodReport(f, keyFn, labelFn, label) {
  const buckets = new Map();
  const get = (k) => { if (!buckets.has(k)) buckets.set(k, { period: k, orders: 0, sales: 0, received: 0, expenses: 0 }); return buckets.get(k); };
  for (const o of filteredOrders(f)) if (o.status !== 'cancelled') { const b = get(keyFn(o.orderDate)); b.orders++; b.sales = round2(b.sales + o.total); }
  for (const p of db.getAll('payments')) {
    if (!inRange(p.date, f.from, f.to)) continue;
    if (f.customerId && p.customerId !== f.customerId) continue;
    const b = get(keyFn(p.date)); b.received = round2(b.received + p.amount);
  }
  if (!f.customerId) for (const e of db.getAll('expenses')) if (inRange(e.date, f.from, f.to)) { const b = get(keyFn(e.date)); b.expenses = round2(b.expenses + e.amount); }
  const rows = [...buckets.values()].sort((a, b) => a.period.localeCompare(b.period)).map((b) => ({ ...b, net: round2(b.received - b.expenses), label: labelFn(b.period) }));
  const tot = (k) => round2(rows.reduce((a, r) => a + r[k], 0));
  return {
    columns: [{ label: t(label), value: (r) => r.label }, { label: t('Orders'), value: (r) => r.orders, align: 'right' }, M('Sales Revenue', (r) => r.sales), M('Payments Received', (r) => r.received), M('Expenses', (r) => r.expenses), M('Net Cash Flow', (r) => r.net)],
    rows,
    summary: [{ label: t('Sales Revenue'), value: money(tot('sales')) }, { label: t('Payments Received'), value: money(tot('received')) }, { label: t('Expenses'), value: money(tot('expenses')) }, { label: t('Net Cash Flow'), value: money(tot('net')) }],
    totalsRow: { label: t('Total'), orders: rows.reduce((a, r) => a + r.orders, 0), sales: tot('sales'), received: tot('received'), expenses: tot('expenses'), net: tot('net') },
    chart: { type: 'bar', labels: rows.map((r) => r.label), datasets: [{ label: t('Sales Revenue'), data: rows.map((r) => r.sales) }, { label: t('Payments Received'), data: rows.map((r) => r.received) }, { label: t('Expenses'), data: rows.map((r) => r.expenses) }] },
  };
}

const builders = {
  daily: (f) => periodReport(f, (d) => d, fmtDate, 'Date'),
  monthly: (f) => periodReport(f, monthKey, fmtMonth, 'Month'),
  yearly: (f) => periodReport(f, yearOf, (y) => y, 'Year'),

  customers(f) {
    const orders = filteredOrders(f);
    const by = new Map();
    for (const o of orders) {
      if (!by.has(o.customerId)) by.set(o.customerId, { id: o.customerId, orders: 0, value: 0, paid: 0, balance: 0, last: '' });
      const r = by.get(o.customerId);
      const fin = orderFinance(o);
      r.orders++;
      if (o.status !== 'cancelled') r.value = round2(r.value + o.total);
      r.paid = round2(r.paid + fin.paid);
      r.balance = round2(r.balance + fin.balance);
      if (o.orderDate > r.last) r.last = o.orderDate;
    }
    const rows = [...by.values()].map((r) => ({ ...r, name: custName(r.id), code: db.getById('customers', r.id)?.code || '' })).sort((a, b) => b.value - a.value);
    const tot = (k) => round2(rows.reduce((a, r) => a + r[k], 0));
    return {
      columns: [{ label: t('Customer ID'), value: (r) => r.code }, { label: t('Customer'), value: (r) => r.name }, { label: t('Orders'), value: (r) => r.orders, align: 'right' }, M('Order Value', (r) => r.value), M('Paid', (r) => r.paid), M('Outstanding', (r) => r.balance), { label: t('Last Order'), value: (r) => fmtDate(r.last) }],
      rows,
      summary: [{ label: t('Customers'), value: String(rows.length) }, { label: t('Order Value'), value: money(tot('value')) }, { label: t('Paid'), value: money(tot('paid')) }, { label: t('Outstanding'), value: money(tot('balance')) }],
      chart: { type: 'bar', indexAxis: 'y', labels: rows.slice(0, 10).map((r) => r.name), datasets: [{ label: t('Order Value'), data: rows.slice(0, 10).map((r) => r.value) }] },
    };
  },

  orders(f) {
    const rows = filteredOrders(f).sort((a, b) => b.orderDate.localeCompare(a.orderDate));
    const live = rows.filter((o) => o.status !== 'cancelled');
    const byStatus = ORDER_STATUSES.map((s) => rows.filter((o) => o.status === s.key).length);
    return {
      columns: [{ label: t('Order No.'), value: (o) => o.number }, { label: t('Order Date'), value: (o) => fmtDate(o.orderDate) }, { label: t('Due Date'), value: (o) => fmtDate(o.dueDate) }, { label: t('Customer'), value: (o) => custName(o.customerId) }, { label: t('Items'), value: orderSummaryText }, { label: t('Status'), value: (o) => statusLabel(o.status) }, M('Total', (o) => o.total), M('Paid', (o) => orderFinance(o).paid), M('Balance', (o) => orderFinance(o).balance)],
      rows,
      summary: [{ label: t('Orders'), value: String(rows.length) }, { label: t('Order Value'), value: money(live.reduce((a, o) => a + o.total, 0)) }, { label: t('Cancelled'), value: String(rows.length - live.length) }, { label: t('Overdue'), value: String(rows.filter((o) => isOverdue(o)).length) }],
      chart: { type: 'doughnut', labels: ORDER_STATUSES.map((s) => statusLabel(s.key)), datasets: [{ label: t('Orders'), data: byStatus }] },
    };
  },

  production(f) {
    const rows = filteredOrders(f).filter((o) => !['collected', 'cancelled'].includes(o.status) || f.orderStatus).sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
    const statuses = ORDER_STATUSES.filter((s) => !['collected', 'cancelled'].includes(s.key));
    return {
      columns: [{ label: t('Order No.'), value: (o) => o.number }, { label: t('Customer'), value: (o) => custName(o.customerId) }, { label: t('Items'), value: orderSummaryText }, { label: t('Status'), value: (o) => statusLabel(o.status) }, { label: t('Due Date'), value: (o) => fmtDate(o.dueDate) }, { label: tCtx('Due', 'Due (urgency)'), value: (o) => dueInfo(o).label }],
      rows,
      summary: [{ label: t('Open Orders'), value: String(rows.length) }, { label: t('Overdue'), value: String(rows.filter((o) => isOverdue(o)).length) }, { label: t('Ready for Collection'), value: String(rows.filter((o) => o.status === 'ready').length) }, { label: t('Due in 7 days'), value: String(rows.filter((o) => { const d = dueInfo(o).days; return d !== null && d >= 0 && d <= 7 && o.status !== 'ready'; }).length) }],
      chart: { type: 'bar', labels: statuses.map((s) => statusLabel(s.key)), datasets: [{ label: t('Orders'), data: statuses.map((s) => rows.filter((o) => o.status === s.key).length) }] },
    };
  },

  payments(f) {
    const rows = db.getAll('payments').filter((p) => inRange(p.date, f.from, f.to) && (!f.customerId || p.customerId === f.customerId)).sort((a, b) => b.date.localeCompare(a.date));
    const total = round2(rows.reduce((a, p) => a + p.amount, 0));
    const byMethod = PAYMENT_METHODS.map((m) => round2(rows.filter((p) => p.method === m.key).reduce((a, p) => a + p.amount, 0)));
    return {
      columns: [{ label: t('Receipt No.'), value: (p) => p.number }, { label: t('Date'), value: (p) => fmtDate(p.date) }, { label: t('Customer'), value: (p) => custName(p.customerId) }, { label: t('Invoice'), value: (p) => db.getById('invoices', p.invoiceId)?.number || '' }, { label: t('Method'), value: (p) => methodLabel(p.method) }, { label: t('Type'), value: (p) => (PAYMENT_TYPES[p.type] ? t(PAYMENT_TYPES[p.type]) : '') }, M('Amount', (p) => p.amount)],
      rows,
      summary: [{ label: t('Payments'), value: String(rows.length) }, { label: t('Total Received'), value: money(total) }, ...PAYMENT_METHODS.map((m, i) => ({ label: methodLabel(m.key), value: money(byMethod[i]) })).filter((x, i) => byMethod[i] > 0).slice(0, 2)],
      chart: { type: 'doughnut', labels: PAYMENT_METHODS.map((m) => methodLabel(m.key)), datasets: [{ label: t('Received'), data: byMethod }] },
    };
  },

  outstanding(f) {
    const rows = [];
    for (const inv of db.getAll('invoices')) {
      if (inv.state !== 'issued') continue;
      const fin = invoiceFinance(inv);
      if (fin.balance <= 0) continue;
      if (!inRange(inv.date, f.from, f.to)) continue;
      if (f.customerId && inv.customerId !== f.customerId) continue;
      rows.push({ ref: inv.number, kind: t('Invoice'), date: inv.date, due: inv.dueDate, customer: inv.customerSnapshot?.name || custName(inv.customerId), total: inv.total, paid: fin.paid, balance: fin.balance, status: t(INVOICE_STATUS[fin.status].label) });
    }
    for (const o of db.getAll('orders')) {
      if (o.status === 'cancelled') continue;
      const fin = orderFinance(o);
      if (fin.invoiced || fin.balance <= 0) continue;
      if (!inRange(o.orderDate, f.from, f.to)) continue;
      if (f.customerId && o.customerId !== f.customerId) continue;
      rows.push({ ref: o.number, kind: t('Order (not invoiced)'), date: o.orderDate, due: o.dueDate, customer: custName(o.customerId), total: fin.billed, paid: fin.paid, balance: fin.balance, status: t('Not invoiced') });
    }
    rows.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
    const ref = today();
    const overdue = rows.filter((r) => r.due && r.due < ref);
    const total = round2(rows.reduce((a, r) => a + r.balance, 0));
    return {
      columns: [{ label: t('Reference'), value: (r) => r.ref }, { label: t('Type'), value: (r) => r.kind }, { label: t('Date'), value: (r) => fmtDate(r.date) }, { label: tCtx('Due Date', 'Due Date (payment)'), value: (r) => fmtDate(r.due) }, { label: t('Customer'), value: (r) => r.customer }, M('Total', (r) => r.total), M('Paid', (r) => r.paid), M('Outstanding', (r) => r.balance), { label: t('Status'), value: (r) => r.status }],
      rows,
      summary: [{ label: t('Open Items'), value: String(rows.length) }, { label: t('Total Outstanding'), value: money(total) }, { label: t('Overdue Items'), value: String(overdue.length) }, { label: t('Overdue Amount'), value: money(overdue.reduce((a, r) => a + r.balance, 0)) }],
      chart: { type: 'bar', indexAxis: 'y', labels: rows.slice(0, 10).map((r) => `${r.ref} · ${r.customer}`), datasets: [{ label: t('Outstanding'), data: rows.slice(0, 10).map((r) => r.balance) }] },
    };
  },

  expenses(f) {
    const rows = db.getAll('expenses').filter((e) => inRange(e.date, f.from, f.to)).sort((a, b) => b.date.localeCompare(a.date));
    const total = round2(rows.reduce((a, e) => a + e.amount, 0));
    const byCat = EXPENSE_CATEGORIES.map((c) => round2(rows.filter((e) => e.category === c).reduce((a, e) => a + e.amount, 0)));
    const s = finSummary(f.from, f.to);
    return {
      columns: [{ label: t('Date'), value: (e) => fmtDate(e.date) }, { label: t('Category'), value: (e) => categoryLabel(e.category) }, { label: t('Description'), value: (e) => e.description }, { label: t('Method'), value: (e) => methodLabel(e.method) }, M('Amount', (e) => e.amount)],
      rows,
      summary: [{ label: t('Expenses'), value: money(total) }, { label: t('Payments Received'), value: money(s.paymentsReceived) }, { label: t('Net Cash Flow'), value: money(s.netCashFlow) }, { label: t('Entries'), value: String(rows.length) }],
      chart: { type: 'doughnut', labels: EXPENSE_CATEGORIES.map(categoryLabel), datasets: [{ label: t('Expenses'), data: byCat }] },
    };
  },

  clothing(f) {
    const by = new Map();
    for (const o of filteredOrders(f)) {
      if (o.status === 'cancelled') continue;
      for (const it of o.items) {
        if (f.clothingTypeId && it.clothingTypeId !== f.clothingTypeId) continue;
        const k = it.clothingTypeId || it.name;
        if (!by.has(k)) by.set(k, { name: td(db.getById('clothingTypes', it.clothingTypeId)?.name || it.name), category: td(it.category || ''), qty: 0, revenue: 0, orders: new Set() });
        const r = by.get(k);
        r.qty += Number(it.quantity);
        r.revenue = round2(r.revenue + itemTotal(it));
        r.orders.add(o.id);
      }
    }
    const rows = [...by.values()].map((r) => ({ ...r, orders: r.orders.size, avg: r.qty ? round2(r.revenue / r.qty) : 0 })).sort((a, b) => b.revenue - a.revenue);
    return {
      columns: [{ label: t('Clothing Type'), value: (r) => r.name }, { label: t('Category'), value: (r) => r.category }, { label: t('Orders'), value: (r) => r.orders, align: 'right' }, { label: t('Quantity'), value: (r) => r.qty, align: 'right' }, M('Avg. Price', (r) => r.avg), M('Item Revenue', (r) => r.revenue)],
      rows,
      summary: [{ label: t('Clothing Types'), value: String(rows.length) }, { label: t('Pieces Sold'), value: String(rows.reduce((a, r) => a + r.qty, 0)) }, { label: t('Item Revenue'), value: money(rows.reduce((a, r) => a + r.revenue, 0)) }, { label: t('Top Item'), value: rows[0]?.name || '—' }],
      chart: { type: 'bar', labels: rows.slice(0, 10).map((r) => r.name), datasets: [{ label: t('Item Revenue'), data: rows.slice(0, 10).map((r) => r.revenue) }] },
    };
  },
};

export function runReport(key, filters) {
  const res = builders[key](filters);
  const def = REPORTS.find((r) => r.key === key);
  return { title: def ? t(def.label) : key, ...res };
}

/** Which filters apply to each report. */
export const REPORT_FILTERS = {
  daily: ['date', 'customer'], monthly: ['date', 'customer'], yearly: ['date', 'customer'],
  customers: ['date', 'customer', 'clothing', 'status', 'payment'],
  orders: ['date', 'customer', 'clothing', 'status', 'payment'],
  production: ['date', 'customer', 'clothing', 'status'],
  payments: ['date', 'customer'],
  outstanding: ['date', 'customer'],
  expenses: ['date'],
  clothing: ['date', 'customer', 'clothing', 'status', 'payment'],
};

export { customerFinance };
