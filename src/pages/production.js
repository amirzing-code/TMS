import * as db from '../services/storage.js';
import { pageHeader, emptyState, toast, handleError, badge } from '../components/ui.js';
import { dueBadge, orderStatusBadge } from '../components/badges.js';
import { orderActions } from './orders.js';
import { icon } from '../utils/icons.js';
import { esc, fmtDate } from '../utils/format.js';
import { debounce } from '../utils/dom.js';
import { setStatus, isOverdue, orderSummaryText, searchOrders } from '../services/order.js';
import { PRODUCTION_COLUMNS, statusLabel, statusTone } from '../services/seed.js';
import { t } from '../i18n/i18n.js';

const state = { q: '', mobileStatus: 'confirmed', overdueOnly: false };
const custName = (o) => db.getById('customers', o.customerId)?.name || o.customerSnapshot?.name || t('Unknown');

function card(o, i) {
  const prev = PRODUCTION_COLUMNS[i - 1], next = PRODUCTION_COLUMNS[i + 1];
  return `<div class="k-card ${isOverdue(o) ? 'overdue' : ''}" draggable="true" data-id="${o.id}" tabindex="0" aria-label="${esc(o.number)}, ${esc(custName(o))}">
    <div class="row-between"><span class="k-card-num">${esc(o.number)}</span><button class="icon-btn sm" data-more="${o.id}" aria-label="${t('Actions')}" style="margin:-8px -8px -8px 0">${icon('ellipsis', 16)}</button></div>
    <div class="k-card-cust">${esc(custName(o))}</div>
    <div class="k-card-items">${esc(orderSummaryText(o))}</div>
    ${(o.fittings || []).some((f) => !f.done) ? `<div class="k-card-items">${icon('calendar', 12)} ${t('Fitting {date}', { date: fmtDate(o.fittings.filter((f) => !f.done).sort((a, b) => a.date.localeCompare(b.date))[0].date) })}</div>` : ''}
    <div class="k-card-foot">${dueBadge(o) || `<span class="cell-sub">${t('No due date')}</span>`}
      <div class="k-move">
        ${prev ? `<button class="icon-btn sm" data-move="${o.id}:${prev}" title="${t('Move to {status}', { status: esc(statusLabel(prev)) })}" aria-label="${t('Move to {status}', { status: esc(statusLabel(prev)) })}">${icon('chevron-left', 16)}</button>` : ''}
        ${next ? `<button class="icon-btn sm" data-move="${o.id}:${next}" title="${t('Move to {status}', { status: esc(statusLabel(next)) })}" aria-label="${t('Move to {status}', { status: esc(statusLabel(next)) })}">${icon('chevron-right', 16)}</button>` : `<button class="icon-btn sm" data-move="${o.id}:collected" title="${t('Mark collected')}" aria-label="${t('Mark collected')}">${icon('circle-check', 16)}</button>`}
      </div></div>
  </div>`;
}

function orders() {
  return searchOrders(state.q).filter((o) => (PRODUCTION_COLUMNS.includes(o.status)) && (!state.overdueOnly || isOverdue(o)))
    .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
}

function boardHTML() {
  const list = orders();
  const pending = db.getAll('orders').filter((o) => o.status === 'pending').length;
  const desktop = `<div class="d-only"><div class="kanban">${PRODUCTION_COLUMNS.map((s, i) => {
    const col = list.filter((o) => o.status === s);
    return `<section class="k-col" data-col="${s}" aria-label="${esc(statusLabel(s))}">
      <div class="k-col-head"><span>${badge(statusLabel(s), statusTone(s), 'dot')}</span><span class="count">${col.length}</span></div>
      <div class="k-cards">${col.map((o) => card(o, i)).join('') || `<p class="muted xs" style="text-align:center;padding:12px">${t('Drop orders here')}</p>`}</div></section>`;
  }).join('')}</div></div>`;
  const colList = list.filter((o) => o.status === state.mobileStatus);
  const idx = PRODUCTION_COLUMNS.indexOf(state.mobileStatus);
  const mobile = `<div class="m-only">
    <div class="chips">${PRODUCTION_COLUMNS.map((s) => `<button class="chip ${state.mobileStatus === s ? 'active' : ''}" data-mstatus="${s}">${esc(s === 'ready' ? t('Ready') : statusLabel(s))} <span class="count">${list.filter((o) => o.status === s).length}</span></button>`).join('')}</div>
    <div class="m-list">${colList.map((o) => card(o, idx).replace('class="k-card', 'class="k-card m-card')).join('') || emptyState({ iconName: 'square-kanban', title: t('No orders in {status}', { status: statusLabel(state.mobileStatus) }) }).replace('class="empty"', 'class="empty sm"')}</div></div>`;
  return `${pending ? `<div class="callout mb-4">${icon('info', 18)}<p>${t('{n} order(s) are pending confirmation. <a href="#/orders?status=pending">Review them</a> and confirm to add them to the board.', { n: pending })}</p></div>` : ''}${desktop}${mobile}`;
}

