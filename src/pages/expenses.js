import * as db from '../services/storage.js';
import { pageHeader, emptyState, paginate, moreButton, toast, handleError, openModal, confirmDialog, options, statCard, badge } from '../components/ui.js';
import { openExpenseForm } from '../components/forms.js';
import { icon } from '../utils/icons.js';
import { esc, money, fmtDate, fmtDateTime } from '../utils/format.js';
import { debounce } from '../utils/dom.js';
import { inRange, startOfMonth, endOfMonth, today } from '../utils/date.js';
import { deleteExpense } from '../services/expense.js';
import { EXPENSE_CATEGORIES, methodLabel, categoryLabel } from '../services/seed.js';
import { t } from '../i18n/i18n.js';
import { summary } from '../services/financial.js';
import { round2 } from '../utils/format.js';
import { exportCSV } from '../services/import-export.js';

const state = { q: '', cat: '', from: startOfMonth(), to: endOfMonth(), shown: 50 };

function viewExpense(id) {
  const x = db.getById('expenses', id);
  if (!x) return;
  openModal({
    title: esc(x.description), size: 'sm',
    body: `<dl class="kv"><dt>${t('Date')}</dt><dd>${fmtDate(x.date)}</dd><dt>${t('Category')}</dt><dd>${esc(categoryLabel(x.category))}</dd><dt>${t('Amount')}</dt><dd>${money(x.amount)}</dd><dt>${t('Payment Method')}</dt><dd>${esc(methodLabel(x.method))}</dd><dt>${t('Notes')}</dt><dd>${esc(x.notes || '—')}</dd><dt>${t('Recorded')}</dt><dd>${fmtDateTime(x.createdAt)}</dd></dl>`,
    footer: `<button class="btn btn-ghost text-danger" data-act="del">${icon('trash-2', 18)}<span>${t('Delete')}</span></button><span class="grow"></span><button class="btn btn-primary" data-act="edit">${icon('pencil', 18)}<span>${t('Edit')}</span></button>`,
    onMount(el, close) {
      el.querySelector('[data-act=edit]').onclick = () => { close(); openExpenseForm(id); };
      el.querySelector('[data-act=del]').onclick = async () => {
        if (await confirmDialog({ title: t('Delete expense?'), message: t('Delete "{name}" ({amount})?', { name: x.description, amount: money(x.amount) }), confirmText: t('Delete'), tone: 'danger' })) {
          try { deleteExpense(id); toast(t('Expense deleted')); close(); } catch (e) { handleError(e); }
        }
      };
    },
  });
}

