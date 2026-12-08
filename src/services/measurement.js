import * as db from './storage.js';
import { slugKey } from '../utils/id-generator.js';
import { today } from '../utils/date.js';
import { t } from '../i18n/i18n.js';

// ---------- Templates ----------

/** Normalise template fields: each gets a stable unique key derived from its label. */
function normaliseFields(fields, previous = []) {
  const used = new Set();
  return fields
    .map((f) => ({ key: f.key, label: String(f.label || '').trim() }))
    .filter((f) => f.label)
    .map((f) => {
      // Keep an existing key if this label already existed; otherwise derive one.
      let key = f.key || previous.find((p) => p.label.toLowerCase() === f.label.toLowerCase())?.key || slugKey(f.label);
      let k = key, i = 2;
      while (used.has(k)) k = `${key}_${i++}`;
      used.add(k);
      return { key: k, label: f.label };
    });
}

export function createTemplate({ name, fields, notes = '' }) {
  return db.create('measurementTemplates', { name: name.trim(), notes, fields: normaliseFields(fields), status: 'active' });
}

/** Editing a template never changes existing measurement records (they keep a field snapshot). */
export function updateTemplate(id, { name, fields, notes = '' }) {
  const prev = db.getById('measurementTemplates', id);
  return db.update('measurementTemplates', id, { name: name.trim(), notes, fields: normaliseFields(fields, prev?.fields) });
}

export function deleteTemplate(id) {
  const used = db.getAll('clothingTypes').filter((c) => c.templateId === id);
  if (used.length) throw new Error(t('This template is used by {n} clothing type(s). Archive it instead, or change those clothing types first.', { n: used.length }));
  return db.remove('measurementTemplates', id);
}

// ---------- Measurement records ----------

function build(data) {
  const tpl = db.getById('measurementTemplates', data.templateId);
  // Field definitions are snapshotted on the record so later template changes don't alter it.
  const fields = data.fields?.length ? data.fields : (tpl?.fields || []);
  const values = {};
  for (const f of fields) {
    const v = data.values?.[f.key];
    values[f.key] = v === '' || v === null || v === undefined ? null : Number(v);
  }
  return {
    customerId: data.customerId,
    clothingTypeId: data.clothingTypeId || '',
    templateId: data.templateId || '',
    templateName: tpl?.name || data.templateName || '',
    name: (data.name || tpl?.name || 'Measurement').trim(),
    date: data.date || today(),
    unit: data.unit || db.getSettings().measurement.unit,
    fields: fields.map((f) => ({ key: f.key, label: f.label })),
    values,
    notes: (data.notes || '').trim(),
  };
}

export function createMeasurement(data) {
  return db.create('measurements', build(data));
}

export function updateMeasurement(id, data) {
  const cur = db.getById('measurements', id);
  // Keep the record's own field snapshot unless the user explicitly switched templates.
  const fields = data.templateId && data.templateId !== cur.templateId ? null : cur.fields;
  return db.update('measurements', id, build({ ...cur, ...data, fields }));
}

export function duplicateMeasurement(id) {
  const m = db.getById('measurements', id);
  if (!m) throw new Error(t('Measurement not found.'));
  return db.create('measurements', { ...build(m), name: `${m.name} (copy)`, date: today() });
}

export function measurementUsage(id) {
  return db.getAll('orders').filter((o) => (o.items || []).some((it) => it.measurementId === id));
}

export function deleteMeasurement(id) {
  const used = measurementUsage(id);
  if (used.length) throw new Error(t('This measurement is linked to order {numbers}. Remove it from the order first.', { numbers: used.map((o) => o.number).join(', ') }));
  return db.remove('measurements', id);
}

export function measurementsForCustomer(customerId) {
  return db.getAll('measurements').filter((m) => m.customerId === customerId).sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
}

/** Build a comparison table across several measurement records (union of fields). */
export function compareMeasurements(ids) {
  const recs = ids.map((id) => db.getById('measurements', id)).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date));
  const fields = [];
  const seen = new Set();
  for (const r of recs) for (const f of r.fields) if (!seen.has(f.key)) { seen.add(f.key); fields.push(f); }
  return { records: recs, fields };
}
