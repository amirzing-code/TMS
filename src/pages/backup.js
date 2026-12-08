import * as db from '../services/storage.js';
import { COLLECTIONS } from '../services/storage.js';
import { pageHeader, toast, handleError, confirmDialog, options, badge } from '../components/ui.js';
import { telegramPanelHTML, bindTelegramPanel } from '../components/telegram-panel.js';
import { icon } from '../utils/icons.js';
import { esc, fmtDateTime, fmtBytes, fmtDate, number } from '../utils/format.js';
import { readFileText, download } from '../utils/dom.js';
import { downloadBackup, validateBackup, planMerge, restoreReplace, restoreMerge, backupStatus, collectionLabel } from '../services/backup.js';
import { listSnapshots, getSnapshot, deleteSnapshot } from '../services/idb.js';
import { EXPORTS, exportCSV, IMPORT_TARGETS, readCSV, autoMap, previewImport, runImport, downloadErrorReport } from '../services/import-export.js';
import { fileStamp } from '../utils/date.js';
import { t, td, getLang } from '../i18n/i18n.js';

/** Same English text, different Malay wording depending on context (e.g. 'Duplicate' = row status, not the action). */
const tCtx = (en, key) => (getLang() === 'en' ? en : t(key));

// Page manages its own refreshes (file previews must survive background changes).
export const autoRefresh = false;

const state = { tab: 'backup', restore: null, mode: 'replace', strategy: 'keep', downloadCopy: true, imp: null };

const TABS = [
  ['backup', 'Backup', 'download'], ['restore', 'Restore', 'upload'], ['csv', 'CSV Import / Export', 'file-spreadsheet'],
  ['telegram', 'Telegram', 'send'], ['snapshots', 'Safety Snapshots', 'history'],
];

function backupTab() {
  const st = backupStatus();
  const s = db.getSettings().backup;
  const u = db.usage();
  const pct = Math.min(100, Math.round(u.ratio * 100));
  const counts = COLLECTIONS.map((c) => [collectionLabel(c), db.getAll(c).length]);
  return `
    <div class="grid-2col">
      <div class="card card-pad">
        <h2 class="card-title mb-2">${t('Full JSON Backup')}</h2>
        <p class="muted sm mb-4">${t('Downloads every record (customers, measurements, templates, catalog, orders, invoices, payments, expenses and settings) as one JSON file: {file}.', { file: '<code>TMS_Backup_YYYY-MM-DD_HH-mm-ss.json</code>' })}</p>
        <div class="status-panel mb-4" style="grid-template-columns:repeat(2,minmax(0,1fr))">
          <div><span>${t('Last Backup Date')}</span><strong>${st.last ? fmtDate(st.last) : t('Never')}</strong></div>
          <div><span>${t('Last Backup Time')}</span><strong>${st.last ? fmtDateTime(st.last).split(', ')[1] : '—'}</strong></div>
          <div><span>${t('Backup Status')}</span><strong class="${st.level === 'danger' ? 'text-danger' : st.level === 'warning' ? 'text-warning' : st.level === 'ok' ? 'text-success' : ''}">${st.level === 'ok' ? t('Up to date') : st.level === 'none' ? t('No data yet') : st.warn ? t('Overdue') : t('Backup due')}</strong></div>
          <div><span>${t('Method')}</span><strong>${esc({ download: t('Downloaded file'), telegram: 'Telegram' }[db.getMeta().lastBackupMethod] || '—')}</strong></div>
        </div>
        <button class="btn btn-primary btn-block" data-action="download">${icon('download', 18)}<span>${t('Download Backup Now')}</span></button>
      </div>
      <div class="card card-pad">
        <h2 class="card-title mb-2">${t('Backup Reminder')}</h2>
        <p class="muted sm mb-4">${t('The app reminds you when a backup is due. Browsers cannot reliably download files automatically in the background, so backups are always started by you.')}</p>
        <form id="rem-form" class="form">
          <div class="grid-2">
            <div class="field"><label class="label" for="rem">${t('Reminder')}</label><select id="rem" name="reminder">${options([{ value: 'daily', label: t('Daily') }, { value: 'weekly', label: t('Weekly') }, { value: 'monthly', label: t('Monthly') }, { value: 'manual', label: t('Manual backup only') }], s.reminder)}</select></div>
            <div class="field"><label class="label" for="warn">${t('Warn after (days without backup)')}</label><input id="warn" name="warnDays" type="number" min="1" max="365" value="${esc(s.warnDays)}"></div>
          </div>
          <button class="btn btn-secondary" type="submit">${icon('save', 18)}<span>${t('Save Reminder')}</span></button>
        </form>
      </div>
    </div>
    <div class="card card-pad mt-4">
      <h2 class="card-title mb-2">${t('Data Stored on This Device')}</h2>
      <div class="count-grid mb-4">${counts.map(([l, n]) => `<div><strong>${number(n)}</strong>${esc(l)}</div>`).join('')}</div>
      <div class="row-between sm mb-2"><span>${t('Browser storage used')}</span><span class="strong">${t('{used} of ~{quota} ({pct}%)', { used: fmtBytes(u.used), quota: fmtBytes(u.quota), pct })}</span></div>
      <div class="progress ${pct > 85 ? 'danger' : pct > 65 ? 'warn' : ''}"><span style="width:${Math.max(pct, 1)}%"></span></div>
      <div class="callout callout-warning mt-4">${icon('triangle-alert', 18)}<div>
        <p>${t('<strong>Important:</strong> Data is stored in this browser\'s LocalStorage, which is <strong>not encrypted</strong>. It can be lost if you clear browsing data, uninstall the browser, or use private/incognito mode — and it is not shared between devices or browsers.')}</p>
        <p>${t('Download a backup regularly and keep copies somewhere safe (e.g. cloud drive, USB drive, or Telegram).')}</p></div></div>
    </div>`;
}

