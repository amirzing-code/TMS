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

const fmtVal = (v) => (v === null || v === undefined || v === '' ? '—' : number(v, 2).replace(/\.00$/, ''));

/** Card showing a measurement record with its values. */
export function measurementCard(m, { selectable = false, showCustomer = false } = {}) {
  const c = db.getById('customers', m.customerId);
  const filled = m.fields.filter((f) => m.values[f.key] !== null && m.values[f.key] !== undefined);
  return `<div class="card measure-card" data-mid="${m.id}">
    <div class="row-between">
      <div class="row" style="flex-wrap:nowrap;min-width:0">
        ${selectable ? `<input type="checkbox" class="select-check" data-compare="${m.id}" aria-label="Select ${esc(m.name)} for comparison">` : ''}
        <div style="min-width:0"><div class="cell-title truncate">${esc(m.name)}</div>
        <div class="cell-sub">${showCustomer ? `<a href="#/customers/${m.customerId}">${esc(c?.name || 'Unknown')}</a> · ` : ''}${fmtDate(m.date)} · ${m.unit === 'cm' ? 'cm' : 'inches'}${m.templateName ? ` · ${esc(m.templateName)}` : ''}</div></div>
      </div>
      <div class="row" style="flex-wrap:nowrap">
        <button class="icon-btn sm" data-m-edit="${m.id}" title="Edit" aria-label="Edit measurement">${icon('pencil', 18)}</button>
        <button class="icon-btn sm" data-m-more="${m.id}" title="More" aria-label="More measurement actions">${icon('ellipsis', 18)}</button>
      </div>
    </div>
    <div class="measure-values">${filled.slice(0, 12).map((f) => `<div class="mv"><span>${esc(f.label)}</span><strong>${fmtVal(m.values[f.key])}</strong></div>`).join('') || '<p class="muted sm">No values recorded.</p>'}</div>
    ${filled.length > 12 ? `<button class="btn btn-ghost btn-sm mt-2" data-m-view="${m.id}">View all ${filled.length} values</button>` : ''}
    ${m.notes ? `<p class="sm muted mt-2">${icon('info', 14)} ${esc(m.notes)}</p>` : ''}
  </div>`;
}

export function viewMeasurement(id) {
  const m = db.getById('measurements', id);
  if (!m) return;
  const c = db.getById('customers', m.customerId);
  openModal({
    title: esc(m.name), size: 'lg',
    body: `<p class="muted">${esc(c?.name || '')} · ${fmtDate(m.date)} · ${m.unit === 'cm' ? 'Centimeters' : 'Inches'}${m.templateName ? ` · ${esc(m.templateName)}` : ''}</p>
      <div class="measure-values mt-4">${m.fields.map((f) => `<div class="mv"><span>${esc(f.label)}</span><strong>${fmtVal(m.values[f.key])}</strong></div>`).join('')}</div>
      ${m.notes ? `<div class="callout callout-neutral mt-4">${icon('info', 18)}<p>${esc(m.notes)}</p></div>` : ''}`,
    footer: `<button class="btn btn-ghost" data-act="print">${icon('printer', 18)}<span>Print</span></button><button class="btn btn-secondary" data-act="pdf">${icon('file-down', 18)}<span>PDF</span></button><button class="btn btn-primary" data-act="edit">${icon('pencil', 18)}<span>Edit</span></button>`,
    onMount(el, close) {
      el.querySelector('[data-act=print]').onclick = () => printDoc(measurementDoc(id));
      el.querySelector('[data-act=pdf]').onclick = () => exportPdf(measurementDoc(id));
      el.querySelector('[data-act=edit]').onclick = () => { close(); openMeasurementForm({ id }); };
    },
  });
}