function list() {
  const s = state.q.trim().toLowerCase();
  return db.getAll('expenses').filter((x) => (!state.cat || x.category === state.cat) && inRange(x.date, state.from, state.to)
    && (!s || x.description.toLowerCase().includes(s) || (x.notes || '').toLowerCase().includes(s) || x.category.toLowerCase().includes(s)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

function body() {
  const all = list();
  const { items, more, total } = paginate(all, state.shown);
  const sumAll = round2(all.reduce((a, x) => a + x.amount, 0));
  const s = summary(state.from, state.to);
  const byCat = EXPENSE_CATEGORIES.map((c) => [c, round2(all.filter((x) => x.category === c).reduce((a, x) => a + x.amount, 0))]).filter(([, v]) => v > 0);
  const head = `<div class="grid-cards mb-4">
      ${statCard({ label: t('Expenses (filtered)'), value: money(sumAll), iconName: 'banknote', tone: 'warning' })}
      ${statCard({ label: t('Payments Received'), value: money(s.paymentsReceived), iconName: 'wallet', tone: 'success', hint: t('Same period') })}
      ${statCard({ label: t('Net Cash Flow'), value: money(s.netCashFlow), iconName: s.netCashFlow < 0 ? 'trending-down' : 'trending-up', tone: s.netCashFlow < 0 ? 'danger' : 'primary', hint: t('Received − all expenses') })}
      ${statCard({ label: t('Sales Revenue'), value: money(s.salesRevenue), iconName: 'trending-up', tone: 'info', hint: t('Orders booked (not cash)') })}
    </div>
    ${byCat.length ? `<div class="row mb-4">${byCat.map(([c, v]) => badge(`${categoryLabel(c)}: ${money(v)}`, 'neutral')).join('')}</div>` : ''}`;
  if (!total) return head + emptyState(db.getAll('expenses').length ? { iconName: 'search', title: t('No expenses in this period'), text: t('Change the date range or filters.') } : { iconName: 'banknote', title: t('No expenses yet'), text: t('Track fabric, materials, rent and other costs to see your real cash flow.'), action: `<button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>${t('Add Expense')}</span></button>` });
  return `${head}
    <div class="card d-only"><div class="table-wrap"><table class="table">
      <thead><tr><th>${t('Date')}</th><th>${t('Category')}</th><th>${t('Description')}</th><th>${t('Method')}</th><th class="r">${t('Amount')}</th><th></th></tr></thead>
      <tbody>${items.map((x) => `<tr class="clickable" data-view="${x.id}"><td class="nowrap">${fmtDate(x.date)}</td><td>${badge(categoryLabel(x.category), 'neutral')}</td><td><div class="cell-title">${esc(x.description)}</div>${x.notes ? `<div class="cell-sub truncate" style="max-width:320px">${esc(x.notes)}</div>` : ''}</td><td>${esc(methodLabel(x.method))}</td><td class="r strong nowrap">${money(x.amount)}</td>
        <td class="cell-actions"><button class="icon-btn sm" data-edit="${x.id}" aria-label="${t('Edit expense')}">${icon('pencil', 18)}</button></td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="4">${t('Total ({n})', { n: total })}</td><td class="r nowrap">${money(sumAll)}</td><td></td></tr></tfoot></table></div></div>
    <div class="m-only m-list">${items.map((x) => `<div class="m-card" data-view="${x.id}" role="button" tabindex="0"><div class="m-card-top"><div style="min-width:0"><div class="m-card-title truncate">${esc(x.description)}</div><div class="m-card-sub">${fmtDate(x.date)} · ${esc(categoryLabel(x.category))}</div></div><span class="m-card-amount">${money(x.amount)}</span></div></div>`).join('')}</div>
    ${moreButton(more)}`;
}

export async function render(el, { refresh }) {
  el.innerHTML = `
    ${pageHeader({ title: t('Expenses'), subtitle: t('Business costs — kept separate from sales revenue'), actions: `<button class="btn btn-secondary" data-action="export">${icon('file-spreadsheet', 18)}<span>${t('Export CSV')}</span></button><button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>${t('Add Expense')}</span></button>` })}
    <div class="toolbar">
      <div class="search-box">${icon('search', 18)}<input type="search" id="x-q" placeholder="${t('Search description or notes')}" value="${esc(state.q)}" aria-label="${t('Search expenses')}"></div>
      <select id="x-cat" aria-label="${t('Category')}">${options([{ value: '', label: t('All categories') }, ...EXPENSE_CATEGORIES.map((c) => ({ value: c, label: categoryLabel(c) }))], state.cat)}</select>
      <input type="date" id="x-from" value="${state.from}" aria-label="${t('From date')}" style="width:auto">
      <input type="date" id="x-to" value="${state.to}" aria-label="${t('To date')}" style="width:auto">
      <button class="btn btn-ghost btn-sm" data-action="all-dates">${t('All dates')}</button>
    </div>
    <div id="x-body">${body()}</div>`;
  const b = el.querySelector('#x-body');
  const rr = () => { b.innerHTML = body(); };
  el.querySelector('#x-q').addEventListener('input', debounce((e) => { state.q = e.target.value; rr(); }, 150));
  el.querySelector('#x-cat').addEventListener('change', (e) => { state.cat = e.target.value; rr(); });
  el.querySelector('#x-from').addEventListener('change', (e) => { state.from = e.target.value; rr(); });
  el.querySelector('#x-to').addEventListener('change', (e) => { state.to = e.target.value; rr(); });
  el.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action]');
    if (a?.dataset.action === 'new') return openExpenseForm();
    if (a?.dataset.action === 'export') { const n = exportCSV('expenses', list()); toast(t('Exported {n} expenses', { n })); return; }
    if (a?.dataset.action === 'more') { state.shown += 50; rr(); return; }
    if (a?.dataset.action === 'all-dates') { state.from = ''; state.to = ''; refresh(); return; }
    const ed = e.target.closest('[data-edit]');
    if (ed) { e.stopPropagation(); return openExpenseForm(ed.dataset.edit); }
    const v = e.target.closest('[data-view]');
    if (v) viewExpense(v.dataset.view);
  });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-view]')) viewExpense(e.target.dataset.view); });
}

export { today };
