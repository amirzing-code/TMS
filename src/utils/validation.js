import { isValidDate } from './date.js';
import { t, td } from '../i18n/i18n.js';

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
    if (blank(r.name)) e.push({ field: 'name', message: t('Customer name cannot be empty.') });
    else if (r.name.length > 120) e.push({ field: 'name', message: t('Customer name is too long (max 120 characters).') });
    if (!isValidPhone(r.phone)) e.push({ field: 'phone', message: t('Phone number format is not valid (8–15 digits).') });
    if (!isValidPhone(r.whatsapp)) e.push({ field: 'whatsapp', message: t('WhatsApp number format is not valid (8–15 digits).') });
    if (!isValidEmail(r.email)) e.push({ field: 'email', message: t('Email address is not valid.') });
    return e;
  },

  measurementTemplates(r) {
    const e = [];
    if (blank(r.name)) e.push({ field: 'name', message: t('Template name cannot be empty.') });
    if (!Array.isArray(r.fields) || r.fields.length === 0) e.push({ field: 'fields', message: t('A template needs at least one measurement field.') });
    else {
      const keys = new Set();
      r.fields.forEach((f, i) => {
        if (blank(f.label)) e.push({ field: 'fields', message: t('Field #{n} needs a label.', { n: i + 1 }) });
        if (keys.has(f.key)) e.push({ field: 'fields', message: t('Duplicate field "{label}".', { label: td(f.label) }) });
        keys.add(f.key);
      });
    }
    return e;
  },

  measurements(r, db) {
    const e = [];
    if (!r.customerId || !db.getById('customers', r.customerId)) e.push({ field: 'customerId', message: t('Please select a valid customer.') });
    if (blank(r.name)) e.push({ field: 'name', message: t('Measurement name cannot be empty.') });
    if (!isValidDate(r.date)) e.push({ field: 'date', message: t('Measurement date is not valid.') });
    if (!['in', 'cm'].includes(r.unit)) e.push({ field: 'unit', message: t('Unit must be inches or centimeters.') });
    if (!Array.isArray(r.fields) || !r.fields.length) e.push({ field: 'fields', message: t('Measurement has no fields.') });
    for (const f of r.fields || []) {
      const v = r.values?.[f.key];
      if (blank(v)) continue;
      if (!isNum(v) || Number(v) < 0 || Number(v) > 1000) e.push({ field: `v_${f.key}`, message: t('{label} must be a valid positive number.', { label: td(f.label) }) });
    }
    return e;
  },

  clothingTypes(r) {
    const e = [];
    if (blank(r.name)) e.push({ field: 'name', message: t('Clothing name cannot be empty.') });
    if (!isNum(r.basePrice) || Number(r.basePrice) < 0) e.push({ field: 'basePrice', message: t('Base price cannot be negative.') });
    if (!isNum(r.productionDays) || Number(r.productionDays) < 0 || !Number.isInteger(Number(r.productionDays))) e.push({ field: 'productionDays', message: t('Production days must be a whole number of 0 or more.') });
    return e;
  },

  orders(r, db) {
    const e = [];
    if (!r.customerId || !db.getById('customers', r.customerId)) e.push({ field: 'customerId', message: t('Please select a valid customer.') });
    if (!r.number) e.push({ field: 'number', message: t('Order number is missing.') });
    else if (db.getAll('orders').some((o) => o.number === r.number && o.id !== r.id)) e.push({ field: 'number', message: t('Order number {number} already exists.', { number: r.number }) });
    if (!isValidDate(r.orderDate)) e.push({ field: 'orderDate', message: t('Order date is not valid.') });
    if (r.dueDate && !isValidDate(r.dueDate)) e.push({ field: 'dueDate', message: t('Due date is not valid.') });
    if (r.dueDate && r.orderDate && r.dueDate < r.orderDate) e.push({ field: 'dueDate', message: t('Due date cannot be before the order date.') });
    if (!Array.isArray(r.items) || r.items.length === 0) e.push({ field: 'items', message: t('An order must have at least one item.') });
    (r.items || []).forEach((it, i) => {
      const n = i + 1;
      if (blank(it.name)) e.push({ field: 'items', message: t('Item {n}: choose a clothing type.', { n }) });
      if (!isNum(it.quantity) || Number(it.quantity) <= 0 || !Number.isInteger(Number(it.quantity))) e.push({ field: 'items', message: t('Item {n}: quantity must be a whole number greater than zero.', { n }) });
      if (!isNum(it.unitPrice) || Number(it.unitPrice) < 0) e.push({ field: 'items', message: t('Item {n}: price cannot be negative.', { n }) });
      if (it.customPrice !== null && it.customPrice !== undefined && it.customPrice !== '' && (!isNum(it.customPrice) || Number(it.customPrice) < 0)) e.push({ field: 'items', message: t('Item {n}: custom price cannot be negative.', { n }) });
      if (it.measurementId && !db.getById('measurements', it.measurementId)) e.push({ field: 'items', message: t('Item {n}: linked measurement no longer exists.', { n }) });
    });
    (r.charges || []).forEach((c) => {
      if (!isNum(c.amount) || Number(c.amount) < 0) e.push({ field: 'charges', message: t('Charge "{name}" cannot be negative.', { name: td(c.name) }) });
    });
    if (!isNum(r.discountValue ?? 0) || Number(r.discountValue ?? 0) < 0) e.push({ field: 'discountValue', message: t('Discount cannot be negative.') });
    if (r.discountType === 'percent' && Number(r.discountValue) > 100) e.push({ field: 'discountValue', message: t('Discount percentage cannot exceed 100%.') });
    if (Number(r.total) < 0) e.push({ field: 'discountValue', message: t('Discount cannot be larger than the order amount.') });
    if (!isNum(r.depositAmount ?? 0) || Number(r.depositAmount ?? 0) < 0) e.push({ field: 'depositAmount', message: t('Deposit cannot be negative.') });
    return e;
  },

  invoices(r, db) {
    const e = [];
    if (!r.number) e.push({ field: 'number', message: t('Invoice number is missing.') });
    else if (db.getAll('invoices').some((x) => x.number === r.number && x.id !== r.id)) e.push({ field: 'number', message: t('Invoice number {number} already exists.', { number: r.number }) });
    if (!r.customerId || !db.getById('customers', r.customerId)) e.push({ field: 'customerId', message: t('Invoice must reference a valid customer.') });
    if (r.orderId && !db.getById('orders', r.orderId)) e.push({ field: 'orderId', message: t('Invoice references an order that does not exist.') });
    if (!isValidDate(r.date)) e.push({ field: 'date', message: t('Invoice date is not valid.') });
    if (r.dueDate && !isValidDate(r.dueDate)) e.push({ field: 'dueDate', message: t('Due date is not valid.') });
    if (!Array.isArray(r.items) || r.items.length === 0) e.push({ field: 'items', message: t('An invoice must have at least one item.') });
    (r.items || []).forEach((it, i) => {
      if (blank(it.name)) e.push({ field: 'items', message: t('Line {n}: description is required.', { n: i + 1 }) });
      if (!isNum(it.quantity) || Number(it.quantity) <= 0) e.push({ field: 'items', message: t('Line {n}: quantity must be greater than zero.', { n: i + 1 }) });
      if (!isNum(it.unitPrice) || Number(it.unitPrice) < 0) e.push({ field: 'items', message: t('Line {n}: price cannot be negative.', { n: i + 1 }) });
    });
    if (!isNum(r.discount ?? 0) || Number(r.discount) < 0) e.push({ field: 'discount', message: t('Discount cannot be negative.') });
    if (Number(r.total) < 0) e.push({ field: 'discount', message: t('Discount cannot exceed the subtotal.') });
    if (!['draft', 'issued', 'cancelled'].includes(r.state)) e.push({ field: 'state', message: t('Invoice state is not valid.') });
    return e;
  },

  payments(r, db) {
    const e = [];
    if (!r.number) e.push({ field: 'number', message: t('Receipt number is missing.') });
    else if (db.getAll('payments').some((x) => x.number === r.number && x.id !== r.id)) e.push({ field: 'number', message: t('Receipt number {number} already exists.', { number: r.number }) });
    const inv = r.invoiceId && db.getById('invoices', r.invoiceId);
    if (!inv) e.push({ field: 'invoiceId', message: t('Payment must reference a valid invoice.') });
    if (r.customerId && !db.getById('customers', r.customerId)) e.push({ field: 'customerId', message: t('Payment references an unknown customer.') });
    if (!isNum(r.amount) || Number(r.amount) <= 0) e.push({ field: 'amount', message: t('Payment amount must be greater than zero.') });
    if (!isValidDate(r.date)) e.push({ field: 'date', message: t('Payment date is not valid.') });
    if (blank(r.method)) e.push({ field: 'method', message: t('Choose a payment method.') });
    return e;
  },

  expenses(r) {
    const e = [];
    if (!isValidDate(r.date)) e.push({ field: 'date', message: t('Expense date is not valid.') });
    if (blank(r.category)) e.push({ field: 'category', message: t('Choose an expense category.') });
    if (blank(r.description)) e.push({ field: 'description', message: t('Description cannot be empty.') });
    if (!isNum(r.amount) || Number(r.amount) <= 0) e.push({ field: 'amount', message: t('Expense amount must be greater than zero.') });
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
