import * as db from '../services/storage.js';
import { pageHeader, emptyState, toast, options } from '../components/ui.js';
import { comboHTML, bindCombo, customerSource, customerLabel } from '../components/combo.js';
import { renderChart } from '../components/charts.js';
import { printDoc, exportPdf } from '../components/print.js';
import { reportDoc } from '../services/documents.js';
import { REPORTS, REPORT_FILTERS, runReport } from '../services/report.js';
import { exportRowsCSV } from '../services/import-export.js';
import { ORDER_STATUSES } from '../services/seed.js';
import { PAY_STATUS } from '../components/badges.js';
import { icon } from '../utils/icons.js';
import { esc, money, fmtDate } from '../utils/format.js';
import { today, startOfMonth, endOfMonth, addDays, parseDate, toISODate } from '../utils/date.js';
import { t, td } from '../i18n/i18n.js';

const day = today();
const PRESETS = {
  this_month: () => [startOfMonth(day), endOfMonth(day)],
  last_month: () => { const d = parseDate(startOfMonth(day)); d.setMonth(d.getMonth() - 1); const s = toISODate(d); return [s, endOfMonth(s)]; },
  last_30: () => [addDays(day, -29), day],
  this_year: () => [`${day.slice(0, 4)}-01-01`, `${day.slice(0, 4)}-12-31`],
  last_year: () => { const y = Number(day.slice(0, 4)) - 1; return [`${y}-01-01`, `${y}-12-31`]; },
  all: () => ['', ''],
  custom: null,
};
const PRESET_LABELS = { this_month: 'This month', last_month: 'Last month', last_30: 'Last 30 days', this_year: 'This year', last_year: 'Last year', all: 'All time', custom: 'Custom range' };
const DEFAULT_PRESET = { daily: 'this_month', monthly: 'this_year', yearly: 'all', outstanding: 'all', production: 'all' };

const state = { report: 'monthly', preset: 'this_year', from: '', to: '', customerId: '', clothingTypeId: '', orderStatus: '', paymentStatus: '' };
const COUNT_CHARTS = ['orders', 'production'];

function cellValue(col, row) {
  const v = col.value(row);
  return col.money ? money(v) : v;
}

