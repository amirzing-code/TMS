// Builds printable document models (invoice, receipt, order slip, measurement sheet).
// The same model is rendered to HTML for printing and to PDF via jsPDF.
import * as db from './storage.js';
import { invoiceFinance, previousPayments, orderFinance, itemUnitPrice, itemTotal } from './financial.js';
import { INVOICE_STATUS } from './invoice.js';
import { PAYMENT_TYPES } from './payment.js';
import { statusLabel, methodLabel } from './seed.js';
import { money, fmtDate, number } from '../utils/format.js';
import { t, td, getLang } from '../i18n/i18n.js';

/** Same English text, different Malay wording depending on context (e.g. invoice vs order due date). */
const tCtx = (en, key) => (getLang() === 'en' ? en : t(key));
/** Line description: built-in default texts (e.g. 'Additional charge') are shown translated. */
const lineDesc = (d) => String(d || '').split(' · ').map((x) => (x.startsWith('Fabric: ') ? `${t('Fabric')}: ${td(x.slice(8))}` : td(x))).join(' · ');

function business() {
  const b = db.getSettings().business;
  return { ...b, name: td(b.name), lines: [b.address, [b.phone && t('Tel: {phone}', { phone: b.phone }), b.email].filter(Boolean).join('  ·  '), [b.website, b.regNo && t('Reg. No: {regNo}', { regNo: b.regNo })].filter(Boolean).join('  ·  ')].filter(Boolean) };
}

const partyLines = (s = {}) => [s.name, s.code, s.phone, s.email, s.address].filter(Boolean);

export function invoiceDoc(invoiceId) {
  const inv = db.getById('invoices', invoiceId);
  if (!inv) throw new Error(t('Invoice not found.'));
  const order = db.getById('orders', inv.orderId);
  const fin = invoiceFinance(inv);
  const settings = db.getSettings().invoice;
  const deposit = db.getAll('payments').filter((p) => p.invoiceId === inv.id && p.type === 'deposit').reduce((a, p) => a + p.amount, 0);
  const totals = [[t('Subtotal'), money(inv.subtotal)]];
  if (inv.discount) totals.push([t('Discount'), '- ' + money(inv.discount)]);
  if (inv.taxAmount) totals.push([`${inv.taxLabel || t('Tax')} (${number(inv.taxRate, 2)}%)`, money(inv.taxAmount)]);
  totals.push([t('Total'), money(inv.total), { bold: true, big: true }]);
  if (deposit) totals.push([t('Deposit'), money(deposit)]);
  totals.push([t('Paid Amount'), money(fin.paid)]);
  totals.push([t('Outstanding Balance'), money(fin.balance), { bold: true }]);
  if (fin.credit) totals.push([t('Credit (overpaid)'), money(fin.credit)]);
  return {
    kind: 'invoice', title: t('INVOICE'), number: inv.number, filename: `${inv.number}.pdf`,
    business: business(),
    meta: [[t('Invoice No.'), inv.number], [t('Invoice Date'), fmtDate(inv.date)], [tCtx('Due Date', 'Due Date (payment)'), fmtDate(inv.dueDate)], [t('Order Ref.'), order?.number || '—'], [t('Status'), t(INVOICE_STATUS[fin.status].label)]],
    party: { heading: t('Bill To'), lines: partyLines(inv.customerSnapshot) },
    table: {
      columns: [{ label: '#', w: 8 }, { label: t('Item'), w: 'auto' }, { label: t('Qty'), align: 'right', w: 14 }, { label: t('Unit Price'), align: 'right', w: 30 }, { label: t('Total'), align: 'right', w: 32 }],
      rows: inv.items.map((it, i) => [String(i + 1), it.description ? `${td(it.name)}\n${lineDesc(it.description)}` : td(it.name), number(it.quantity), money(it.unitPrice), money(it.total)]),
    },
    totals,
    sections: [
      inv.notes && { heading: t('Notes'), text: inv.notes },
      settings.paymentInstructions && { heading: t('Payment Instructions'), text: td(settings.paymentInstructions) },
      settings.terms && { heading: t('Terms & Conditions'), text: td(settings.terms) },
    ].filter(Boolean),
    footer: td(settings.footer),
    stamp: fin.status === 'paid' ? t('PAID') : fin.status === 'cancelled' ? t('CANCELLED') : '',
  };
}

