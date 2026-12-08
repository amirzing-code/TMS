// Consistent status badges across the app.
import { badge } from './ui.js';
import { statusLabel, statusTone } from '../services/seed.js';
import { INVOICE_STATUS } from '../services/invoice.js';
import { dueInfo } from '../services/order.js';
import { orderFinance, invoiceFinance } from '../services/financial.js';
import { t } from '../i18n/i18n.js';

export const orderStatusBadge = (status) => badge(statusLabel(status), statusTone(status), 'dot');

export const PAY_STATUS = {
  unpaid: { label: 'Unpaid', tone: 'danger' },
  partial: { label: 'Partially Paid', tone: 'warning' },
  paid: { label: 'Paid', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
};

export function payBadge(order) {
  const s = PAY_STATUS[orderFinance(order).paymentStatus];
  return badge(t(s.label), s.tone);
}

export function invoiceBadge(inv) {
  const s = INVOICE_STATUS[invoiceFinance(inv).status];
  return badge(t(s.label), s.tone);
}

export function dueBadge(order) {
  const d = dueInfo(order);
  if (d.tone === 'muted' && d.days === null) return '';
  return badge(d.label, d.tone);
}
