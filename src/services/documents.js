// Builds printable document models (invoice, receipt, order slip, measurement sheet).
// The same model is rendered to HTML for printing and to PDF via jsPDF.
import * as db from './storage.js';
import { invoiceFinance, previousPayments, orderFinance, itemUnitPrice, itemTotal } from './financial.js';
import { INVOICE_STATUS } from './invoice.js';
import { PAYMENT_TYPES } from './payment.js';
import { statusLabel, methodLabel } from './seed.js';
import { money, fmtDate, number } from '../utils/format.js';

function business() {
  const b = db.getSettings().business;
  return { ...b, lines: [b.address, [b.phone && `Tel: ${b.phone}`, b.email].filter(Boolean).join('  ·  '), [b.website, b.regNo && `Reg. No: ${b.regNo}`].filter(Boolean).join('  ·  ')].filter(Boolean) };
}

const partyLines = (s = {}) => [s.name, s.code, s.phone, s.email, s.address].filter(Boolean);

export function invoiceDoc(invoiceId) {
  const inv = db.getById('invoices', invoiceId);
  if (!inv) throw new Error('Invoice not found.');
  const order = db.getById('orders', inv.orderId);
  const fin = invoiceFinance(inv);
  const settings = db.getSettings().invoice;
  const deposit = db.getAll('payments').filter((p) => p.invoiceId === inv.id && p.type === 'deposit').reduce((a, p) => a + p.amount, 0);
  const totals = [['Subtotal', money(inv.subtotal)]];
  if (inv.discount) totals.push(['Discount', '- ' + money(inv.discount)]);
  if (inv.taxAmount) totals.push([`${inv.taxLabel || 'Tax'} (${number(inv.taxRate, 2)}%)`, money(inv.taxAmount)]);
  totals.push(['Total', money(inv.total), { bold: true, big: true }]);
  if (deposit) totals.push(['Deposit', money(deposit)]);
  totals.push(['Paid Amount', money(fin.paid)]);
  totals.push(['Outstanding Balance', money(fin.balance), { bold: true }]);
  if (fin.credit) totals.push(['Credit (overpaid)', money(fin.credit)]);
  return {
    kind: 'invoice', title: 'INVOICE', number: inv.number, filename: `${inv.number}.pdf`,
    business: business(),
    meta: [['Invoice No.', inv.number], ['Invoice Date', fmtDate(inv.date)], ['Due Date', fmtDate(inv.dueDate)], ['Order Ref.', order?.number || '—'], ['Status', INVOICE_STATUS[fin.status].label]],
    party: { heading: 'Bill To', lines: partyLines(inv.customerSnapshot) },
    table: {
      columns: [{ label: '#', w: 8 }, { label: 'Item', w: 'auto' }, { label: 'Qty', align: 'right', w: 14 }, { label: 'Unit Price', align: 'right', w: 30 }, { label: 'Total', align: 'right', w: 32 }],
      rows: inv.items.map((it, i) => [String(i + 1), it.description ? `${it.name}\n${it.description}` : it.name, number(it.quantity), money(it.unitPrice), money(it.total)]),
    },
    totals,
    sections: [
      inv.notes && { heading: 'Notes', text: inv.notes },
      settings.paymentInstructions && { heading: 'Payment Instructions', text: settings.paymentInstructions },
      settings.terms && { heading: 'Terms & Conditions', text: settings.terms },
    ].filter(Boolean),
    footer: settings.footer,
    stamp: fin.status === 'paid' ? 'PAID' : fin.status === 'cancelled' ? 'CANCELLED' : '',
  };
}

export function receiptDoc(paymentId) {
  const p = db.getById('payments', paymentId);
  if (!p) throw new Error('Payment not found.');
  const inv = db.getById('invoices', p.invoiceId);
  const order = db.getById('orders', p.orderId);
  const cust = db.getById('customers', p.customerId);
  const prev = previousPayments(p);
  const balanceAfter = Math.max(0, (inv?.total || 0) - prev - p.amount);
  const settings = db.getSettings().invoice;
  return {
    kind: 'receipt', title: 'RECEIPT', number: p.number, filename: `${p.number}.pdf`,
    business: business(),
    meta: [['Receipt No.', p.number], ['Payment Date', fmtDate(p.date)], ['Invoice Ref.', inv?.number || '—'], ['Order Ref.', order?.number || '—']],
    party: { heading: 'Received From', lines: partyLines(inv?.customerSnapshot?.name ? inv.customerSnapshot : cust || {}) },
    table: {
      columns: [{ label: 'Description', w: 'auto' }, { label: 'Method', w: 40 }, { label: 'Amount', align: 'right', w: 36 }],
      rows: [[`${PAYMENT_TYPES[p.type] || 'Payment'} for ${inv?.number || 'invoice'}${p.reference ? `\nRef: ${p.reference}` : ''}${p.notes ? `\n${p.notes}` : ''}`, methodLabel(p.method), money(p.amount)]],
    },
    totals: [
      ['Total Invoice', money(inv?.total || 0)],
      ['Previous Payments', money(prev)],
      ['Amount Received', money(p.amount), { bold: true, big: true }],
      ['Outstanding Balance', money(balanceAfter), { bold: true }],
    ],
    sections: [],
    footer: settings.footer || 'Thank you!',
    stamp: balanceAfter <= 0 ? 'PAID' : '',
  };
}

