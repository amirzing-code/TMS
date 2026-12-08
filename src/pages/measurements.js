import * as db from '../services/storage.js';
import { pageHeader, emptyState, badge, paginate, moreButton, confirmDialog, toast, handleError, openModal, actionSheet } from '../components/ui.js';
import { openMeasurementForm, openTemplateForm } from '../components/forms.js';
import { printDoc, exportPdf } from '../components/print.js';
import { measurementDoc } from '../services/documents.js';
import { icon } from '../utils/icons.js';
import { esc, fmtDate, number } from '../utils/format.js';
import { debounce } from '../utils/dom.js';
import { duplicateMeasurement, deleteMeasurement, compareMeasurements, measurementUsage, deleteTemplate } from '../services/measurement.js';
import { exportCSV } from '../services/import-export.js';
import { t, td } from '../i18n/i18n.js';

const fmtVal = (v) => (v === null || v === undefined || v === '' ? '—' : number(v, 2).replace(/\.00$/, ''));

/** Card showing a measurement record with its values. */
export function measurementCard(m, { selectable = false, showCustomer = false } = {}) {
  const c = db.getById('customers', m.customerId);
  const filled = m.fields.filter((f) => m.values[f.key] !== null && m.values[f.key] !== undefined);
  return `<div class="card measure-card" data-mid="${m.id}">
    <div class="row-between">
      <div class="row" style="flex-wrap:nowrap;min-width:0">
        ${selectable ? `<input type="checkbox" class="select-check" data-compare="${m.id}" aria-label="${t('Select {name} for comparison', { name: esc(td(m.name)) })}">` : ''}
        <div style="min-width:0"><div class="cell-title truncate">${esc(td(m.name))}</div>
        <div class="cell-sub">${showCustomer ? `<a href="#/customers/${m.customerId}">${esc(c?.name || t('Unknown'))}</a> · ` : ''}${fmtDate(m.date)} · ${m.unit === 'cm' ? 'cm' : t('inches')}${m.templateName ? ` · ${esc(td(m.templateName))}` : ''}</div></div>
      </div>
      <div class="row" style="flex-wrap:nowrap">
        <button class="icon-btn sm" data-m-edit="${m.id}" title="${t('Edit')}" aria-label="${t('Edit measurement')}">${icon('pencil', 18)}</button>
        <button class="icon-btn sm" data-m-more="${m.id}" title="${t('More')}" aria-label="${t('More measurement actions')}">${icon('ellipsis', 18)}</button>
      </div>
    </div>
    <div class="measure-values">${filled.slice(0, 12).map((f) => `<div class="mv"><span>${esc(td(f.label))}</span><strong>${fmtVal(m.values[f.key])}</strong></div>`).join('') || `<p class="muted sm">${t('No values recorded.')}</p>`}</div>
    ${filled.length > 12 ? `<button class="btn btn-ghost btn-sm mt-2" data-m-view="${m.id}">${t('View all {n} values', { n: filled.length })}</button>` : ''}
    ${m.notes ? `<p class="sm muted mt-2">${icon('info', 14)} ${esc(m.notes)}</p>` : ''}
  </div>`;
}

export function viewMeasurement(id) {
  const m = db.getById('measurements', id);
  if (!m) return;
  const c = db.getById('customers', m.customerId);
  openModal({
    title: esc(td(m.name)), size: 'lg',
    body: `<p class="muted">${esc(c?.name || '')} · ${fmtDate(m.date)} · ${m.unit === 'cm' ? t('Centimeters') : t('Inches')}${m.templateName ? ` · ${esc(td(m.templateName))}` : ''}</p>
      <div class="measure-values mt-4">${m.fields.map((f) => `<div class="mv"><span>${esc(td(f.label))}</span><strong>${fmtVal(m.values[f.key])}</strong></div>`).join('')}</div>
      ${m.notes ? `<div class="callout callout-neutral mt-4">${icon('info', 18)}<p>${esc(m.notes)}</p></div>` : ''}`,
    footer: `<button class="btn btn-ghost" data-act="print">${icon('printer', 18)}<span>${t('Print')}</span></button><button class="btn btn-secondary" data-act="pdf">${icon('file-down', 18)}<span>${t('PDF')}</span></button><button class="btn btn-primary" data-act="edit">${icon('pencil', 18)}<span>${t('Edit')}</span></button>`,
    onMount(el, close) {
      el.querySelector('[data-act=print]').onclick = () => printDoc(measurementDoc(id));
      el.querySelector('[data-act=pdf]').onclick = () => exportPdf(measurementDoc(id));
      el.querySelector('[data-act=edit]').onclick = () => { close(); openMeasurementForm({ id }); };
    },
  });
}

