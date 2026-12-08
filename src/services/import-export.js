// CSV export (Excel-compatible) and CSV import with mapping, preview, validation and duplicates.
import * as db from './storage.js';
import { toCSV, csvBlob, parseCSV } from '../utils/csv.js';
import { download } from '../utils/dom.js';
import { fileStamp } from '../utils/date.js';
import { orderFinance, invoiceFinance, customerFinance } from './financial.js';
import { statusLabel, methodLabel } from './seed.js';
import { INVOICE_STATUS } from './invoice.js';
import { PAYMENT_TYPES } from './payment.js';
import { orderSummaryText } from './order.js';
import { validateRecord } from '../utils/validation.js';
import { createCustomer, updateCustomer } from './customer.js';
import { createClothingType, updateClothingType } from './catalog.js';
import { t, td, getLang } from '../i18n/i18n.js';
import ms from '../i18n/ms/index.js';

const cust = (id) => db.getById('customers', id);

// ---------------- Export ----------------

export const EXPORTS = {
  customers: {
    label: 'Customers',
    columns: [
      { label: 'Customer ID', key: 'code' }, { label: 'Full Name', key: 'name' }, { label: 'Phone', key: 'phone' },
      { label: 'WhatsApp', key: 'whatsapp' }, { label: 'Email', key: 'email' }, { label: 'Address', key: 'address' },
      { label: 'Gender', key: 'gender' }, { label: 'Preferred Style', key: 'preferredStyle' }, { label: 'Notes', key: 'notes' },
      { label: 'Status', key: 'status' },
      { label: 'Total Paid', value: (c) => customerFinance(c.id).totalPaid.toFixed(2) },
      { label: 'Outstanding', value: (c) => customerFinance(c.id).outstanding.toFixed(2) },
      { label: 'Created At', key: 'createdAt' }, { label: 'Updated At', key: 'updatedAt' },
    ],
    rows: () => db.getAll('customers'),
  },
  measurements: {
    label: 'Measurements',
    columns: null, // built dynamically (one column per field label)
    rows: () => db.getAll('measurements'),
  },
  orders: {
    label: 'Orders',
    columns: [
      { label: 'Order Number', key: 'number' }, { label: 'Order Date', key: 'orderDate' }, { label: 'Due Date', key: 'dueDate' },
      { label: 'Collection Date', key: 'collectionDate' },
      { label: 'Customer ID', value: (o) => cust(o.customerId)?.code || '' },
      { label: 'Customer Name', value: (o) => cust(o.customerId)?.name || o.customerSnapshot?.name || '' },
      { label: 'Items', value: orderSummaryText },
      { label: 'Production Status', value: (o) => statusLabel(o.status) },
      { label: 'Subtotal', value: (o) => o.subtotal.toFixed(2) }, { label: 'Discount', value: (o) => o.discountAmount.toFixed(2) },
      { label: 'Total', value: (o) => o.total.toFixed(2) },
      { label: 'Paid', value: (o) => orderFinance(o).paid.toFixed(2) }, { label: 'Balance', value: (o) => orderFinance(o).balance.toFixed(2) },
      { label: 'Payment Status', value: (o) => orderFinance(o).paymentStatus },
      { label: 'Notes', key: 'notes' }, { label: 'Customer Instructions', key: 'instructions' },
    ],
    rows: () => db.getAll('orders'),
  },
  invoices: {
    label: 'Invoices',
    columns: [
      { label: 'Invoice Number', key: 'number' }, { label: 'Invoice Date', key: 'date' }, { label: 'Due Date', ctx: 'Due Date (payment)', key: 'dueDate' },
      { label: 'Order Number', value: (i) => db.getById('orders', i.orderId)?.number || '' },
      { label: 'Customer Name', value: (i) => i.customerSnapshot?.name || '' },
      { label: 'Subtotal', value: (i) => i.subtotal.toFixed(2) }, { label: 'Discount', value: (i) => i.discount.toFixed(2) },
      { label: 'Tax', value: (i) => (i.taxAmount || 0).toFixed(2) }, { label: 'Total', value: (i) => i.total.toFixed(2) },
      { label: 'Paid', value: (i) => invoiceFinance(i).paid.toFixed(2) }, { label: 'Outstanding', value: (i) => invoiceFinance(i).balance.toFixed(2) },
      { label: 'Status', value: (i) => t(INVOICE_STATUS[invoiceFinance(i).status].label) },
    ],
    rows: () => db.getAll('invoices'),
  },
  payments: {
    label: 'Payments',
    columns: [
      { label: 'Receipt Number', key: 'number' }, { label: 'Payment Date', key: 'date' },
      { label: 'Invoice Number', value: (p) => db.getById('invoices', p.invoiceId)?.number || '' },
      { label: 'Order Number', value: (p) => db.getById('orders', p.orderId)?.number || '' },
      { label: 'Customer Name', value: (p) => cust(p.customerId)?.name || '' },
      { label: 'Amount', value: (p) => p.amount.toFixed(2) }, { label: 'Method', value: (p) => methodLabel(p.method) },
      { label: 'Type', value: (p) => (PAYMENT_TYPES[p.type] ? t(PAYMENT_TYPES[p.type]) : p.type) }, { label: 'Reference', key: 'reference' }, { label: 'Notes', key: 'notes' },
    ],
    rows: () => db.getAll('payments'),
  },
  expenses: {
    label: 'Expenses',
    columns: [
      { label: 'Date', key: 'date' }, { label: 'Category', key: 'category' }, { label: 'Description', key: 'description' },
      { label: 'Amount', value: (e) => e.amount.toFixed(2) }, { label: 'Payment Method', value: (e) => methodLabel(e.method) }, { label: 'Notes', key: 'notes' },
    ],
    rows: () => db.getAll('expenses'),
  },
  clothingTypes: {
    label: 'Clothing Catalog',
    columns: [
      { label: 'Clothing Name', key: 'name' }, { label: 'Category', key: 'category' }, { label: 'Description', key: 'description' },
      { label: 'Base Price', value: (c) => Number(c.basePrice).toFixed(2) }, { label: 'Production Days', key: 'productionDays' },
      { label: 'Measurement Template', value: (c) => db.getById('measurementTemplates', c.templateId)?.name || '' },
      { label: 'Default Fabric', key: 'defaultFabric' }, { label: 'Default Notes', key: 'defaultNotes' }, { label: 'Status', key: 'status' },
    ],
    rows: () => db.getAll('clothingTypes'),
  },
};