function restoreTab() {
  const r = state.restore;
  if (!r) {
    return `<div class="card card-pad">
      <h2 class="card-title mb-2">${t('Restore from JSON Backup')}</h2>
      <p class="muted sm mb-4">${t('Choose a backup file. It will be checked before anything changes, and you\'ll see what it contains.')}</p>
      <label class="file-drop" id="restore-drop">${icon('file-json', 32)}<strong>${t('Choose backup file (.json)')}</strong><span class="sm">${t('or drag and drop it here')}</span><input type="file" id="restore-file" accept=".json,application/json"></label>
      <p class="hint mt-4">${icon('info', 14)} ${t('Telegram backups: download the JSON file from your Telegram chat first, then choose it here.')}</p></div>`;
  }
  const v = r.result;
  const plan = v.ok ? planMerge(v.data) : null;
  return `<div class="card card-pad">
    <div class="row-between mb-4"><h2 class="card-title">${t('Backup File: {name}', { name: esc(r.name) })}</h2><button class="btn btn-ghost btn-sm" data-action="clear-restore">${icon('x', 16)}<span>${t('Choose another file')}</span></button></div>
    ${v.ok ? `<div class="callout callout-success mb-4">${icon('circle-check', 18)}<p>${t('The backup file passed validation.')}</p></div>` : `<div class="callout callout-danger mb-4">${icon('circle-x', 18)}<div><p><strong>${t('This file cannot be restored:')}</strong></p><ul style="margin:0;padding-left:18px">${v.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div></div>`}
    ${v.warnings.length ? `<div class="callout callout-warning mb-4">${icon('triangle-alert', 18)}<div><p><strong>${t('Warnings')}</strong></p><ul style="margin:0;padding-left:18px">${v.warnings.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div></div>` : ''}
    ${v.info ? `<div class="status-panel mb-4">
      <div><span>${t('Backup Date')}</span><strong>${v.info.backupAt ? fmtDateTime(v.info.backupAt) : t('Unknown')}</strong></div>
      <div><span>${t('App Version')}</span><strong>${esc(v.info.appVersion)}</strong></div>
      <div><span>${t('Schema Version')}</span><strong>${esc(v.info.schemaVersion)}</strong></div>
      <div><span>${t('Business')}</span><strong>${esc(v.info.businessName || '—')}</strong></div></div>
      <h3 class="label mb-2">${t('Records in backup')}</h3>
      <div class="table-wrap mb-4"><table class="table"><thead><tr><th>${t('Type')}</th><th class="r">${t('In backup')}</th><th class="r">${t('On this device')}</th>${plan ? `<th class="r">${t('New')}</th><th class="r">${t('Identical')}</th><th class="r">${t('Conflicting')}</th>` : ''}</tr></thead>
      <tbody>${COLLECTIONS.map((c) => `<tr><td>${esc(collectionLabel(c))}</td><td class="r">${v.info.counts[c]}</td><td class="r">${db.getAll(c).length}</td>${plan ? `<td class="r">${plan[c].add.length}${plan[c].numberClashes ? ` <span class="cell-sub">(${t('{n} renumbered', { n: plan[c].numberClashes })})</span>` : ''}</td><td class="r">${plan[c].identical}</td><td class="r ${plan[c].conflicts.length ? 'text-warning strong' : ''}">${plan[c].conflicts.length}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : ''}
    ${v.ok ? `
      <h3 class="label mb-2">${t('Restore mode')}</h3>
      <div class="grid-2 mb-4">
        <label class="radio-card"><input type="radio" name="mode" value="replace" ${state.mode === 'replace' ? 'checked' : ''}><div><strong>${t('Replace All Data')}</strong><span>${t('Delete current records and use the backup exactly. Device PIN and Telegram key are kept.')}</span></div></label>
        <label class="radio-card"><input type="radio" name="mode" value="merge" ${state.mode === 'merge' ? 'checked' : ''}><div><strong>${t('Merge Data')}</strong><span>${t('Add records from the backup by ID. Your settings are not changed.')}</span></div></label>
      </div>
      ${state.mode === 'merge' ? `<div class="field mb-4"><label class="label" for="strategy">${t('When the same record exists in both (conflicts)')}</label><select id="strategy">${options([{ value: 'keep', label: t('Keep my current record (never overwrite)') }, { value: 'newer', label: t('Use the backup record only if it is newer') }, { value: 'overwrite', label: t('Use the backup record') }], state.strategy)}</select></div>` : ''}
      <label class="check mb-4"><input type="checkbox" id="dl-copy" ${state.downloadCopy ? 'checked' : ''}><span>${t('Also download a copy of my current data before restoring (recommended)')}</span></label>
      <p class="hint mb-4">${icon('shield', 14)} ${t('A safety snapshot of your current data is always saved on this device before restoring (see Safety Snapshots).')}</p>
      <button class="btn ${state.mode === 'replace' ? 'btn-danger' : 'btn-primary'}" data-action="do-restore">${icon('rotate-ccw', 18)}<span>${state.mode === 'replace' ? t('Replace All Data') : t('Merge Data')}</span></button>` : ''}
  </div>`;
}

function csvTab() {
  const imp = state.imp;
  let importHTML;
  if (!imp || !imp.headers) {
    importHTML = `<div class="field mb-4"><label class="label" for="imp-target">${t('Import into')}</label><select id="imp-target">${options(Object.entries(IMPORT_TARGETS).map(([k, v]) => ({ value: k, label: t(v.label) })), imp?.target || 'customers')}</select></div>
      <label class="file-drop" id="csv-drop">${icon('file-spreadsheet', 32)}<strong>${t('Choose CSV file')}</strong><span class="sm">${t('Comma, semicolon or tab separated. First row must be column headers.')}</span><input type="file" id="csv-file" accept=".csv,text/csv"></label>
      <p class="hint mt-2">${icon('info', 14)} ${t('Tip: export the current list first to get a template with the right columns.')}</p>`;
  } else if (imp.summary) {
    const s = imp.summary;
    importHTML = `<div class="callout ${s.failed.length ? 'callout-warning' : 'callout-success'} mb-4">${icon(s.failed.length ? 'triangle-alert' : 'circle-check', 18)}<div><p><strong>${t('Import complete.')}</strong></p><p>${t('{created} created · {updated} updated · {skipped} skipped (duplicates) · {failed} not imported', { created: s.created, updated: s.updated, skipped: s.skipped, failed: s.failed.length })}</p></div></div>
      ${s.failed.length ? `<div class="preview-table mb-4"><table class="table"><thead><tr><th>${t('Row')}</th><th>${t('Problem')}</th></tr></thead><tbody>${s.failed.map((f) => `<tr class="err"><td>${f.line}</td><td>${esc(f.errors.join(' · '))}</td></tr>`).join('')}</tbody></table></div>
        <button class="btn btn-secondary mb-4" data-action="err-report">${icon('download', 18)}<span>${t('Download error report (CSV)')}</span></button>` : ''}
      <div><button class="btn btn-primary" data-action="imp-reset">${t('Import another file')}</button></div>`;
  } else {
    const fields = IMPORT_TARGETS[imp.target].fields;
    const pv = imp.preview;
    const nNew = pv.filter((r) => r.status === 'new').length, nDup = pv.filter((r) => r.status === 'duplicate').length, nErr = pv.filter((r) => r.status === 'error').length;
    importHTML = `
      <div class="row-between mb-4"><div>${t('{file} · {n} data rows · into {target}', { file: `<strong>${esc(imp.fileName)}</strong>`, n: pv.length, target: `<strong>${esc(t(IMPORT_TARGETS[imp.target].label))}</strong>` })}</div><button class="btn btn-ghost btn-sm" data-action="imp-reset">${icon('x', 16)}<span>${t('Cancel')}</span></button></div>
      <h3 class="label mb-2">${t('1. Column mapping')}</h3>
      <div class="map-grid mb-4">${fields.map((f) => `<div class="field"><label class="label">${esc(t(f.label))}${f.required ? ' <span class="req">*</span>' : ''}</label><select data-map="${f.key}">${options([{ value: '-1', label: t('— Not imported —') }, ...imp.headers.map((h, i) => ({ value: String(i), label: h || t('Column {n}', { n: i + 1 }) }))], String(imp.mapping[f.key]))}</select></div>`).join('')}</div>
      <h3 class="label mb-2">${t('2. Preview &amp; validation')}</h3>
      <div class="row mb-2">${badge(t('{n} new', { n: nNew }), 'success')}${badge(t('{n} duplicates', { n: nDup }), 'warning')}${badge(t('{n} with errors', { n: nErr }), nErr ? 'danger' : 'muted')}</div>
      <div class="preview-table mb-4"><table class="table"><thead><tr><th>${t('Row')}</th><th>${t('Status')}</th>${fields.filter((f) => imp.mapping[f.key] >= 0).map((f) => `<th>${esc(t(f.label))}</th>`).join('')}<th>${t('Notes')}</th></tr></thead>
        <tbody>${pv.slice(0, 200).map((r) => `<tr class="${r.status === 'error' ? 'err' : r.status === 'duplicate' ? 'dup' : ''}"><td>${r.line}</td><td>${badge(r.status === 'new' ? t('New') : r.status === 'duplicate' ? tCtx('Duplicate', 'Duplicate (CSV import row)') : t('Error'), r.status === 'new' ? 'success' : r.status === 'duplicate' ? 'warning' : 'danger')}</td>${fields.filter((f) => imp.mapping[f.key] >= 0).map((f) => `<td>${esc(String(r.data[f.key] ?? ''))}</td>`).join('')}<td class="sm">${esc([...r.errors, r.duplicateOf ? (r.duplicateOf.code ? t('Matches {name} ({code})', { name: r.duplicateOf.name, code: r.duplicateOf.code }) : t('Matches {name}', { name: r.duplicateOf.name })) : '', r.data.warning || ''].filter(Boolean).join(' · '))}</td></tr>`).join('')}</tbody></table></div>
      ${pv.length > 200 ? `<p class="hint mb-4">${t('Showing first 200 rows; all {n} rows will be processed.', { n: pv.length })}</p>` : ''}
      <h3 class="label mb-2">${t('3. Duplicates')}</h3>
      <div class="field mb-4"><select id="dup-mode">${options([{ value: 'skip', label: t('Skip duplicates (keep existing records)') }, { value: 'update', label: t('Update existing records with CSV values') }, { value: 'new', label: t('Import duplicates as new records') }], imp.dupMode)}</select></div>
      ${nErr ? `<div class="callout callout-warning mb-4">${icon('triangle-alert', 18)}<p>${t('{n} row(s) have errors and will not be imported. They will be listed in the import summary and an error report you can download — nothing is silently dropped.', { n: nErr })}</p></div>` : ''}
      <button class="btn btn-primary" data-action="do-import" ${nNew + nDup ? '' : 'disabled'}>${icon('upload', 18)}<span>${t('Import {n} row(s)', { n: nNew + (imp.dupMode === 'skip' ? 0 : nDup) })}</span></button>`;
  }
  return `<div class="grid-2col">
    <div class="card card-pad"><h2 class="card-title mb-2">${t('CSV Export')}</h2><p class="muted sm mb-4">${t('Excel-compatible CSV files (UTF-8 with BOM).')}</p>
      <div class="stack">${Object.entries(EXPORTS).map(([k, v]) => `<button class="btn btn-secondary btn-block" data-export="${k}" style="justify-content:space-between"><span class="row">${icon('file-spreadsheet', 18)}<span>${esc(t(v.label))}</span></span><span class="muted sm">${t('{n} records', { n: db.getAll(k).length })}</span></button>`).join('')}</div></div>
    <div class="card card-pad"><h2 class="card-title mb-2">${t('CSV Import')}</h2><p class="muted sm mb-4">${t('Import customers or clothing catalog items with column mapping, preview and validation.')}</p>${importHTML}</div>
  </div>`;
}

async function snapshotsTab() {
  let snaps = [];
  let err = '';
  try { snaps = await listSnapshots(); } catch (e) { err = e.message; }
  return `<div class="card card-pad">
    <h2 class="card-title mb-2">${t('Safety Snapshots')}</h2>
    <p class="muted sm mb-4">${t('A full copy of your data is saved automatically on this device before every restore (last 5 kept, stored in IndexedDB). Use these to undo a restore.')}</p>
    ${err ? `<div class="callout callout-danger">${icon('circle-alert', 18)}<p>${esc(err)}</p></div>` : snaps.length ? `<div class="list">${snaps.map((s) => `<div class="list-item"><div class="avatar" style="border-radius:12px">${icon('history', 18)}</div><div class="list-main"><div class="list-title">${esc(td(s.reason))}</div><div class="list-sub">${fmtDateTime(s.createdAt)} · ${fmtBytes(s.size)}</div></div>
      <div class="row" style="flex-wrap:nowrap"><button class="btn btn-sm btn-secondary" data-snap-dl="${s.id}">${icon('download', 16)}<span>${t('Download')}</span></button><button class="btn btn-sm btn-secondary" data-snap-restore="${s.id}">${icon('rotate-ccw', 16)}<span>${t('Restore')}</span></button><button class="icon-btn sm danger" data-snap-del="${s.id}" aria-label="${t('Delete snapshot')}">${icon('trash-2', 16)}</button></div></div>`).join('')}</div>`
      : `<p class="muted">${t('No snapshots yet.')}</p>`}
  </div>`;
}

export async function render(el, ctx) {
  if (ctx.query.tab && TABS.some((x) => x[0] === ctx.query.tab)) state.tab = ctx.query.tab;
  let content;
  if (state.tab === 'backup') content = backupTab();
  else if (state.tab === 'restore') content = restoreTab();
  else if (state.tab === 'csv') content = csvTab();
  else if (state.tab === 'telegram') content = telegramPanelHTML();
  else content = await snapshotsTab();

  el.innerHTML = `
    ${pageHeader({ title: esc(t('Backup & Restore')), subtitle: t('Protect your data — it lives only in this browser') })}
    <div class="tabs" role="tablist">${TABS.map(([k, l, ic]) => `<button class="tab ${state.tab === k ? 'active' : ''}" data-tab="${k}" role="tab" aria-selected="${state.tab === k}">${icon(ic, 16)}${t(l)}</button>`).join('')}</div>
    <div id="bk-body">${content}</div>`;

  const refresh = () => { ctx.setQuery({ tab: state.tab }); ctx.refresh(); };
  if (state.tab === 'telegram') bindTelegramPanel(el, refresh);

  // Reminder form
  el.querySelector('#rem-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    try { db.updateSettings({ backup: { reminder: d.reminder, warnDays: Math.max(1, Number(d.warnDays) || 7) } }); toast(t('Reminder saved')); refresh(); } catch (err) { handleError(err); }
  });

  // File inputs (restore + CSV)
  const bindDrop = (dropId, inputId, handler) => {
    const drop = el.querySelector(dropId);
    const input = el.querySelector(inputId);
    if (!drop) return;
    input.addEventListener('change', () => input.files[0] && handler(input.files[0]));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('drag'); if (e.dataTransfer.files[0]) handler(e.dataTransfer.files[0]); });
  };
  bindDrop('#restore-drop', '#restore-file', async (file) => {
    try {
      if (file.size > 50 * 1024 * 1024) throw new Error(t('This file is too large to be a valid backup.'));
      let text = await readFileText(file);
      let obj;
      try { obj = JSON.parse(text); } catch { throw new Error(t('The file is not valid JSON. Choose a .json backup created by this app.')); }
      state.restore = { name: file.name, result: validateBackup(obj) };
      refresh();
    } catch (err) { handleError(err); }
  });
  bindDrop('#csv-drop', '#csv-file', async (file) => {
    try {
      const target = el.querySelector('#imp-target').value;
      const { headers, rows } = readCSV(await readFileText(file));
      if (!rows.length) throw new Error(t('The CSV has a header row but no data rows.'));
      if (rows.length > 20000) throw new Error(t('Please import at most 20,000 rows at a time.'));
      const mapping = autoMap(target, headers);
      state.imp = { target, fileName: file.name, headers, rows, mapping, dupMode: 'skip', preview: previewImport(target, rows, mapping) };
      refresh();
    } catch (err) { handleError(err); }
  });

  el.addEventListener('change', (e) => {
    if (e.target.name === 'mode') { state.mode = e.target.value; refresh(); }
    if (e.target.id === 'strategy') state.strategy = e.target.value;
    if (e.target.id === 'dl-copy') state.downloadCopy = e.target.checked;
    if (e.target.id === 'dup-mode') { state.imp.dupMode = e.target.value; refresh(); }
    if (e.target.id === 'imp-target' && state.imp) state.imp.target = e.target.value;
    if (e.target.dataset.map) {
      state.imp.mapping[e.target.dataset.map] = Number(e.target.value);
      state.imp.preview = previewImport(state.imp.target, state.imp.rows, state.imp.mapping);
      refresh();
    }
  });

  el.addEventListener('click', async (e) => {
    const tab = e.target.closest('[data-tab]');
    if (tab) { state.tab = tab.dataset.tab; refresh(); return; }
    const exp = e.target.closest('[data-export]');
    if (exp) { const n = exportCSV(exp.dataset.export); toast(t('Exported {n} {what}', { n, what: t(EXPORTS[exp.dataset.export].label).toLowerCase() })); return; }

    const sdl = e.target.closest('[data-snap-dl]');
    if (sdl) { const s = await getSnapshot(sdl.dataset.snapDl); download(new Blob([s.json], { type: 'application/json' }), `TMS_Snapshot_${fileStamp(new Date(s.createdAt))}.json`); return; }
    const sdel = e.target.closest('[data-snap-del]');
    if (sdel) { if (await confirmDialog({ title: t('Delete snapshot?'), message: t('This safety copy will be removed from this device.'), confirmText: t('Delete'), tone: 'danger' })) { await deleteSnapshot(sdel.dataset.snapDel); refresh(); } return; }
    const sres = e.target.closest('[data-snap-restore]');
    if (sres) {
      const s = await getSnapshot(sres.dataset.snapRestore);
      const v = validateBackup(JSON.parse(s.json));
      if (!v.ok) { handleError(new Error(t('This snapshot could not be validated: {error}', { error: v.errors[0] }))); return; }
      if (await confirmDialog({ title: t('Restore this snapshot?'), message: t('Replace all current data with the snapshot from {date}? A new safety snapshot of the current data is taken first.', { date: fmtDateTime(s.createdAt) }), confirmText: t('Restore'), tone: 'danger' })) {
        try { await restoreReplace(v.data, { downloadCopy: false }); toast(t('Snapshot restored')); refresh(); } catch (err) { handleError(err); }
      }
      return;
    }

    const a = e.target.closest('[data-action]');
    if (!a) return;
    try {
      switch (a.dataset.action) {
        case 'download': { const r = downloadBackup(); toast(t('Backup downloaded ({size})', { size: fmtBytes(r.size) })); refresh(); break; }
        case 'clear-restore': state.restore = null; refresh(); break;
        case 'do-restore': {
          const v = state.restore.result;
          const replace = state.mode === 'replace';
          const ok = await confirmDialog({
            title: replace ? t('Replace all data?') : t('Merge backup data?'),
            message: replace
              ? t('All current records on this device will be replaced by the {n} records in the backup. A safety snapshot is saved first.', { n: Object.values(v.info.counts).reduce((x, y) => x + y, 0) })
              : t('Records from the backup will be added by ID. Conflicts are handled as you selected. A safety snapshot is saved first.'),
            confirmText: replace ? t('Replace All Data') : t('Merge Data'), tone: replace ? 'danger' : 'primary',
          });
          if (!ok) return;
          if (replace) {
            await restoreReplace(v.data, { downloadCopy: state.downloadCopy });
            toast(t('Data restored from backup'));
          } else {
            const s = await restoreMerge(v.data, state.strategy, { downloadCopy: state.downloadCopy });
            toast(s.renumbered.length ? t('Merge complete: {added} added, {updated} updated, {skipped} unchanged, {renumbered} renumbered', { added: s.added, updated: s.updated, skipped: s.skipped, renumbered: s.renumbered.length }) : t('Merge complete: {added} added, {updated} updated, {skipped} unchanged', { added: s.added, updated: s.updated, skipped: s.skipped }), { duration: 8000 });
          }
          state.restore = null;
          refresh();
          break;
        }
        case 'imp-reset': state.imp = null; refresh(); break;
        case 'do-import': {
          const imp = state.imp;
          imp.summary = runImport(imp.target, imp.preview, imp.dupMode);
          toast(t('Imported: {created} created, {updated} updated', { created: imp.summary.created, updated: imp.summary.updated }));
          refresh();
          break;
        }
        case 'err-report': downloadErrorReport(state.imp.target, state.imp.summary.failed); break;
      }
    } catch (err) { handleError(err); }
  });
}