export function openCompare(ids) {
  const { records, fields } = compareMeasurements(ids);
  if (records.length < 2) { toast(t('Select at least two measurements to compare.'), { type: 'warning' }); return; }
  const mixedUnits = new Set(records.map((r) => r.unit)).size > 1;
  openModal({
    title: t('Compare Measurements'), size: 'xl',
    body: `${mixedUnits ? `<div class="callout callout-warning mb-4">${icon('triangle-alert', 18)}<p>${t('These records use different units (inches and centimeters).')}</p></div>` : ''}
    <div class="table-wrap"><table class="table compare-table"><thead><tr><th>${t('Measurement')}</th>${records.map((r) => `<th class="r">${esc(td(r.name))}<br><span class="cell-sub">${fmtDate(r.date)} · ${r.unit}</span></th>`).join('')}<th class="r">${t('Change')}</th></tr></thead>
    <tbody>${fields.map((f) => {
      const vals = records.map((r) => (r.fields.some((x) => x.key === f.key) ? r.values[f.key] : null));
      const first = vals.find((v) => v !== null && v !== undefined);
      const last = [...vals].reverse().find((v) => v !== null && v !== undefined);
      const diff = first !== undefined && last !== undefined && !mixedUnits ? Math.round((last - first) * 100) / 100 : null;
      return `<tr><td class="strong">${esc(td(f.label))}</td>${vals.map((v) => `<td class="r">${fmtVal(v)}</td>`).join('')}
        <td class="r ${diff > 0 ? 'diff-up' : diff < 0 ? 'diff-down' : ''}">${diff === null ? '—' : diff === 0 ? '0' : (diff > 0 ? '+' : '') + fmtVal(diff)}</td></tr>`;
    }).join('')}</tbody></table></div>`,
  });
}

/** Shared click handling for measurement cards inside a container. */
export function bindMeasurementActions(el) {
  el.addEventListener('click', async (e) => {
    const edit = e.target.closest('[data-m-edit]');
    if (edit) return openMeasurementForm({ id: edit.dataset.mEdit });
    const view = e.target.closest('[data-m-view]');
    if (view) return viewMeasurement(view.dataset.mView);
    const more = e.target.closest('[data-m-more]');
    if (!more) return;
    const id = more.dataset.mMore;
    const m = db.getById('measurements', id);
    actionSheet(td(m.name), [
      { label: t('View'), icon: 'eye', onClick: () => viewMeasurement(id) },
      { label: t('Edit'), icon: 'pencil', onClick: () => openMeasurementForm({ id }) },
      { label: t('Duplicate (new record from this one)'), icon: 'copy', onClick: () => { try { const n = duplicateMeasurement(id); toast(t('Measurement duplicated')); openMeasurementForm({ id: n.id }); } catch (err) { handleError(err); } } },
      { label: t('Print measurement sheet'), icon: 'printer', onClick: () => printDoc(measurementDoc(id)) },
      { label: t('Export as PDF'), icon: 'file-down', onClick: () => exportPdf(measurementDoc(id)) },
      { label: t('New order using this measurement'), icon: 'clipboard-list', onClick: () => (location.hash = `#/orders/new?customer=${m.customerId}&measurement=${id}`) },
      { label: t('Delete'), icon: 'trash-2', tone: 'danger', onClick: async () => {
        const used = measurementUsage(id);
        if (used.length) { handleError(new Error(t('This measurement is used by order {orders} and cannot be deleted.', { orders: used.map((o) => o.number).join(', ') }))); return; }
        if (await confirmDialog({ title: t('Delete measurement?'), message: t('Delete "{name}" from {date}? This cannot be undone.', { name: td(m.name), date: fmtDate(m.date) }), confirmText: t('Delete'), tone: 'danger' })) {
          try { deleteMeasurement(id); toast(t('Measurement deleted')); } catch (err) { handleError(err); }
        }
      } },
    ]);
  });
}

