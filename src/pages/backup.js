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
        <h2 class="card-title mb-2">Full JSON Backup</h2>
        <p class="muted sm mb-4">Downloads every record (customers, measurements, templates, catalog, orders, invoices, payments, expenses and settings) as one JSON file: <code>TMS_Backup_YYYY-MM-DD_HH-mm-ss.json</code>.</p>
        <div class="status-panel mb-4" style="grid-template-columns:repeat(2,minmax(0,1fr))">
          <div><span>Last Backup Date</span><strong>${st.last ? fmtDate(st.last) : 'Never'}</strong></div>
          <div><span>Last Backup Time</span><strong>${st.last ? fmtDateTime(st.last).split(', ')[1] : '—'}</strong></div>
          <div><span>Backup Status</span><strong class="${st.level === 'danger' ? 'text-danger' : st.level === 'warning' ? 'text-warning' : st.level === 'ok' ? 'text-success' : ''}">${st.level === 'ok' ? 'Up to date' : st.level === 'none' ? 'No data yet' : st.warn ? 'Overdue' : 'Backup due'}</strong></div>
          <div><span>Method</span><strong>${esc({ download: 'Downloaded file', telegram: 'Telegram' }[db.getMeta().lastBackupMethod] || '—')}</strong></div>
        </div>
        <button class="btn btn-primary btn-block" data-action="download">${icon('download', 18)}<span>Download Backup Now</span></button>
      </div>
      <div class="card card-pad">
        <h2 class="card-title mb-2">Backup Reminder</h2>
        <p class="muted sm mb-4">The app reminds you when a backup is due. Browsers cannot reliably download files automatically in the background, so backups are always started by you.</p>
        <form id="rem-form" class="form">
          <div class="grid-2">
            <div class="field"><label class="label" for="rem">Reminder</label><select id="rem" name="reminder">${options([{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }, { value: 'manual', label: 'Manual backup only' }], s.reminder)}</select></div>
            <div class="field"><label class="label" for="warn">Warn after (days without backup)</label><input id="warn" name="warnDays" type="number" min="1" max="365" value="${esc(s.warnDays)}"></div>
          </div>
          <button class="btn btn-secondary" type="submit">${icon('save', 18)}<span>Save Reminder</span></button>
        </form>
      </div>
    </div>
    <div class="card card-pad mt-4">
      <h2 class="card-title mb-2">Data Stored on This Device</h2>
      <div class="count-grid mb-4">${counts.map(([l, n]) => `<div><strong>${number(n)}</strong>${esc(l)}</div>`).join('')}</div>
      <div class="row-between sm mb-2"><span>Browser storage used</span><span class="strong">${fmtBytes(u.used)} of ~${fmtBytes(u.quota)} (${pct}%)</span></div>
      <div class="progress ${pct > 85 ? 'danger' : pct > 65 ? 'warn' : ''}"><span style="width:${Math.max(pct, 1)}%"></span></div>
      <div class="callout callout-warning mt-4">${icon('triangle-alert', 18)}<div>
        <p><strong>Important:</strong> Data is stored in this browser's LocalStorage, which is <strong>not encrypted</strong>. It can be lost if you clear browsing data, uninstall the browser, or use private/incognito mode — and it is not shared between devices or browsers.</p>
        <p>Download a backup regularly and keep copies somewhere safe (e.g. cloud drive, USB drive, or Telegram).</p></div></div>
    </div>`;
}

function restoreTab() {
  const r = state.restore;
  if (!r) {
    return `<div class="card card-pad">
      <h2 class="card-title mb-2">Restore from JSON Backup</h2>
      <p class="muted sm mb-4">Choose a backup file. It will be checked before anything changes, and you'll see what it contains.</p>
      <label class="file-drop" id="restore-drop">${icon('file-json', 32)}<strong>Choose backup file (.json)</strong><span class="sm">or drag and drop it here</span><input type="file" id="restore-file" accept=".json,application/json"></label>
      <p class="hint mt-4">${icon('info', 14)} Telegram backups: download the JSON file from your Telegram chat first, then choose it here.</p></div>`;
  }
  const v = r.result;
  const plan = v.ok ? planMerge(v.data) : null;
  return `<div class="card card-pad">
    <div class="row-between mb-4"><h2 class="card-title">Backup File: ${esc(r.name)}</h2><button class="btn btn-ghost btn-sm" data-action="clear-restore">${icon('x', 16)}<span>Choose another file</span></button></div>
    ${v.ok ? `<div class="callout callout-success mb-4">${icon('circle-check', 18)}<p>The backup file passed validation.</p></div>` : `<div class="callout callout-danger mb-4">${icon('circle-x', 18)}<div><p><strong>This file cannot be restored:</strong></p><ul style="margin:0;padding-left:18px">${v.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div></div>`}
    ${v.warnings.length ? `<div class="callout callout-warning mb-4">${icon('triangle-alert', 18)}<div><p><strong>Warnings</strong></p><ul style="margin:0;padding-left:18px">${v.warnings.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div></div>` : ''}
    ${v.info ? `<div class="status-panel mb-4">
      <div><span>Backup Date</span><strong>${v.info.backupAt ? fmtDateTime(v.info.backupAt) : 'Unknown'}</strong></div>
      <div><span>App Version</span><strong>${esc(v.info.appVersion)}</strong></div>
      <div><span>Schema Version</span><strong>${esc(v.info.schemaVersion)}</strong></div>
      <div><span>Business</span><strong>${esc(v.info.businessName || '—')}</strong></div></div>
      <h3 class="label mb-2">Records in backup</h3>
      <div class="table-wrap mb-4"><table class="table"><thead><tr><th>Type</th><th class="r">In backup</th><th class="r">On this device</th>${plan ? '<th class="r">New</th><th class="r">Identical</th><th class="r">Conflicting</th>' : ''}</tr></thead>
      <tbody>${COLLECTIONS.map((c) => `<tr><td>${esc(collectionLabel(c))}</td><td class="r">${v.info.counts[c]}</td><td class="r">${db.getAll(c).length}</td>${plan ? `<td class="r">${plan[c].add.length}${plan[c].numberClashes ? ` <span class="cell-sub">(${plan[c].numberClashes} renumbered)</span>` : ''}</td><td class="r">${plan[c].identical}</td><td class="r ${plan[c].conflicts.length ? 'text-warning strong' : ''}">${plan[c].conflicts.length}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : ''}
    ${v.ok ? `
      <h3 class="label mb-2">Restore mode</h3>
      <div class="grid-2 mb-4">
        <label class="radio-card"><input type="radio" name="mode" value="replace" ${state.mode === 'replace' ? 'checked' : ''}><div><strong>Replace All Data</strong><span>Delete current records and use the backup exactly. Device PIN and Telegram key are kept.</span></div></label>
        <label class="radio-card"><input type="radio" name="mode" value="merge" ${state.mode === 'merge' ? 'checked' : ''}><div><strong>Merge Data</strong><span>Add records from the backup by ID. Your settings are not changed.</span></div></label>
      </div>
      ${state.mode === 'merge' ? `<div class="field mb-4"><label class="label" for="strategy">When the same record exists in both (conflicts)</label><select id="strategy">${options([{ value: 'keep', label: 'Keep my current record (never overwrite)' }, { value: 'newer', label: 'Use the backup record only if it is newer' }, { value: 'overwrite', label: 'Use the backup record' }], state.strategy)}</select></div>` : ''}
      <label class="check mb-4"><input type="checkbox" id="dl-copy" ${state.downloadCopy ? 'checked' : ''}><span>Also download a copy of my current data before restoring (recommended)</span></label>
      <p class="hint mb-4">${icon('shield', 14)} A safety snapshot of your current data is always saved on this device before restoring (see Safety Snapshots).</p>
      <button class="btn ${state.mode === 'replace' ? 'btn-danger' : 'btn-primary'}" data-action="do-restore">${icon('rotate-ccw', 18)}<span>${state.mode === 'replace' ? 'Replace All Data' : 'Merge Data'}</span></button>` : ''}
  </div>`;
}

function csvTab() {
  const imp = state.imp;
  let importHTML;
  if (!imp || !imp.headers) {
    importHTML = `<div class="field mb-4"><label class="label" for="imp-target">Import into</label><select id="imp-target">${options(Object.entries(IMPORT_TARGETS).map(([k, v]) => ({ value: k, label: v.label })), imp?.target || 'customers')}</select></div>
      <label class="file-drop" id="csv-drop">${icon('file-spreadsheet', 32)}<strong>Choose CSV file</strong><span class="sm">Comma, semicolon or tab separated. First row must be column headers.</span><input type="file" id="csv-file" accept=".csv,text/csv"></label>
      <p class="hint mt-2">${icon('info', 14)} Tip: export the current list first to get a template with the right columns.</p>`;
  } else if (imp.summary) {
    const s = imp.summary;
    importHTML = `<div class="callout ${s.failed.length ? 'callout-warning' : 'callout-success'} mb-4">${icon(s.failed.length ? 'triangle-alert' : 'circle-check', 18)}<div><p><strong>Import complete.</strong></p><p>${s.created} created · ${s.updated} updated · ${s.skipped} skipped (duplicates) · ${s.failed.length} not imported</p></div></div>
      ${s.failed.length ? `<div class="preview-table mb-4"><table class="table"><thead><tr><th>Row</th><th>Problem</th></tr></thead><tbody>${s.failed.map((f) => `<tr class="err"><td>${f.line}</td><td>${esc(f.errors.join(' · '))}</td></tr>`).join('')}</tbody></table></div>
        <button class="btn btn-secondary mb-4" data-action="err-report">${icon('download', 18)}<span>Download error report (CSV)</span></button>` : ''}
      <div><button class="btn btn-primary" data-action="imp-reset">Import another file</button></div>`;
  } else {
    const fields = IMPORT_TARGETS[imp.target].fields;
    const pv = imp.preview;
    const nNew = pv.filter((r) => r.status === 'new').length, nDup = pv.filter((r) => r.status === 'duplicate').length, nErr = pv.filter((r) => r.status === 'error').length;
    importHTML = `
      <div class="row-between mb-4"><div><strong>${esc(imp.fileName)}</strong> · ${pv.length} data rows · into <strong>${esc(IMPORT_TARGETS[imp.target].label)}</strong></div><button class="btn btn-ghost btn-sm" data-action="imp-reset">${icon('x', 16)}<span>Cancel</span></button></div>
      <h3 class="label mb-2">1. Column mapping</h3>
      <div class="map-grid mb-4">${fields.map((f) => `<div class="field"><label class="label">${esc(f.label)}${f.required ? ' <span class="req">*</span>' : ''}</label><select data-map="${f.key}">${options([{ value: '-1', label: '— Not imported —' }, ...imp.headers.map((h, i) => ({ value: String(i), label: h || `Column ${i + 1}` }))], String(imp.mapping[f.key]))}</select></div>`).join('')}</div>
      <h3 class="label mb-2">2. Preview &amp; validation</h3>
      <div class="row mb-2">${badge(`${nNew} new`, 'success')}${badge(`${nDup} duplicates`, 'warning')}${badge(`${nErr} with errors`, nErr ? 'danger' : 'muted')}</div>
      <div class="preview-table mb-4"><table class="table"><thead><tr><th>Row</th><th>Status</th>${fields.filter((f) => imp.mapping[f.key] >= 0).map((f) => `<th>${esc(f.label)}</th>`).join('')}<th>Notes</th></tr></thead>
        <tbody>${pv.slice(0, 200).map((r) => `<tr class="${r.status === 'error' ? 'err' : r.status === 'duplicate' ? 'dup' : ''}"><td>${r.line}</td><td>${badge(r.status === 'new' ? 'New' : r.status === 'duplicate' ? 'Duplicate' : 'Error', r.status === 'new' ? 'success' : r.status === 'duplicate' ? 'warning' : 'danger')}</td>${fields.filter((f) => imp.mapping[f.key] >= 0).map((f) => `<td>${esc(String(r.data[f.key] ?? ''))}</td>`).join('')}<td class="sm">${esc([...r.errors, r.duplicateOf ? `Matches ${r.duplicateOf.name}${r.duplicateOf.code ? ` (${r.duplicateOf.code})` : ''}` : '', r.data.warning || ''].filter(Boolean).join(' · '))}</td></tr>`).join('')}</tbody></table></div>
      ${pv.length > 200 ? `<p class="hint mb-4">Showing first 200 rows; all ${pv.length} rows will be processed.</p>` : ''}
      <h3 class="label mb-2">3. Duplicates</h3>
      <div class="field mb-4"><select id="dup-mode">${options([{ value: 'skip', label: 'Skip duplicates (keep existing records)' }, { value: 'update', label: 'Update existing records with CSV values' }, { value: 'new', label: 'Import duplicates as new records' }], imp.dupMode)}</select></div>
      ${nErr ? `<div class="callout callout-warning mb-4">${icon('triangle-alert', 18)}<p>${nErr} row(s) have errors and will not be imported. They will be listed in the import summary and an error report you can download — nothing is silently dropped.</p></div>` : ''}
      <button class="btn btn-primary" data-action="do-import" ${nNew + nDup ? '' : 'disabled'}>${icon('upload', 18)}<span>Import ${nNew + (imp.dupMode === 'skip' ? 0 : nDup)} row(s)</span></button>`;
  }
  return `<div class="grid-2col">
    <div class="card card-pad"><h2 class="card-title mb-2">CSV Export</h2><p class="muted sm mb-4">Excel-compatible CSV files (UTF-8 with BOM).</p>
      <div class="stack">${Object.entries(EXPORTS).map(([k, v]) => `<button class="btn btn-secondary btn-block" data-export="${k}" style="justify-content:space-between"><span class="row">${icon('file-spreadsheet', 18)}<span>${esc(v.label)}</span></span><span class="muted sm">${db.getAll(k).length} records</span></button>`).join('')}</div></div>
    <div class="card card-pad"><h2 class="card-title mb-2">CSV Import</h2><p class="muted sm mb-4">Import customers or clothing catalog items with column mapping, preview and validation.</p>${importHTML}</div>
  </div>`;
}

async function snapshotsTab() {
  let snaps = [];
  let err = '';
  try { snaps = await listSnapshots(); } catch (e) { err = e.message; }
  return `<div class="card card-pad">
    <h2 class="card-title mb-2">Safety Snapshots</h2>
    <p class="muted sm mb-4">A full copy of your data is saved automatically on this device before every restore (last 5 kept, stored in IndexedDB). Use these to undo a restore.</p>
    ${err ? `<div class="callout callout-danger">${icon('circle-alert', 18)}<p>${esc(err)}</p></div>` : snaps.length ? `<div class="list">${snaps.map((s) => `<div class="list-item"><div class="avatar" style="border-radius:12px">${icon('history', 18)}</div><div class="list-main"><div class="list-title">${esc(s.reason)}</div><div class="list-sub">${fmtDateTime(s.createdAt)} · ${fmtBytes(s.size)}</div></div>
      <div class="row" style="flex-wrap:nowrap"><button class="btn btn-sm btn-secondary" data-snap-dl="${s.id}">${icon('download', 16)}<span>Download</span></button><button class="btn btn-sm btn-secondary" data-snap-restore="${s.id}">${icon('rotate-ccw', 16)}<span>Restore</span></button><button class="icon-btn sm danger" data-snap-del="${s.id}" aria-label="Delete snapshot">${icon('trash-2', 16)}</button></div></div>`).join('')}</div>`
      : `<p class="muted">No snapshots yet.</p>`}
  </div>`;
}

export async function render(el, ctx) {
  if (ctx.query.tab && TABS.some((t) => t[0] === ctx.query.tab)) state.tab = ctx.query.tab;
  let content;
  if (state.tab === 'backup') content = backupTab();
  else if (state.tab === 'restore') content = restoreTab();
  else if (state.tab === 'csv') content = csvTab();
  else if (state.tab === 'telegram') content = telegramPanelHTML();
  else content = await snapshotsTab();

  el.innerHTML = `
    ${pageHeader({ title: 'Backup & Restore', subtitle: 'Protect your data — it lives only in this browser' })}
    <div class="tabs" role="tablist">${TABS.map(([k, l, ic]) => `<button class="tab ${state.tab === k ? 'active' : ''}" data-tab="${k}" role="tab" aria-selected="${state.tab === k}">${icon(ic, 16)}${l}</button>`).join('')}</div>
    <div id="bk-body">${content}</div>`;

  const refresh = () => { ctx.setQuery({ tab: state.tab }); ctx.refresh(); };
  if (state.tab === 'telegram') bindTelegramPanel(el, refresh);

  // Reminder form
  el.querySelector('#rem-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    try { db.updateSettings({ backup: { reminder: d.reminder, warnDays: Math.max(1, Number(d.warnDays) || 7) } }); toast('Reminder saved'); refresh(); } catch (err) { handleError(err); }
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
      if (file.size > 50 * 1024 * 1024) throw new Error('This file is too large to be a valid backup.');
      let text = await readFileText(file);
      let obj;
      try { obj = JSON.parse(text); } catch { throw new Error('The file is not valid JSON. Choose a .json backup created by this app.'); }
      state.restore = { name: file.name, result: validateBackup(obj) };
      refresh();
    } catch (err) { handleError(err); }
  });
  bindDrop('#csv-drop', '#csv-file', async (file) => {
    try {
      const target = el.querySelector('#imp-target').value;
      const { headers, rows } = readCSV(await readFileText(file));
      if (!rows.length) throw new Error('The CSV has a header row but no data rows.');
      if (rows.length > 20000) throw new Error('Please import at most 20,000 rows at a time.');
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
    if (exp) { const n = exportCSV(exp.dataset.export); toast(`Exported ${n} ${EXPORTS[exp.dataset.export].label.toLowerCase()}`); return; }

    const sdl = e.target.closest('[data-snap-dl]');
    if (sdl) { const s = await getSnapshot(sdl.dataset.snapDl); download(new Blob([s.json], { type: 'application/json' }), `TMS_Snapshot_${fileStamp(new Date(s.createdAt))}.json`); return; }
    const sdel = e.target.closest('[data-snap-del]');
    if (sdel) { if (await confirmDialog({ title: 'Delete snapshot?', message: 'This safety copy will be removed from this device.', confirmText: 'Delete', tone: 'danger' })) { await deleteSnapshot(sdel.dataset.snapDel); refresh(); } return; }
    const sres = e.target.closest('[data-snap-restore]');
    if (sres) {
      const s = await getSnapshot(sres.dataset.snapRestore);
      const v = validateBackup(JSON.parse(s.json));
      if (!v.ok) { handleError(new Error('This snapshot could not be validated: ' + v.errors[0])); return; }
      if (await confirmDialog({ title: 'Restore this snapshot?', message: `Replace all current data with the snapshot from ${fmtDateTime(s.createdAt)}? A new safety snapshot of the current data is taken first.`, confirmText: 'Restore', tone: 'danger' })) {
        try { await restoreReplace(v.data, { downloadCopy: false }); toast('Snapshot restored'); refresh(); } catch (err) { handleError(err); }
      }
      return;
    }

    const a = e.target.closest('[data-action]');
    if (!a) return;
    try {
      switch (a.dataset.action) {
        case 'download': { const r = downloadBackup(); toast(`Backup downloaded (${fmtBytes(r.size)})`); refresh(); break; }
        case 'clear-restore': state.restore = null; refresh(); break;
        case 'do-restore': {
          const v = state.restore.result;
          const replace = state.mode === 'replace';
          const ok = await confirmDialog({
            title: replace ? 'Replace all data?' : 'Merge backup data?',
            message: replace
              ? `All current records on this device will be replaced by the ${Object.values(v.info.counts).reduce((x, y) => x + y, 0)} records in the backup. A safety snapshot is saved first.`
              : 'Records from the backup will be added by ID. Conflicts are handled as you selected. A safety snapshot is saved first.',
            confirmText: replace ? 'Replace All Data' : 'Merge Data', tone: replace ? 'danger' : 'primary',
          });
          if (!ok) return;
          if (replace) {
            await restoreReplace(v.data, { downloadCopy: state.downloadCopy });
            toast('Data restored from backup');
          } else {
            const s = await restoreMerge(v.data, state.strategy, { downloadCopy: state.downloadCopy });
            toast(`Merge complete: ${s.added} added, ${s.updated} updated, ${s.skipped} unchanged${s.renumbered.length ? `, ${s.renumbered.length} renumbered` : ''}`, { duration: 8000 });
          }
          state.restore = null;
          refresh();
          break;
        }
        case 'imp-reset': state.imp = null; refresh(); break;
        case 'do-import': {
          const imp = state.imp;
          imp.summary = runImport(imp.target, imp.preview, imp.dupMode);
          toast(`Imported: ${imp.summary.created} created, ${imp.summary.updated} updated`);
          refresh();
          break;
        }
        case 'err-report': downloadErrorReport(state.imp.target, state.imp.summary.failed); break;
      }
    } catch (err) { handleError(err); }
  });
}
