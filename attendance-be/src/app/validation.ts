import { AppError, assert } from './errors';

export function normalizeString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function requiredString(value: unknown, fieldName: string): string {
  const normalized = normalizeString(value);
  assert(normalized.length > 0, 400, `${fieldName} is required.`);
  return normalized;
}

export function optionalString(value: unknown): string {
  return normalizeString(value);
}

export function requiredNumber(value: unknown, fieldName: string): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  assert(Number.isFinite(parsed), 400, `${fieldName} must be a valid number.`);
  return parsed;
}

export function nullableNumber(value: unknown, fieldName: string): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  return requiredNumber(value, fieldName);
}

export function requiredEnum<T extends readonly string[]>(value: unknown, fieldName: string, options: T): T[number] {
  const normalized = requiredString(value, fieldName);
  assert(options.includes(normalized), 400, `${fieldName} must be one of: ${options.join(', ')}.`);
  return normalized as T[number];
}

export function requiredDate(value: unknown, fieldName: string): string {
  const normalized = requiredString(value, fieldName);
  assert(/^\d{4}-\d{2}-\d{2}$/.test(normalized), 400, `${fieldName} must use YYYY-MM-DD format.`);
  return normalized;
}

export function requiredMonth(value: unknown, fieldName: string): string {
  const normalized = requiredString(value, fieldName);
  assert(/^\d{4}-\d{2}$/.test(normalized), 400, `${fieldName} must use YYYY-MM format.`);
  return normalized;
}

export function requiredTime(value: unknown, fieldName: string): string {
  const normalized = requiredString(value, fieldName);
  assert(/^\d{2}:\d{2}$/.test(normalized), 400, `${fieldName} must use HH:mm format.`);
  return normalized;
}

export function requiredTimestamp(value: unknown, fieldName: string): string {
  const normalized = requiredString(value, fieldName);
  const parsed = Date.parse(normalized);
  assert(!Number.isNaN(parsed), 400, `${fieldName} must be a valid ISO timestamp.`);
  return normalized;
}

export function ensureDateRange(fromDate: string, toDate: string, fromField = 'fromDate', toField = 'toDate') {
  assert(fromDate <= toDate, 400, `${fromField} cannot be after ${toField}.`);
}

export function ensureEmail(value: unknown, fieldName: string): string {
  const email = requiredString(value, fieldName).toLowerCase();
  assert(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 400, `${fieldName} must be a valid email.`);
  return email;
}

export function ensurePositiveInteger(value: unknown, fieldName: string): number {
  const parsed = requiredNumber(value, fieldName);
  assert(Number.isInteger(parsed) && parsed > 0, 400, `${fieldName} must be a positive integer.`);
  return parsed;
}

export function requiredBoolean(value: unknown, fieldName: string): boolean {
  if (typeof value !== 'boolean') {
    throw new AppError(400, `${fieldName} must be true or false.`);
  }
  return value;
}