// ---------------- Page ----------------

const state = { tab: 'records', q: '', template: '', shown: 30 };

function recordsBody() {
  const s = state.q.trim().toLowerCase();
  let rows = db.getAll('measurements').filter((m) => {
    if (state.template && m.templateId !== state.template) return false;
    if (!s) return true;
    const c = db.getById('customers', m.customerId);
    return m.name.toLowerCase().includes(s) || (c?.name || '').toLowerCase().includes(s) || (c?.phone || '').includes(s) || (c?.code || '').toLowerCase().includes(s);
  }).sort((a, b) => (b.date + b.updatedAt).localeCompare(a.date + a.updatedAt));
  const { items, more, total } = paginate(rows, state.shown);
  if (!total) return emptyState(db.getAll('measurements').length
    ? { iconName: 'search', title: t('No matching measurements') }
    : { iconName: 'ruler', title: t('No measurements yet'), text: t('Record body measurements for your customers. Each customer can have many records.'), action: `<button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>${t('New Measurement')}</span></button>` });
  return `<p class="muted sm mb-2">${total === 1 ? t('{n} record · tick two or more of the same customer to compare', { n: total }) : t('{n} records · tick two or more of the same customer to compare', { n: total })}</p>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(min(100%,420px),1fr));gap:12px">${items.map((m) => measurementCard(m, { selectable: true, showCustomer: true }).replace('measure-card"', 'measure-card" style="margin:0"')).join('')}</div>${moreButton(more)}`;
}

function templatesBody() {
  const tpls = db.getAll('measurementTemplates');
  return `<div class="cat-grid">${tpls.map((tp) => {
    const used = db.getAll('clothingTypes').filter((c) => c.templateId === tp.id).length;
    const records = db.getAll('measurements').filter((m) => m.templateId === tp.id).length;
    return `<div class="card cat-card ${tp.status === 'archived' ? 'archived' : ''}">
      <div class="row-between"><div><div class="cell-title">${esc(td(tp.name))}</div><div class="cell-sub">${t('{n} fields · {used} clothing type(s) · {records} record(s)', { n: tp.fields.length, used, records })}</div></div>${tp.status === 'archived' ? badge(t('Archived'), 'muted') : ''}</div>
      <p class="sm muted">${esc(tp.fields.map((f) => td(f.label)).join(', '))}</p>
      <div class="row mt-2">
        <button class="btn btn-sm btn-secondary" data-t-edit="${tp.id}">${icon('pencil', 16)}<span>${t('Edit')}</span></button>
        ${tp.status === 'archived' ? `<button class="btn btn-sm btn-ghost" data-t-restore="${tp.id}">${icon('archive-restore', 16)}<span>${t('Restore')}</span></button>` : `<button class="btn btn-sm btn-ghost" data-t-archive="${tp.id}">${icon('archive', 16)}<span>${t('Archive')}</span></button>`}
        <button class="btn btn-sm btn-ghost text-danger" data-t-del="${tp.id}">${icon('trash-2', 16)}<span>${t('Delete')}</span></button>
      </div></div>`;
  }).join('')}</div>`;
}