export async function render(el, { query, setQuery, refresh }) {
  if (query.r && REPORTS.some((r) => r.key === query.r) && query.r !== state.report) {
    state.report = query.r;
    state.preset = DEFAULT_PRESET[state.report] || 'this_month';
  }
  if (state.preset !== 'custom') [state.from, state.to] = PRESETS[state.preset]();
  const filters = REPORT_FILTERS[state.report];
  const res = runReport(state.report, state);
  const meta = REPORTS.find((r) => r.key === state.report);
  const period = state.from || state.to ? `${state.from ? fmtDate(state.from) : t('Start')} – ${state.to ? fmtDate(state.to) : t('Today')}` : t('All time');
  const showTotals = res.totalsRow && res.rows.length;
  const title = t(meta.label);

  el.innerHTML = `
    ${pageHeader({ title: t('Reports'), subtitle: t('Business reports calculated from your actual records'), actions: `<button class="btn btn-secondary" data-action="csv">${icon('file-spreadsheet', 18)}<span>CSV</span></button><button class="btn btn-secondary" data-action="pdf">${icon('file-down', 18)}<span>PDF</span></button><button class="btn btn-primary" data-action="print">${icon('printer', 18)}<span>${t('Print')}</span></button>` })}
    <div class="chips" role="tablist">${REPORTS.map((r) => `<button class="chip ${state.report === r.key ? 'active' : ''}" data-report="${r.key}" role="tab" aria-selected="${state.report === r.key}">${esc(t(r.label))}</button>`).join('')}</div>
    <div class="card card-pad mb-4 no-print">
      <div class="grid-3">
        <div class="field"><label class="label" for="r-preset">${t('Period')}</label><select id="r-preset">${options(Object.keys(PRESETS).map((k) => ({ value: k, label: t(PRESET_LABELS[k]) })), state.preset)}</select></div>
        <div class="field"><label class="label" for="r-from">${t('From')}</label><input type="date" id="r-from" value="${state.from}"></div>
        <div class="field"><label class="label" for="r-to">${t('To')}</label><input type="date" id="r-to" value="${state.to}"></div>
        ${filters.includes('customer') ? `<div>${comboHTML({ name: 'customerId', value: state.customerId, label: t('Customer'), placeholder: t('All customers') })}</div>` : ''}
        ${filters.includes('clothing') ? `<div class="field"><label class="label" for="r-ct">${t('Clothing Type')}</label><select id="r-ct">${options([{ value: '', label: t('All clothing types') }, ...db.getAll('clothingTypes').map((c) => ({ value: c.id, label: td(c.name) }))], state.clothingTypeId)}</select></div>` : ''}
        ${filters.includes('status') ? `<div class="field"><label class="label" for="r-st">${t('Order Status')}</label><select id="r-st">${options([{ value: '', label: t('All statuses') }, ...ORDER_STATUSES.map((s) => ({ value: s.key, label: t(s.label) }))], state.orderStatus)}</select></div>` : ''}
        ${filters.includes('payment') ? `<div class="field"><label class="label" for="r-ps">${t('Payment Status')}</label><select id="r-ps">${options([{ value: '', label: t('All') }, ...['unpaid', 'partial', 'paid'].map((k) => ({ value: k, label: t(PAY_STATUS[k].label) }))], state.paymentStatus)}</select></div>` : ''}
      </div>
    </div>
    <h2 class="section-title" style="margin-top:0">${esc(title)} <span class="muted sm" style="font-weight:500">· ${esc(period)}</span></h2>
    <div class="grid-cards mb-4">${res.summary.map((s) => `<div class="stat-card"><div class="stat-body"><div class="stat-label">${esc(s.label)}</div><div class="stat-value">${esc(s.value)}</div></div></div>`).join('')}</div>
    ${res.rows.length ? `
      <div class="card card-pad mb-4"><div class="chart-box"><canvas id="r-chart" role="img" aria-label="${esc(t('{report} chart', { report: title }))}"></canvas></div></div>
      <div class="card"><div class="table-wrap"><table class="table">
        <thead><tr>${res.columns.map((c) => `<th class="${c.align === 'right' ? 'r' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead>
        <tbody>${res.rows.slice(0, 500).map((r) => `<tr>${res.columns.map((c) => `<td class="${c.align === 'right' ? 'r nowrap' : ''}">${esc(cellValue(c, r))}</td>`).join('')}</tr>`).join('')}</tbody>
        ${showTotals ? `<tfoot><tr><td>${t('Total')}</td><td class="r">${res.totalsRow.orders}</td><td class="r nowrap">${money(res.totalsRow.sales)}</td><td class="r nowrap">${money(res.totalsRow.received)}</td><td class="r nowrap">${money(res.totalsRow.expenses)}</td><td class="r nowrap">${money(res.totalsRow.net)}</td></tr></tfoot>` : ''}
      </table></div>${res.rows.length > 500 ? `<p class="muted sm card-body">${t('Showing the first 500 rows. Export to CSV for all {n} rows.', { n: res.rows.length })}</p>` : ''}</div>`
      : emptyState({ iconName: 'chart-column', title: t('No data for this report'), text: t('Try a different period or filters. Reports only use records you have entered.') })}
    <div class="callout callout-neutral mt-4">${icon('info', 18)}<div><p>${t('<strong>Definitions.</strong> <em>Sales Revenue</em> is the value of non-cancelled orders by order date. <em>Payments Received</em> is cash actually received by payment date. <em>Outstanding</em> is billed minus paid on open orders. <em>Net Cash Flow</em> = Payments Received − Expenses. Cancelled orders are never counted as revenue.')}</p></div></div>`;

  // Filters
  const rerender = () => refresh();
  el.querySelector('#r-preset').addEventListener('change', (e) => { state.preset = e.target.value; if (state.preset === 'custom') { /* keep dates */ } rerender(); });
  el.querySelector('#r-from').addEventListener('change', (e) => { state.from = e.target.value; state.preset = 'custom'; rerender(); });
  el.querySelector('#r-to').addEventListener('change', (e) => { state.to = e.target.value; state.preset = 'custom'; rerender(); });
  el.querySelector('#r-ct')?.addEventListener('change', (e) => { state.clothingTypeId = e.target.value; rerender(); });
  el.querySelector('#r-st')?.addEventListener('change', (e) => { state.orderStatus = e.target.value; rerender(); });
  el.querySelector('#r-ps')?.addEventListener('change', (e) => { state.paymentStatus = e.target.value; rerender(); });
  if (filters.includes('customer')) bindCombo(el, 'customerId', { source: customerSource, labelFor: customerLabel, onSelect: (v) => { state.customerId = v; rerender(); } });

  el.addEventListener('click', (e) => {
    const r = e.target.closest('[data-report]');
    if (r) { state.report = r.dataset.report; state.preset = DEFAULT_PRESET[state.report] || 'this_month'; setQuery({ r: state.report }); rerender(); return; }
    const a = e.target.closest('[data-action]');
    if (!a) return;
    const cols = res.columns.map((c) => ({ label: c.label, value: (row) => (c.money ? Number(c.value(row)).toFixed(2) : c.value(row)) }));
    if (a.dataset.action === 'csv') { exportRowsCSV(cols, res.rows, `${meta.label}_${state.from || 'all'}_${state.to || ''}`); toast(t('Exported {n} rows', { n: res.rows.length })); }
    const doc = () => reportDoc({
      title, subtitle: period, columns: res.columns,
      rows: res.rows.map((row) => res.columns.map((c) => String(cellValue(c, row) ?? ''))),
      totals: res.summary.map((s) => [s.label, s.value]),
    });
    if (a.dataset.action === 'print') printDoc(doc());
    if (a.dataset.action === 'pdf') exportPdf(doc());
  });

  const canvas = el.querySelector('#r-chart');
  if (canvas) renderChart(canvas, { ...res.chart, money: !COUNT_CHARTS.includes(state.report) });
}
