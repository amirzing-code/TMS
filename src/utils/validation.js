import { isValidDate } from './date.js';

export class ValidationError extends Error {
  constructor(errors) {
    const list = Array.isArray(errors) ? errors : [{ field: '', message: String(errors) }];
    super(list.map((e) => e.message).join(' '));
    this.name = 'ValidationError';
    this.errors = list;
  }
}

const isNum = (v) => v !== null && v !== '' && v !== undefined && !isNaN(Number(v)) && isFinite(Number(v));
const blank = (v) => v === null || v === undefined || String(v).trim() === '';

export function isValidPhone(p) {
  if (blank(p)) return true;
  const s = String(p).trim();
  if (!/^\+?[\d\s\-().]+$/.test(s)) return false;
  const digits = s.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

export function isValidEmail(e) {
  return blank(e) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e).trim());
}

/**
 * Validators receive (record, db) and return an array of { field, message }.
 * `db` gives access to getById/getAll for reference and uniqueness checks.
 */
const validators = {
  customers(r) {
    const e = [];
    if (blank(r.name)) e.push({ field: 'name', message: 'Customer name cannot be empty.' });
    else if (r.name.length > 120) e.push({ field: 'name', message: 'Customer name is too long (max 120 characters).' });
    if (!isValidPhone(r.phone)) e.push({ field: 'phone', message: 'Phone number format is not valid (8–15 digits).' });
    if (!isValidPhone(r.whatsapp)) e.push({ field: 'whatsapp', message: 'WhatsApp number format is not valid (8–15 digits).' });
    if (!isValidEmail(r.email)) e.push({ field: 'email', message: 'Email address is not valid.' });
    return e;
  },

  measurementTemplates(r) {
    const e = [];
    if (blank(r.name)) e.push({ field: 'name', message: 'Template name cannot be empty.' });
    if (!Array.isArray(r.fields) || r.fields.length === 0) e.push({ field: 'fields', message: 'A template needs at least one measurement field.' });
    else {
      const keys = new Set();
      r.fields.forEach((f, i) => {
        if (blank(f.label)) e.push({ field: 'fields', message: `Field #${i + 1} needs a label.` });
        if (keys.has(f.key)) e.push({ field: 'fields', message: `Duplicate field "${f.label}".` });
        keys.add(f.key);
      });
    }
    return e;
  },

  measurements(r, db) {
    const e = [];
    if (!r.customerId || !db.getById('customers', r.customerId)) e.push({ field: 'customerId', message: 'Please select a valid customer.' });
    if (blank(r.name)) e.push({ field: 'name', message: 'Measurement name cannot be empty.' });
    if (!isValidDate(r.date)) e.push({ field: 'date', message: 'Measurement date is not valid.' });
    if (!['in', 'cm'].includes(r.unit)) e.push({ field: 'unit', message: 'Unit must be inches or centimeters.' });
    if (!Array.isArray(r.fields) || !r.fields.length) e.push({ field: 'fields', message: 'Measurement has no fields.' });
    for (const f of r.fields || []) {
      const v = r.values?.[f.key];
      if (blank(v)) continue;
      if (!isNum(v) || Number(v) < 0 || Number(v) > 1000) e.push({ field: `v_${f.key}`, message: `${f.label} must be a valid positive number.` });
    }
    return e;
  },

  clothingTypes(r) {
    const e = [];
    if (blank(r.name)) e.push({ field: 'name', message: 'Clothing name cannot be empty.' });
    if (!isNum(r.basePrice) || Number(r.basePrice) < 0) e.push({ field: 'basePrice', message: 'Base price cannot be negative.' });
    if (!isNum(r.productionDays) || Number(r.productionDays) < 0 || !Number.isInteger(Number(r.productionDays))) e.push({ field: 'productionDays', message: 'Production days must be a whole number of 0 or more.' });
    return e;
  },

  orders(r, db) {
    const e = [];
    if (!r.customerId || !db.getById('customers', r.customerId)) e.push({ field: 'customerId', message: 'Please select a valid customer.' });
    if (!r.number) e.push({ field: 'number', message: 'Order number is missing.' });
    else if (db.getAll('orders').some((o) => o.number === r.number && o.id !== r.id)) e.push({ field: 'number', message: `Order number ${r.number} already exists.` });
    if (!isValidDate(r.orderDate)) e.push({ field: 'orderDate', message: 'Order date is not valid.' });
    if (r.dueDate && !isValidDate(r.dueDate)) e.push({ field: 'dueDate', message: 'Due date is not valid.' });
    if (r.dueDate && r.orderDate && r.dueDate < r.orderDate) e.push({ field: 'dueDate', message: 'Due date cannot be before the order date.' });
    if (!Array.isArray(r.items) || r.items.length === 0) e.push({ field: 'items', message: 'An order must have at least one item.' });
    (r.items || []).forEach((it, i) => {
      const n = `Item ${i + 1}`;
      if (blank(it.name)) e.push({ field: 'items', message: `${n}: choose a clothing type.` });
      if (!isNum(it.quantity) || Number(it.quantity) <= 0 || !Number.isInteger(Number(it.quantity))) e.push({ field: 'items', message: `${n}: quantity must be a whole number greater than zero.` });
      if (!isNum(it.unitPrice) || Number(it.unitPrice) < 0) e.push({ field: 'items', message: `${n}: price cannot be negative.` });
      if (it.customPrice !== null && it.customPrice !== undefined && it.customPrice !== '' && (!isNum(it.customPrice) || Number(it.customPrice) < 0)) e.push({ field: 'items', message: `${n}: custom price cannot be negative.` });
      if (it.measurementId && !db.getById('measurements', it.measurementId)) e.push({ field: 'items', message: `${n}: linked measurement no longer exists.` });
    });
    (r.charges || []).forEach((c) => {
      if (!isNum(c.amount) || Number(c.amount) < 0) e.push({ field: 'charges', message: `Charge "${c.name}" cannot be negative.` });
    });
    if (!isNum(r.discountValue ?? 0) || Number(r.discountValue ?? 0) < 0) e.push({ field: 'discountValue', message: 'Discount cannot be negative.' });
    if (r.discountType === 'percent' && Number(r.discountValue) > 100) e.push({ field: 'discountValue', message: 'Discount percentage cannot exceed 100%.' });
    if (Number(r.total) < 0) e.push({ field: 'discountValue', message: 'Discount cannot be larger than the order amount.' });
    if (!isNum(r.depositAmount ?? 0) || Number(r.depositAmount ?? 0) < 0) e.push({ field: 'depositAmount', message: 'Deposit cannot be negative.' });
    return e;
  },

  invoices(r, db) {
    const e = [];
    if (!r.number) e.push({ field: 'number', message: 'Invoice number is missing.' });
    else if (db.getAll('invoices').some((x) => x.number === r.number && x.id !== r.id)) e.push({ field: 'number', message: `Invoice number ${r.number} already exists.` });
    if (!r.customerId || !db.getById('customers', r.customerId)) e.push({ field: 'customerId', message: 'Invoice must reference a valid customer.' });
    if (r.orderId && !db.getById('orders', r.orderId)) e.push({ field: 'orderId', message: 'Invoice references an order that does not exist.' });
    if (!isValidDate(r.date)) e.push({ field: 'date', message: 'Invoice date is not valid.' });
    if (r.dueDate && !isValidDate(r.dueDate)) e.push({ field: 'dueDate', message: 'Due date is not valid.' });
    if (!Array.isArray(r.items) || r.items.length === 0) e.push({ field: 'items', message: 'An invoice must have at least one item.' });
    (r.items || []).forEach((it, i) => {
      if (blank(it.name)) e.push({ field: 'items', message: `Line ${i + 1}: description is required.` });
      if (!isNum(it.quantity) || Number(it.quantity) <= 0) e.push({ field: 'items', message: `Line ${i + 1}: quantity must be greater than zero.` });
      if (!isNum(it.unitPrice) || Number(it.unitPrice) < 0) e.push({ field: 'items', message: `Line ${i + 1}: price cannot be negative.` });
    });
    if (!isNum(r.discount ?? 0) || Number(r.discount) < 0) e.push({ field: 'discount', message: 'Discount cannot be negative.' });
    if (Number(r.total) < 0) e.push({ field: 'discount', message: 'Discount cannot exceed the subtotal.' });
    if (!['draft', 'issued', 'cancelled'].includes(r.state)) e.push({ field: 'state', message: 'Invoice state is not valid.' });
    return e;
  },

  payments(r, db) {
    const e = [];
    if (!r.number) e.push({ field: 'number', message: 'Receipt number is missing.' });
    else if (db.getAll('payments').some((x) => x.number === r.number && x.id !== r.id)) e.push({ field: 'number', message: `Receipt number ${r.number} already exists.` });
    const inv = r.invoiceId && db.getById('invoices', r.invoiceId);
    if (!inv) e.push({ field: 'invoiceId', message: 'Payment must reference a valid invoice.' });
    if (r.customerId && !db.getById('customers', r.customerId)) e.push({ field: 'customerId', message: 'Payment references an unknown customer.' });
    if (!isNum(r.amount) || Number(r.amount) <= 0) e.push({ field: 'amount', message: 'Payment amount must be greater than zero.' });
    if (!isValidDate(r.date)) e.push({ field: 'date', message: 'Payment date is not valid.' });
    if (blank(r.method)) e.push({ field: 'method', message: 'Choose a payment method.' });
    return e;
  },

  expenses(r) {
    const e = [];
    if (!isValidDate(r.date)) e.push({ field: 'date', message: 'Expense date is not valid.' });
    if (blank(r.category)) e.push({ field: 'category', message: 'Choose an expense category.' });
    if (blank(r.description)) e.push({ field: 'description', message: 'Description cannot be empty.' });
    if (!isNum(r.amount) || Number(r.amount) <= 0) e.push({ field: 'amount', message: 'Expense amount must be greater than zero.' });
    return e;
  },
};

export function validateRecord(collection, record, db) {
  const fn = validators[collection];
  return fn ? fn(record, db) : [];
}

export function assertValid(collection, record, db) {
  const errors = validateRecord(collection, record, db);
  if (errors.length) throw new ValidationError(errors);
}
