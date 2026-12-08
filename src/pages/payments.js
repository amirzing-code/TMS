import * as db from '../services/storage.js';
import { pageHeader, emptyState, paginate, moreButton, toast, handleError, openModal, confirmDialog, options, statCard, badge } from '../components/ui.js';
import { openPaymentForm } from '../components/forms.js';
import { docHTML, printDoc, exportPdf, sharePdf, canSharePdf } from '../components/print.js';
import { receiptDoc } from '../services/documents.js';
import { icon } from '../utils/icons.js';
import { esc, money, fmtDate } from '../utils/format.js';
import { debounce } from '../utils/dom.js';
import { inRange, startOfMonth, endOfMonth, today } from '../utils/date.js';
import { searchPayments, deletePayment, PAYMENT_TYPES } from '../services/payment.js';
import { PAYMENT_METHODS, methodLabel } from '../services/seed.js';
import { round2 } from '../utils/format.js';
import { exportCSV } from '../services/import-export.js';
import { t, td } from '../i18n/i18n.js';

const state = { q: '', method: '', from: '', to: '', shown: 50 };
const custName = (p) => db.getById('customers', p.customerId)?.name || t('Unknown');

export function viewPayment(id) {
  const p = db.getById('payments', id);
  if (!p) { toast(t('Payment not found'), { type: 'error' }); return; }
  openModal({
    title: t('Receipt {number}', { number: esc(p.number) }), size: 'lg',
    body: `<div class="doc-preview">${docHTML(receiptDoc(p.id))}</div>`,
    footer: `<button class="btn btn-ghost text-danger" data-act="delete">${icon('trash-2', 18)}<span>${t('Delete')}</span></button><span class="grow"></span>
      <button class="btn btn-secondary" data-act="edit">${icon('pencil', 18)}<span>${t('Edit')}</span></button>
      <button class="btn btn-secondary" data-act="pdf">${icon('file-down', 18)}<span>${t('PDF')}</span></button>
      ${canSharePdf() ? `<button class="btn btn-secondary" data-act="share">${icon('share-2', 18)}<span>${t('Share PDF')}</span></button>` : ''}
      <button class="btn btn-primary" data-act="print">${icon('printer', 18)}<span>${t('Print')}</span></button>`,
    onMount(el, close) {
      el.querySelector('[data-act=print]').onclick = () => printDoc(receiptDoc(p.id));
      el.querySelector('[data-act=pdf]').onclick = () => exportPdf(receiptDoc(p.id));
      const sh = el.querySelector('[data-act=share]');
      if (sh) sh.onclick = () => sharePdf(receiptDoc(p.id), { text: t('Receipt {number} from {shop}', { number: p.number, shop: td(db.getSettings().business.name) }) });
      el.querySelector('[data-act=edit]').onclick = () => { close(); openPaymentForm({ paymentId: p.id }); };
      el.querySelector('[data-act=delete]').onclick = async () => {
        if (await confirmDialog({ title: t('Delete payment?'), message: t('Delete {number} ({amount})? Invoice and order balances will be recalculated.', { number: p.number, amount: money(p.amount) }), confirmText: t('Delete'), tone: 'danger' })) {
          try { deletePayment(p.id); toast(t('Payment deleted')); close(); } catch (e) { handleError(e); }
        }
      };
    },
  });
}

function list() {
  return searchPayments(state.q)
    .filter((p) => (!state.method || p.method === state.method) && inRange(p.date, state.from, state.to))
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
}

