import * as db from './storage.js';
import { t } from '../i18n/i18n.js';

const clean = (d) => ({
  name: (d.name || '').trim(),
  category: (d.category || 'General').trim(),
  description: (d.description || '').trim(),
  basePrice: Number(d.basePrice) || 0,
  productionDays: d.productionDays === '' || d.productionDays === null || d.productionDays === undefined ? 7 : Number(d.productionDays),
  templateId: d.templateId || '',
  defaultFabric: (d.defaultFabric || '').trim(),
  defaultNotes: (d.defaultNotes || '').trim(),
});

export function createClothingType(data) {
  return db.create('clothingTypes', { ...clean(data), status: data.status === 'archived' ? 'archived' : 'active' });
}

/** Price changes here never affect existing orders/invoices: they store price snapshots. */
export function updateClothingType(id, data) {
  return db.update('clothingTypes', id, clean(data));
}

export function clothingUsage(id) {
  return db.getAll('orders').filter((o) => (o.items || []).some((it) => it.clothingTypeId === id)).length;
}

export function deleteClothingType(id) {
  const n = clothingUsage(id);
  if (n) throw new Error(t('This clothing type is used in {n} order(s). Archive it instead to hide it from new orders.', { n }));
  return db.remove('clothingTypes', id);
}

export function categories() {
  return [...new Set(db.getAll('clothingTypes').map((c) => c.category).filter(Boolean))].sort();
}
