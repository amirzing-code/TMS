import * as db from './storage.js';
import { round2 } from '../utils/format.js';

const clean = (d) => ({
  date: d.date,
  category: d.category,
  description: (d.description || '').trim(),
  amount: round2(d.amount),
  method: d.method || 'cash',
  notes: (d.notes || '').trim(),
});

export const createExpense = (d) => db.create('expenses', clean(d));
export const updateExpense = (id, d) => db.update('expenses', id, clean(d));
export const deleteExpense = (id) => db.remove('expenses', id);