function measurementColumns(rows) {
  const labels = [];
  const seen = new Set();
  for (const m of rows) for (const f of m.fields) if (!seen.has(f.label)) { seen.add(f.label); labels.push(f.label); }
  return [
    { label: 'Customer ID', value: (m) => cust(m.customerId)?.code || '' },
    { label: 'Customer Name', value: (m) => cust(m.customerId)?.name || '' },
    { label: 'Measurement Name', key: 'name' }, { label: 'Template', key: 'templateName' },
    { label: 'Date', key: 'date' }, { label: 'Unit', key: 'unit' },
    ...labels.map((l) => ({ label: l, raw: true, value: (m) => { const f = m.fields.find((x) => x.label === l); return f ? (m.values[f.key] ?? '') : ''; } })),
    { label: 'Notes', key: 'notes' },
  ];
}

/** Column headers in the current language (field labels typed by the user are shown with td()). */
function localColumns(columns) {
  return columns.map((c) => ({ ...c, label: c.raw ? td(c.label) : getLang() !== 'en' && c.ctx ? t(c.ctx) : t(c.label) }));
}

export function exportCSV(kind, rows = null, filenameBase = null) {
  const def = EXPORTS[kind];
  const data = rows || def.rows();
  const columns = localColumns(kind === 'measurements' ? measurementColumns(data) : def.columns);
  download(csvBlob(toCSV(columns, data)), `TMS_${(filenameBase || def.label).replace(/\W+/g, '_')}_${fileStamp()}.csv`);
  return data.length;
}

/** Export arbitrary rows (used by reports). columns: [{label, value(row)}] */
export function exportRowsCSV(columns, rows, name) {
  download(csvBlob(toCSV(columns, rows)), `TMS_${name.replace(/\W+/g, '_')}_${fileStamp()}.csv`);
}