export function receiptDoc(paymentId) {
  const p = db.getById('payments', paymentId);
  if (!p) throw new Error(t('Payment not found.'));
  const inv = db.getById('invoices', p.invoiceId);
  const order = db.getById('orders', p.orderId);
  const cust = db.getById('customers', p.customerId);
  const prev = previousPayments(p);
  const balanceAfter = Math.max(0, (inv?.total || 0) - prev - p.amount);
  const settings = db.getSettings().invoice;
  return {
    kind: 'receipt', title: t('RECEIPT'), number: p.number, filename: `${p.number}.pdf`,
    business: business(),
    meta: [[t('Receipt No.'), p.number], [t('Payment Date'), fmtDate(p.date)], [t('Invoice Ref.'), inv?.number || '—'], [t('Order Ref.'), order?.number || '—']],
    party: { heading: t('Received From'), lines: partyLines(inv?.customerSnapshot?.name ? inv.customerSnapshot : cust || {}) },
    table: {
      columns: [{ label: t('Description'), w: 'auto' }, { label: t('Method'), w: 40 }, { label: t('Amount'), align: 'right', w: 36 }],
      rows: [[`${t('{type} for {invoice}', { type: t(PAYMENT_TYPES[p.type] || 'Payment'), invoice: inv?.number || t('invoice') })}${p.reference ? `\n${t('Ref: {reference}', { reference: p.reference })}` : ''}${p.notes ? `\n${td(p.notes)}` : ''}`, methodLabel(p.method), money(p.amount)]],
    },
    totals: [
      [t('Total Invoice'), money(inv?.total || 0)],
      [t('Previous Payments'), money(prev)],
      [t('Amount Received'), money(p.amount), { bold: true, big: true }],
      [t('Outstanding Balance'), money(balanceAfter), { bold: true }],
    ],
    sections: [],
    footer: td(settings.footer) || t('Thank you!'),
    stamp: balanceAfter <= 0 ? t('PAID') : '',
  };
}

export function orderSlipDoc(orderId) {
  const o = db.getById('orders', orderId);
  if (!o) throw new Error(t('Order not found.'));
  const c = db.getById('customers', o.customerId);
  const fin = orderFinance(o);
  const totals = [[t('Items'), money(o.itemsSubtotal)]];
  for (const ch of o.charges || []) totals.push([td(ch.name), money(ch.amount)]);
  if (o.discountAmount) totals.push([`${t('Discount')}${o.discountType === 'percent' ? ` (${o.discountValue}%)` : ''}`, '- ' + money(o.discountAmount)]);
  totals.push([t('Total'), money(o.total), { bold: true, big: true }]);
  totals.push([t('Paid'), money(fin.paid)]);
  totals.push([t('Balance'), money(fin.balance), { bold: true }]);
  return {
    kind: 'order', title: t('ORDER SLIP'), number: o.number, filename: `${o.number}.pdf`,
    business: business(),
    meta: [[t('Order No.'), o.number], [t('Order Date'), fmtDate(o.orderDate)], [t('Due Date'), fmtDate(o.dueDate)], [t('Status'), statusLabel(o.status)]],
    party: { heading: t('Customer'), lines: partyLines(c || o.customerSnapshot) },
    table: {
      columns: [{ label: '#', w: 8 }, { label: t('Item'), w: 'auto' }, { label: t('Measurement'), w: 36 }, { label: t('Qty'), align: 'right', w: 12 }, { label: t('Price'), align: 'right', w: 26 }, { label: t('Total'), align: 'right', w: 28 }],
      rows: o.items.map((it, i) => {
        const m = db.getById('measurements', it.measurementId);
        return [String(i + 1), [td(it.name), it.fabric && `${t('Fabric')}: ${td(it.fabric)}`, it.notes].filter(Boolean).join('\n'), m ? `${td(m.name)}\n${fmtDate(m.date)}` : '—', number(it.quantity), money(itemUnitPrice(it)), money(itemTotal(it))];
      }),
    },
    totals,
    sections: [
      o.fabricInfo && { heading: t('Fabric Information'), text: o.fabricInfo },
      o.instructions && { heading: t('Customer Instructions'), text: o.instructions },
      o.notes && { heading: t('Order Notes'), text: o.notes },
    ].filter(Boolean),
    footer: t('Please bring this slip when collecting your order.'),
  };
}

export function measurementDoc(measurementId) {
  const m = db.getById('measurements', measurementId);
  if (!m) throw new Error(t('Measurement not found.'));
  const c = db.getById('customers', m.customerId);
  const unit = m.unit === 'cm' ? 'cm' : 'in';
  return {
    kind: 'measurement', title: t('MEASUREMENT SHEET'), number: td(m.name), filename: `Measurement_${(c?.name || 'customer').replace(/\W+/g, '_')}_${m.date}.pdf`,
    business: business(),
    meta: [[t('Measurement'), td(m.name)], [t('Date'), fmtDate(m.date)], [t('Template'), td(m.templateName) || '—'], [t('Unit'), unit === 'cm' ? t('Centimeters') : t('Inches')]],
    party: { heading: t('Customer'), lines: partyLines(c || {}) },
    table: {
      columns: [{ label: t('Measurement'), w: 'auto' }, { label: t('Value ({unit})', { unit }), align: 'right', w: 40 }],
      rows: m.fields.map((f) => [td(f.label), m.values[f.key] === null || m.values[f.key] === undefined ? '—' : number(m.values[f.key], 2).replace(/\.00$/, '')]),
    },
    totals: [],
    sections: [m.notes && { heading: t('Notes'), text: m.notes }].filter(Boolean),
    footer: '',
  };
}

/** Generic report document (tabular). */
export function reportDoc({ title, subtitle = '', columns, rows, totals = [] }) {
  return {
    kind: 'report', title: title.toUpperCase(), number: subtitle, filename: `${title.replace(/\W+/g, '_')}.pdf`,
    business: business(), meta: [[t('Generated'), fmtDate(new Date().toISOString())], subtitle && [t('Period'), subtitle]].filter(Boolean),
    party: null,
    table: { columns: columns.map((c) => ({ label: c.label, align: c.align, w: 'auto' })), rows },
    totals, sections: [], footer: '', landscape: columns.length > 6,
  };
}