function body() {
  const all = list();
  const { items, more, total } = paginate(all, state.shown);
  const sum = round2(all.reduce((a, p) => a + p.amount, 0));
  if (!total) return emptyState(db.getAll('payments').length ? { iconName: 'search', title: t('No matching payments') } : { iconName: 'wallet', title: t('No payments yet'), text: t('Record deposits, partial and full payments. A receipt is generated for each payment.'), action: `<button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>${t('Record Payment')}</span></button>` });
  return `<p class="muted sm mb-2">${total === 1 ? t('{n} payment · <strong>{amount}</strong> received', { n: total, amount: money(sum) }) : t('{n} payments · <strong>{amount}</strong> received', { n: total, amount: money(sum) })}</p>
    <div class="card d-only"><div class="table-wrap"><table class="table">
      <thead><tr><th>${t('Receipt')}</th><th>${t('Date')}</th><th>${t('Customer')}</th><th>${t('Invoice')}</th><th>${t('Order')}</th><th>${t('Method')}</th><th>${t('Type')}</th><th class="r">${t('Amount')}</th><th></th></tr></thead>
      <tbody>${items.map((p) => `<tr class="clickable" data-view="${p.id}">
        <td class="cell-title nowrap">${esc(p.number)}</td><td class="nowrap">${fmtDate(p.date)}</td><td>${esc(custName(p))}</td>
        <td class="nowrap">${esc(db.getById('invoices', p.invoiceId)?.number || '—')}</td><td class="nowrap">${esc(db.getById('orders', p.orderId)?.number || '—')}</td>
        <td>${esc(methodLabel(p.method))}</td><td>${badge(t(PAYMENT_TYPES[p.type] || 'Payment'), p.type === 'deposit' ? 'info' : p.type === 'partial' ? 'warning' : 'success')}</td>
        <td class="r strong nowrap text-success">${money(p.amount)}</td>
        <td class="cell-actions"><button class="icon-btn sm" data-print="${p.id}" title="${t('Print receipt')}" aria-label="${t('Print receipt {number}', { number: esc(p.number) })}">${icon('printer', 18)}</button></td></tr>`).join('')}</tbody></table></div></div>
    <div class="m-only m-list">${items.map((p) => `<div class="m-card" data-view="${p.id}" role="button" tabindex="0">
        <div class="m-card-top"><div style="min-width:0"><div class="m-card-title">${esc(custName(p))}</div><div class="m-card-sub">${esc(p.number)} · ${fmtDate(p.date)}</div></div><span class="m-card-amount text-success">${money(p.amount)}</span></div>
        <div class="m-card-meta"><span>${esc(methodLabel(p.method))}</span><span>${esc(db.getById('invoices', p.invoiceId)?.number || '')}</span>${badge(t(PAYMENT_TYPES[p.type] || 'Payment'), 'neutral')}</div></div>`).join('')}</div>
    ${moreButton(more)}`;
}

export async function render(el, { query, setQuery }) {
  const now = today();
  const month = db.getAll('payments').filter((p) => inRange(p.date, startOfMonth(now), endOfMonth(now)));
  el.innerHTML = `
    ${pageHeader({ title: t('Payments'), subtitle: t('Deposits, partial and full payments with receipts'), actions: `<button class="btn btn-secondary" data-action="export">${icon('file-spreadsheet', 18)}<span>${t('Export CSV')}</span></button><button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>${t('Record Payment')}</span></button>` })}
    <div class="grid-cards mb-4" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))">
      ${statCard({ label: t('Received this month'), value: money(month.reduce((a, p) => a + p.amount, 0)), iconName: 'wallet', tone: 'success' })}
      ${statCard({ label: t('Payments this month'), value: String(month.length), iconName: 'receipt', tone: 'primary' })}
    </div>
    <div class="toolbar">
      <div class="search-box">${icon('search', 18)}<input type="search" id="p-q" placeholder="${t('Search receipt, customer, invoice, order or reference')}" value="${esc(state.q)}" aria-label="${t('Search payments')}"></div>
      <select id="p-method" aria-label="${t('Payment method')}">${options([{ value: '', label: t('All methods') }, ...PAYMENT_METHODS.map((m) => ({ value: m.key, label: t(m.label) }))], state.method)}</select>
      <input type="date" id="p-from" value="${state.from}" aria-label="${t('From date')}" style="width:auto">
      <input type="date" id="p-to" value="${state.to}" aria-label="${t('To date')}" style="width:auto">
    </div>
    <div id="p-body">${body()}</div>`;
  const b = el.querySelector('#p-body');
  const rr = () => { b.innerHTML = body(); };
  el.querySelector('#p-q').addEventListener('input', debounce((e) => { state.q = e.target.value; state.shown = 50; rr(); }, 150));
  el.querySelector('#p-method').addEventListener('change', (e) => { state.method = e.target.value; rr(); });
  el.querySelector('#p-from').addEventListener('change', (e) => { state.from = e.target.value; rr(); });
  el.querySelector('#p-to').addEventListener('change', (e) => { state.to = e.target.value; rr(); });
  el.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action]');
    if (a?.dataset.action === 'new') return openPaymentForm({});
    if (a?.dataset.action === 'export') { const n = exportCSV('payments', list()); toast(t('Exported {n} payments', { n })); return; }
    if (a?.dataset.action === 'more') { state.shown += 50; rr(); return; }
    const pr = e.target.closest('[data-print]');
    if (pr) { e.stopPropagation(); printDoc(receiptDoc(pr.dataset.print)); return; }
    const v = e.target.closest('[data-view]');
    if (v) viewPayment(v.dataset.view);
  });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-view]')) viewPayment(e.target.dataset.view); });
  if (query.view) { const id = query.view; setQuery({ view: '' }); setTimeout(() => viewPayment(id), 0); }
}
