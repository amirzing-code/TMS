import * as db from '../services/storage.js';
import { pageHeader, emptyState, paginate, moreButton, toast, handleError, openModal, confirmDialog, options, statCard, badge } from '../components/ui.js';
import { openPaymentForm } from '../components/forms.js';
import { docHTML, printDoc, exportPdf } from '../components/print.js';
import { receiptDoc } from '../services/documents.js';
import { icon } from '../utils/icons.js';
import { esc, money, fmtDate } from '../utils/format.js';
import { debounce } from '../utils/dom.js';
import { inRange, startOfMonth, endOfMonth, today } from '../utils/date.js';
import { searchPayments, deletePayment, PAYMENT_TYPES } from '../services/payment.js';
import { PAYMENT_METHODS, methodLabel } from '../services/seed.js';
import { round2 } from '../utils/format.js';
import { exportCSV } from '../services/import-export.js';

const state = { q: '', method: '', from: '', to: '', shown: 50 };
const custName = (p) => db.getById('customers', p.customerId)?.name || 'Unknown';

export function viewPayment(id) {
  const p = db.getById('payments', id);
  if (!p) { toast('Payment not found', { type: 'error' }); return; }
  openModal({
    title: `Receipt ${esc(p.number)}`, size: 'lg',
    body: `<div class="doc-preview">${docHTML(receiptDoc(p.id))}</div>`,
    footer: `<button class="btn btn-ghost text-danger" data-act="delete">${icon('trash-2', 18)}<span>Delete</span></button><span class="grow"></span>
      <button class="btn btn-secondary" data-act="edit">${icon('pencil', 18)}<span>Edit</span></button>
      <button class="btn btn-secondary" data-act="pdf">${icon('file-down', 18)}<span>PDF</span></button>
      <button class="btn btn-primary" data-act="print">${icon('printer', 18)}<span>Print</span></button>`,
    onMount(el, close) {
      el.querySelector('[data-act=print]').onclick = () => printDoc(receiptDoc(p.id));
      el.querySelector('[data-act=pdf]').onclick = () => exportPdf(receiptDoc(p.id));
      el.querySelector('[data-act=edit]').onclick = () => { close(); openPaymentForm({ paymentId: p.id }); };
      el.querySelector('[data-act=delete]').onclick = async () => {
        if (await confirmDialog({ title: 'Delete payment?', message: `Delete ${p.number} (${money(p.amount)})? Invoice and order balances will be recalculated.`, confirmText: 'Delete', tone: 'danger' })) {
          try { deletePayment(p.id); toast('Payment deleted'); close(); } catch (e) { handleError(e); }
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
  if (!total) return emptyState(db.getAll('payments').length ? { iconName: 'search', title: 'No matching payments' } : { iconName: 'wallet', title: 'No payments yet', text: 'Record deposits, partial and full payments. A receipt is generated for each payment.', action: `<button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>Record Payment</span></button>` });
  return `<p class="muted sm mb-2">${total} payment${total === 1 ? '' : 's'} · <strong>${money(sum)}</strong> received</p>
    <div class="card d-only"><div class="table-wrap"><table class="table">
      <thead><tr><th>Receipt</th><th>Date</th><th>Customer</th><th>Invoice</th><th>Order</th><th>Method</th><th>Type</th><th class="r">Amount</th><th></th></tr></thead>
      <tbody>${items.map((p) => `<tr class="clickable" data-view="${p.id}">
        <td class="cell-title nowrap">${esc(p.number)}</td><td class="nowrap">${fmtDate(p.date)}</td><td>${esc(custName(p))}</td>
        <td class="nowrap">${esc(db.getById('invoices', p.invoiceId)?.number || '—')}</td><td class="nowrap">${esc(db.getById('orders', p.orderId)?.number || '—')}</td>
        <td>${esc(methodLabel(p.method))}</td><td>${badge(PAYMENT_TYPES[p.type] || 'Payment', p.type === 'deposit' ? 'info' : p.type === 'partial' ? 'warning' : 'success')}</td>
        <td class="r strong nowrap text-success">${money(p.amount)}</td>
        <td class="cell-actions"><button class="icon-btn sm" data-print="${p.id}" title="Print receipt" aria-label="Print receipt ${esc(p.number)}">${icon('printer', 18)}</button></td></tr>`).join('')}</tbody></table></div></div>
    <div class="m-only m-list">${items.map((p) => `<div class="m-card" data-view="${p.id}" role="button" tabindex="0">
        <div class="m-card-top"><div style="min-width:0"><div class="m-card-title">${esc(custName(p))}</div><div class="m-card-sub">${esc(p.number)} · ${fmtDate(p.date)}</div></div><span class="m-card-amount text-success">${money(p.amount)}</span></div>
        <div class="m-card-meta"><span>${esc(methodLabel(p.method))}</span><span>${esc(db.getById('invoices', p.invoiceId)?.number || '')}</span>${badge(PAYMENT_TYPES[p.type] || 'Payment', 'neutral')}</div></div>`).join('')}</div>
    ${moreButton(more)}`;
}

export async function render(el, { query, setQuery }) {
  const t = today();
  const month = db.getAll('payments').filter((p) => inRange(p.date, startOfMonth(t), endOfMonth(t)));
  el.innerHTML = `
    ${pageHeader({ title: 'Payments', subtitle: 'Deposits, partial and full payments with receipts', actions: `<button class="btn btn-secondary" data-action="export">${icon('file-spreadsheet', 18)}<span>Export CSV</span></button><button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>Record Payment</span></button>` })}
    <div class="grid-cards mb-4" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))">
      ${statCard({ label: 'Received this month', value: money(month.reduce((a, p) => a + p.amount, 0)), iconName: 'wallet', tone: 'success' })}
      ${statCard({ label: 'Payments this month', value: String(month.length), iconName: 'receipt', tone: 'primary' })}
    </div>
    <div class="toolbar">
      <div class="search-box">${icon('search', 18)}<input type="search" id="p-q" placeholder="Search receipt, customer, invoice, order or reference" value="${esc(state.q)}" aria-label="Search payments"></div>
      <select id="p-method" aria-label="Payment method">${options([{ value: '', label: 'All methods' }, ...PAYMENT_METHODS.map((m) => ({ value: m.key, label: m.label }))], state.method)}</select>
      <input type="date" id="p-from" value="${state.from}" aria-label="From date" style="width:auto">
      <input type="date" id="p-to" value="${state.to}" aria-label="To date" style="width:auto">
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
    if (a?.dataset.action === 'export') { const n = exportCSV('payments', list()); toast(`Exported ${n} payments`); return; }
    if (a?.dataset.action === 'more') { state.shown += 50; rr(); return; }
    const pr = e.target.closest('[data-print]');
    if (pr) { e.stopPropagation(); printDoc(receiptDoc(pr.dataset.print)); return; }
    const v = e.target.closest('[data-view]');
    if (v) viewPayment(v.dataset.view);
  });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-view]')) viewPayment(e.target.dataset.view); });
  if (query.view) { const id = query.view; setQuery({ view: '' }); setTimeout(() => viewPayment(id), 0); }
}