export async function render(el, { refresh }) {
  const tpls = db.getAll('measurementTemplates');
  el.innerHTML = `
    ${pageHeader({
      title: t('Measurements'), subtitle: t('Body measurement records and customisable templates'),
      actions: state.tab === 'records'
        ? `<button class="btn btn-secondary" data-action="compare">${icon('git-compare', 18)}<span>${t('Compare')}</span></button><button class="btn btn-secondary" data-action="export">${icon('file-spreadsheet', 18)}<span>${t('CSV')}</span></button><button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>${t('New Measurement')}</span></button>`
        : `<button class="btn btn-primary" data-action="new-tpl">${icon('plus', 18)}<span>${t('New Template')}</span></button>`,
    })}
    <div class="tabs" role="tablist">
      <button class="tab ${state.tab === 'records' ? 'active' : ''}" data-tab="records" role="tab" aria-selected="${state.tab === 'records'}">${t('Records')} <span class="count">${db.getAll('measurements').length}</span></button>
      <button class="tab ${state.tab === 'templates' ? 'active' : ''}" data-tab="templates" role="tab" aria-selected="${state.tab === 'templates'}">${t('Templates')} <span class="count">${tpls.length}</span></button>
    </div>
    ${state.tab === 'records' ? `
      <div class="toolbar">
        <div class="search-box">${icon('search', 18)}<input type="search" id="m-q" placeholder="${t('Search customer or measurement name')}" value="${esc(state.q)}" aria-label="${t('Search measurements')}"></div>
        <select id="m-tpl" aria-label="${t('Filter by template')}"><option value="">${t('All templates')}</option>${tpls.map((tp) => `<option value="${tp.id}" ${state.template === tp.id ? 'selected' : ''}>${esc(td(tp.name))}</option>`).join('')}</select>
      </div>
      <div id="m-body">${recordsBody()}</div>` : `<div id="m-body">${templatesBody()}</div>`}`;

  const bodyEl = el.querySelector('#m-body');
  el.querySelector('#m-q')?.addEventListener('input', debounce((e) => { state.q = e.target.value; state.shown = 30; bodyEl.innerHTML = recordsBody(); }, 150));
  el.querySelector('#m-tpl')?.addEventListener('change', (e) => { state.template = e.target.value; bodyEl.innerHTML = recordsBody(); });
  bindMeasurementActions(el);
  el.addEventListener('click', async (e) => {
    const tab = e.target.closest('[data-tab]');
    if (tab) { state.tab = tab.dataset.tab; refresh(); return; }
    const a = e.target.closest('[data-action]');
    if (a) {
      const act = a.dataset.action;
      if (act === 'new') openMeasurementForm({});
      if (act === 'new-tpl') openTemplateForm();
      if (act === 'export') { const n = exportCSV('measurements'); toast(t('Exported {n} measurements', { n })); }
      if (act === 'more') { state.shown += 30; bodyEl.innerHTML = recordsBody(); }
      if (act === 'compare') {
        const ids = [...el.querySelectorAll('[data-compare]:checked')].map((x) => x.dataset.compare);
        const custs = new Set(ids.map((id) => db.getById('measurements', id)?.customerId));
        if (custs.size > 1) { toast(t('Compare records belonging to the same customer.'), { type: 'warning' }); return; }
        openCompare(ids);
      }
      return;
    }
    const te = e.target.closest('[data-t-edit]');
    if (te) return openTemplateForm(te.dataset.tEdit);
    const ta = e.target.closest('[data-t-archive]');
    if (ta) { try { db.archive('measurementTemplates', ta.dataset.tArchive); toast(t('Template archived')); } catch (err) { handleError(err); } return; }
    const tr = e.target.closest('[data-t-restore]');
    if (tr) { try { db.restore('measurementTemplates', tr.dataset.tRestore); toast(t('Template restored')); } catch (err) { handleError(err); } return; }
    const tdel = e.target.closest('[data-t-del]');
    if (tdel) {
      const tp = db.getById('measurementTemplates', tdel.dataset.tDel);
      if (await confirmDialog({ title: t('Delete template?'), message: t('Delete "{name}"? Existing measurement records keep their own copy of the fields.', { name: td(tp.name) }), confirmText: t('Delete'), tone: 'danger' })) {
        try { deleteTemplate(tp.id); toast(t('Template deleted')); } catch (err) { handleError(err); }
      }
    }
  });
}