// ---------------- Import ----------------

export const IMPORT_TARGETS = {
  customers: {
    label: 'Customers',
    fields: [
      { key: 'name', label: 'Full Name', required: true, aliases: ['name', 'full name', 'customer name', 'nama'] },
      { key: 'phone', label: 'Phone', aliases: ['phone', 'phone number', 'mobile', 'tel', 'telephone', 'no telefon', 'contact'] },
      { key: 'whatsapp', label: 'WhatsApp', aliases: ['whatsapp', 'whatsapp number', 'wa'] },
      { key: 'email', label: 'Email', aliases: ['email', 'e-mail', 'email address'] },
      { key: 'address', label: 'Address', aliases: ['address', 'alamat'] },
      { key: 'gender', label: 'Gender', aliases: ['gender', 'sex', 'jantina'] },
      { key: 'preferredStyle', label: 'Preferred Style', aliases: ['preferred style', 'style', 'preferred clothing style'] },
      { key: 'notes', label: 'Notes', aliases: ['notes', 'note', 'remarks', 'customer notes'] },
      { key: 'code', label: 'Customer ID (for matching)', aliases: ['customer id', 'code', 'id'] },
    ],
  },
  clothingTypes: {
    label: 'Clothing Catalog',
    fields: [
      { key: 'name', label: 'Clothing Name', required: true, aliases: ['clothing name', 'name', 'item', 'clothing type'] },
      { key: 'category', label: 'Category', aliases: ['category', 'type'] },
      { key: 'description', label: 'Description', aliases: ['description', 'desc'] },
      { key: 'basePrice', label: 'Base Price', required: true, aliases: ['base price', 'price', 'harga'] },
      { key: 'productionDays', label: 'Production Days', aliases: ['production days', 'days', 'estimated production days'] },
      { key: 'template', label: 'Measurement Template (name)', aliases: ['measurement template', 'template'] },
      { key: 'defaultFabric', label: 'Default Fabric', aliases: ['default fabric', 'fabric', 'default fabric type'] },
      { key: 'defaultNotes', label: 'Default Notes', aliases: ['default notes', 'notes'] },
    ],
  },
};

const norm = (s) => String(s).toLowerCase().replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Normalised English text → normalised Malay text (whatever the active language). */
let malayMap = null;
function malayNames() {
  if (!malayMap) malayMap = new Map(Object.entries(ms).map(([en, m]) => [norm(en), norm(m)]));
  return malayMap;
}

export function readCSV(text) {
  const rows = parseCSV(text);
  if (!rows.length) throw new Error(t('The CSV file is empty.'));
  const headers = rows[0].map((h) => String(h).trim());
  return { headers, rows: rows.slice(1) };
}

/** Guess a column mapping from header names. Returns { fieldKey: columnIndex | -1 }. */
export function autoMap(target, headers) {
  const h = headers.map(norm);
  const map = {};
  const used = new Set();
  const exportLabels = (EXPORTS[target]?.columns || []).map((c) => c.label);
  for (const f of IMPORT_TARGETS[target].fields) {
    // English label + aliases, the matching CSV export headers, and their Malay translations —
    // so files exported in either language (and older English exports) map automatically.
    const english = [f.label, ...f.aliases].map(norm);
    for (const l of exportLabels) if (english.includes(norm(l))) english.push(norm(l));
    const names = new Set(english);
    names.add(norm(t(f.label)));
    for (const n of english) { const m = malayNames().get(n); if (m) names.add(m); }
    let idx = h.findIndex((x, i) => !used.has(i) && names.has(x));
    if (idx >= 0) used.add(idx);
    map[f.key] = idx;
  }
  return map;
}

const digits = (s) => String(s || '').replace(/\D/g, '');
const money = (v) => { const s = String(v ?? '').replace(/[^\d.\-]/g, ''); return s === '' ? NaN : Number(s); };

/**
 * Build a validated preview: each row gets { line, data, errors, duplicateOf, status }.
 * Invalid rows are kept in the preview (never silently dropped).
 */