export function openCompare(ids) {
  const { records, fields } = compareMeasurements(ids);
  if (records.length < 2) { toast('Select at least two measurements to compare.', { type: 'warning' }); return; }
  const mixedUnits = new Set(records.map((r) => r.unit)).size > 1;
  openModal({
    title: 'Compare Measurements', size: 'xl',
    body: `${mixedUnits ? `<div class="callout callout-warning mb-4">${icon('triangle-alert', 18)}<p>These records use different units (inches and centimeters).</p></div>` : ''}
    <div class="table-wrap"><table class="table compare-table"><thead><tr><th>Measurement</th>${records.map((r) => `<th class="r">${esc(r.name)}<br><span class="cell-sub">${fmtDate(r.date)} · ${r.unit}</span></th>`).join('')}<th class="r">Change</th></tr></thead>
    <tbody>${fields.map((f) => {
      const vals = records.map((r) => (r.fields.some((x) => x.key === f.key) ? r.values[f.key] : null));
      const first = vals.find((v) => v !== null && v !== undefined);
      const last = [...vals].reverse().find((v) => v !== null && v !== undefined);
      const diff = first !== undefined && last !== undefined && !mixedUnits ? Math.round((last - first) * 100) / 100 : null;
      return `<tr><td class="strong">${esc(f.label)}</td>${vals.map((v) => `<td class="r">${fmtVal(v)}</td>`).join('')}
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
    actionSheet(m.name, [
      { label: 'View', icon: 'eye', onClick: () => viewMeasurement(id) },
      { label: 'Edit', icon: 'pencil', onClick: () => openMeasurementForm({ id }) },
      { label: 'Duplicate (new record from this one)', icon: 'copy', onClick: () => { try { const n = duplicateMeasurement(id); toast('Measurement duplicated'); openMeasurementForm({ id: n.id }); } catch (err) { handleError(err); } } },
      { label: 'Print measurement sheet', icon: 'printer', onClick: () => printDoc(measurementDoc(id)) },
      { label: 'Export as PDF', icon: 'file-down', onClick: () => exportPdf(measurementDoc(id)) },
      { label: 'New order using this measurement', icon: 'clipboard-list', onClick: () => (location.hash = `#/orders/new?customer=${m.customerId}&measurement=${id}`) },
      { label: 'Delete', icon: 'trash-2', tone: 'danger', onClick: async () => {
        const used = measurementUsage(id);
        if (used.length) { handleError(new Error(`This measurement is used by order ${used.map((o) => o.number).join(', ')} and cannot be deleted.`)); return; }
        if (await confirmDialog({ title: 'Delete measurement?', message: `Delete "${m.name}" from ${fmtDate(m.date)}? This cannot be undone.`, confirmText: 'Delete', tone: 'danger' })) {
          try { deleteMeasurement(id); toast('Measurement deleted'); } catch (err) { handleError(err); }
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
    ? { iconName: 'search', title: 'No matching measurements' }
    : { iconName: 'ruler', title: 'No measurements yet', text: 'Record body measurements for your customers. Each customer can have many records.', action: `<button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>New Measurement</span></button>` });
  return `<p class="muted sm mb-2">${total} record${total === 1 ? '' : 's'} · tick two or more of the same customer to compare</p>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(min(100%,420px),1fr));gap:12px">${items.map((m) => measurementCard(m, { selectable: true, showCustomer: true }).replace('measure-card"', 'measure-card" style="margin:0"')).join('')}</div>${moreButton(more)}`;
}

function templatesBody() {
  const tpls = db.getAll('measurementTemplates');
  return `<div class="cat-grid">${tpls.map((t) => {
    const used = db.getAll('clothingTypes').filter((c) => c.templateId === t.id).length;
    const records = db.getAll('measurements').filter((m) => m.templateId === t.id).length;
    return `<div class="card cat-card ${t.status === 'archived' ? 'archived' : ''}">
      <div class="row-between"><div><div class="cell-title">${esc(t.name)}</div><div class="cell-sub">${t.fields.length} fields · ${used} clothing type(s) · ${records} record(s)</div></div>${t.status === 'archived' ? badge('Archived', 'muted') : ''}</div>
      <p class="sm muted">${esc(t.fields.map((f) => f.label).join(', '))}</p>
      <div class="row mt-2">
        <button class="btn btn-sm btn-secondary" data-t-edit="${t.id}">${icon('pencil', 16)}<span>Edit</span></button>
        ${t.status === 'archived' ? `<button class="btn btn-sm btn-ghost" data-t-restore="${t.id}">${icon('archive-restore', 16)}<span>Restore</span></button>` : `<button class="btn btn-sm btn-ghost" data-t-archive="${t.id}">${icon('archive', 16)}<span>Archive</span></button>`}
        <button class="btn btn-sm btn-ghost text-danger" data-t-del="${t.id}">${icon('trash-2', 16)}<span>Delete</span></button>
      </div></div>`;
  }).join('')}</div>`;
}

export async function render(el, { refresh }) {
  const tpls = db.getAll('measurementTemplates');
  el.innerHTML = `
    ${pageHeader({
      title: 'Measurements', subtitle: 'Body measurement records and customisable templates',
      actions: state.tab === 'records'
        ? `<button class="btn btn-secondary" data-action="compare">${icon('git-compare', 18)}<span>Compare</span></button><button class="btn btn-secondary" data-action="export">${icon('file-spreadsheet', 18)}<span>CSV</span></button><button class="btn btn-primary" data-action="new">${icon('plus', 18)}<span>New Measurement</span></button>`
        : `<button class="btn btn-primary" data-action="new-tpl">${icon('plus', 18)}<span>New Template</span></button>`,
    })}
    <div class="tabs" role="tablist">
      <button class="tab ${state.tab === 'records' ? 'active' : ''}" data-tab="records" role="tab" aria-selected="${state.tab === 'records'}">Records <span class="count">${db.getAll('measurements').length}</span></button>
      <button class="tab ${state.tab === 'templates' ? 'active' : ''}" data-tab="templates" role="tab" aria-selected="${state.tab === 'templates'}">Templates <span class="count">${tpls.length}</span></button>
    </div>
    ${state.tab === 'records' ? `
      <div class="toolbar">
        <div class="search-box">${icon('search', 18)}<input type="search" id="m-q" placeholder="Search customer or measurement name" value="${esc(state.q)}" aria-label="Search measurements"></div>
        <select id="m-tpl" aria-label="Filter by template"><option value="">All templates</option>${tpls.map((t) => `<option value="${t.id}" ${state.template === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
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
      if (act === 'export') { const n = exportCSV('measurements'); toast(`Exported ${n} measurements`); }
      if (act === 'more') { state.shown += 30; bodyEl.innerHTML = recordsBody(); }
      if (act === 'compare') {
        const ids = [...el.querySelectorAll('[data-compare]:checked')].map((x) => x.dataset.compare);
        const custs = new Set(ids.map((id) => db.getById('measurements', id)?.customerId));
        if (custs.size > 1) { toast('Compare records belonging to the same customer.', { type: 'warning' }); return; }
        openCompare(ids);
      }
      return;
    }
    const te = e.target.closest('[data-t-edit]');
    if (te) return openTemplateForm(te.dataset.tEdit);
    const ta = e.target.closest('[data-t-archive]');
    if (ta) { try { db.archive('measurementTemplates', ta.dataset.tArchive); toast('Template archived'); } catch (err) { handleError(err); } return; }
    const tr = e.target.closest('[data-t-restore]');
    if (tr) { try { db.restore('measurementTemplates', tr.dataset.tRestore); toast('Template restored'); } catch (err) { handleError(err); } return; }
    const td = e.target.closest('[data-t-del]');
    if (td) {
      const t = db.getById('measurementTemplates', td.dataset.tDel);
      if (await confirmDialog({ title: 'Delete template?', message: `Delete "${t.name}"? Existing measurement records keep their own copy of the fields.`, confirmText: 'Delete', tone: 'danger' })) {
        try { deleteTemplate(t.id); toast('Template deleted'); } catch (err) { handleError(err); }
      }
    }
  });
}