export async function render(el) {
  const total = orders().length;
  el.innerHTML = `
    ${pageHeader({ title: t('Production'), subtitle: t('Track orders through each production stage') + (total ? ` · ${t('{n} in progress', { n: total })}` : ''), actions: `<a class="btn btn-primary" href="#/orders/new">${icon('plus', 18)}<span>${t('New Order')}</span></a>` })}
    <div class="toolbar">
      <div class="search-box">${icon('search', 18)}<input type="search" id="p-q" placeholder="${t('Filter by order, customer or item')}" value="${esc(state.q)}" aria-label="${t('Filter production')}"></div>
      <label class="check"><input type="checkbox" id="p-overdue" ${state.overdueOnly ? 'checked' : ''}><span>${t('Overdue only')}</span></label>
    </div>
    <div id="board">${boardHTML()}</div>`;

  const board = el.querySelector('#board');
  const rerender = () => { board.innerHTML = boardHTML(); };
  el.querySelector('#p-q').addEventListener('input', debounce((e) => { state.q = e.target.value; rerender(); }, 150));
  el.querySelector('#p-overdue').addEventListener('change', (e) => { state.overdueOnly = e.target.checked; rerender(); });

  const move = (id, status) => {
    const o = db.getById('orders', id);
    if (!o || o.status === status) return;
    try { setStatus(id, status); toast(`${o.number} → ${statusLabel(status)}`); } catch (err) { handleError(err); }
  };

  el.addEventListener('click', (e) => {
    const ms = e.target.closest('[data-mstatus]');
    if (ms) { state.mobileStatus = ms.dataset.mstatus; rerender(); return; }
    const mv = e.target.closest('[data-move]');
    if (mv) { e.stopPropagation(); const [id, s] = mv.dataset.move.split(':'); move(id, s); return; }
    const more = e.target.closest('[data-more]');
    if (more) { e.stopPropagation(); orderActions(db.getById('orders', more.dataset.more)); return; }
    const c = e.target.closest('.k-card[data-id]');
    if (c) location.hash = `#/orders/${c.dataset.id}`;
  });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.k-card[data-id]')) location.hash = `#/orders/${e.target.dataset.id}`; });

  // Drag & drop between columns (desktop)
  let dragId = null;
  el.addEventListener('dragstart', (e) => {
    const c = e.target.closest('.k-card[data-id]');
    if (!c) return;
    dragId = c.dataset.id;
    c.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
  });
  el.addEventListener('dragend', (e) => { e.target.closest('.k-card')?.classList.remove('dragging'); el.querySelectorAll('.drag-over').forEach((x) => x.classList.remove('drag-over')); });
  el.addEventListener('dragover', (e) => {
    const col = e.target.closest('[data-col]');
    if (!col || !dragId) return;
    e.preventDefault();
    el.querySelectorAll('.drag-over').forEach((x) => x !== col && x.classList.remove('drag-over'));
    col.classList.add('drag-over');
  });
  el.addEventListener('drop', (e) => {
    const col = e.target.closest('[data-col]');
    if (!col || !dragId) return;
    e.preventDefault();
    col.classList.remove('drag-over');
    move(dragId, col.dataset.col);
    dragId = null;
  });
}

export { orderStatusBadge };