export function previewImport(target, rows, mapping) {
  const existing = db.getAll(target);
  const seenInFile = new Map();
  const readOnly = { getAll: db.getAll, getById: db.getById };
  return rows.map((r, i) => {
    const raw = {};
    for (const [k, idx] of Object.entries(mapping)) raw[k] = idx >= 0 ? String(r[idx] ?? '').trim() : '';
    const errors = [];
    let data, duplicateOf = null, dupKey = '';
    if (target === 'customers') {
      const g = raw.gender.toLowerCase();
      data = { ...raw, gender: g.startsWith('m') || g === 'lelaki' ? 'male' : g.startsWith('f') || g === 'perempuan' ? 'female' : '' };
      errors.push(...validateRecord('customers', data, readOnly).map((e) => e.message));
      const d = digits(data.phone);
      duplicateOf = existing.find((c) => (data.code && c.code === data.code) || (d.length >= 8 && digits(c.phone) === d)) || null;
      dupKey = data.code || (d.length >= 8 ? d : data.name.toLowerCase());
    } else {
      const price = money(raw.basePrice);
      const days = raw.productionDays === '' ? 7 : Number(raw.productionDays);
      const tpl = raw.template ? db.getAll('measurementTemplates').find((x) => x.name.toLowerCase() === raw.template.toLowerCase()) : null;
      const tplWarning = raw.template && !tpl ? t('Template "{name}" not found (item will have no template).', { name: raw.template }) : '';
      data = { ...raw, basePrice: price, productionDays: days, templateId: tpl?.id || '' };
      errors.push(...validateRecord('clothingTypes', data, readOnly).map((e) => e.message));
      duplicateOf = existing.find((c) => c.name.toLowerCase() === raw.name.toLowerCase()) || null;
      dupKey = raw.name.toLowerCase();
      // A missing template is a warning, not a blocking error (it blocks only alongside other errors)
      if (tplWarning) { if (errors.length) errors.unshift(tplWarning); else data.warning = tplWarning; }
    }
    let inFileDup = null;
    if (dupKey) {
      if (seenInFile.has(dupKey)) inFileDup = seenInFile.get(dupKey);
      else seenInFile.set(dupKey, i + 2);
    }
    if (inFileDup) errors.push(t('Duplicate of row {n} in this file.', { n: inFileDup }));
    const status = errors.length ? 'error' : duplicateOf ? 'duplicate' : 'new';
    return { line: i + 2, data, errors, duplicateOf, status };
  });
}

/**
 * Import previewed rows. duplicateMode: 'skip' | 'update' | 'new'.
 * Runs as one transaction; returns a summary including every row that was not imported.
 */
export function runImport(target, preview, duplicateMode = 'skip') {
  const summary = { created: 0, updated: 0, skipped: 0, failed: [] };
  db.transaction(() => {
    for (const row of preview) {
      if (row.status === 'error') { summary.failed.push({ line: row.line, errors: row.errors, data: row.data }); continue; }
      try {
        if (row.status === 'duplicate' && duplicateMode === 'skip') { summary.skipped++; continue; }
        if (row.status === 'duplicate' && duplicateMode === 'update') {
          const ex = row.duplicateOf;
          const merged = Object.fromEntries(Object.entries({ ...ex, ...row.data }).map(([k, v]) => [k, v === '' && ex[k] ? ex[k] : v]));
          if (target === 'customers') updateCustomer(ex.id, merged); else updateClothingType(ex.id, merged);
          summary.updated++;
          continue;
        }
        if (target === 'customers') createCustomer(row.data); else createClothingType(row.data);
        summary.created++;
      } catch (e) {
        summary.failed.push({ line: row.line, errors: [e.message], data: row.data });
      }
    }
  });
  return summary;
}

export function downloadErrorReport(target, failed) {
  const fields = IMPORT_TARGETS[target].fields;
  const cols = [{ label: t('Row'), key: 'line' }, { label: t('Errors'), value: (r) => r.errors.join(' | ') }, ...fields.map((f) => ({ label: t(f.label), value: (r) => r.data?.[f.key] ?? '' }))];
  download(csvBlob(toCSV(cols, failed)), `TMS_Import_Errors_${fileStamp()}.csv`);
}