export function orderSlipDoc(orderId) {
  const o = db.getById('orders', orderId);
  if (!o) throw new Error('Order not found.');
  const c = db.getById('customers', o.customerId);
  const fin = orderFinance(o);
  const totals = [['Items', money(o.itemsSubtotal)]];
  for (const ch of o.charges || []) totals.push([ch.name, money(ch.amount)]);
  if (o.discountAmount) totals.push([`Discount${o.discountType === 'percent' ? ` (${o.discountValue}%)` : ''}`, '- ' + money(o.discountAmount)]);
  totals.push(['Total', money(o.total), { bold: true, big: true }]);
  totals.push(['Paid', money(fin.paid)]);
  totals.push(['Balance', money(fin.balance), { bold: true }]);
  return {
    kind: 'order', title: 'ORDER SLIP', number: o.number, filename: `${o.number}.pdf`,
    business: business(),
    meta: [['Order No.', o.number], ['Order Date', fmtDate(o.orderDate)], ['Due Date', fmtDate(o.dueDate)], ['Status', statusLabel(o.status)]],
    party: { heading: 'Customer', lines: partyLines(c || o.customerSnapshot) },
    table: {
      columns: [{ label: '#', w: 8 }, { label: 'Item', w: 'auto' }, { label: 'Measurement', w: 36 }, { label: 'Qty', align: 'right', w: 12 }, { label: 'Price', align: 'right', w: 26 }, { label: 'Total', align: 'right', w: 28 }],
      rows: o.items.map((it, i) => {
        const m = db.getById('measurements', it.measurementId);
        return [String(i + 1), [it.name, it.fabric && `Fabric: ${it.fabric}`, it.notes].filter(Boolean).join('\n'), m ? `${m.name}\n${fmtDate(m.date)}` : '—', number(it.quantity), money(itemUnitPrice(it)), money(itemTotal(it))];
      }),
    },
    totals,
    sections: [
      o.fabricInfo && { heading: 'Fabric Information', text: o.fabricInfo },
      o.instructions && { heading: 'Customer Instructions', text: o.instructions },
      o.notes && { heading: 'Order Notes', text: o.notes },
    ].filter(Boolean),
    footer: 'Please bring this slip when collecting your order.',
  };
}

export function measurementDoc(measurementId) {
  const m = db.getById('measurements', measurementId);
  if (!m) throw new Error('Measurement not found.');
  const c = db.getById('customers', m.customerId);
  const unit = m.unit === 'cm' ? 'cm' : 'in';
  return {
    kind: 'measurement', title: 'MEASUREMENT SHEET', number: m.name, filename: `Measurement_${(c?.name || 'customer').replace(/\W+/g, '_')}_${m.date}.pdf`,
    business: business(),
    meta: [['Measurement', m.name], ['Date', fmtDate(m.date)], ['Template', m.templateName || '—'], ['Unit', unit === 'cm' ? 'Centimeters' : 'Inches']],
    party: { heading: 'Customer', lines: partyLines(c || {}) },
    table: {
      columns: [{ label: 'Measurement', w: 'auto' }, { label: `Value (${unit})`, align: 'right', w: 40 }],
      rows: m.fields.map((f) => [f.label, m.values[f.key] === null || m.values[f.key] === undefined ? '—' : number(m.values[f.key], 2).replace(/\.00$/, '')]),
    },
    totals: [],
    sections: [m.notes && { heading: 'Notes', text: m.notes }].filter(Boolean),
    footer: '',
  };
}

/** Generic report document (tabular). */
export function reportDoc({ title, subtitle = '', columns, rows, totals = [] }) {
  return {
    kind: 'report', title: title.toUpperCase(), number: subtitle, filename: `${title.replace(/\W+/g, '_')}.pdf`,
    business: business(), meta: [['Generated', fmtDate(new Date().toISOString())], subtitle && ['Period', subtitle]].filter(Boolean),
    party: null,
    table: { columns: columns.map((c) => ({ label: c.label, align: c.align, w: 'auto' })), rows },
    totals, sections: [], footer: '', landscape: columns.length > 6,
  };
}
