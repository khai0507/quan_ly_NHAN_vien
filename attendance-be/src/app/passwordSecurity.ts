import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

import { assert } from './errors';

const scrypt = promisify(scryptCallback);
const PASSWORD_PREFIX = 'scrypt';
const SCRYPT_KEYLEN = 64;
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_POLICY_MESSAGE = 'Password must be at least 8 characters and include uppercase, lowercase, number, and special character.';

function splitStoredPassword(value: string) {
  const parts = value.split('$');
  if (parts.length !== 4 || parts[0] !== PASSWORD_PREFIX) {
    return null;
  }

  return {
    algorithm: parts[0],
    salt: parts[1],
    keylen: Number(parts[2]),
    hash: parts[3]
  };
}

export function isPasswordHash(value: string): boolean {
  return splitStoredPassword(value) !== null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = (await scrypt(password, salt, SCRYPT_KEYLEN)) as Buffer;
  return `${PASSWORD_PREFIX}$${salt}$${SCRYPT_KEYLEN}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedPassword: string): Promise<{ matches: boolean; needsMigration: boolean }> {
  const parsed = splitStoredPassword(storedPassword);
  if (!parsed) {
    return { matches: password === storedPassword, needsMigration: password === storedPassword };
  }

  const derived = (await scrypt(password, parsed.salt, parsed.keylen)) as Buffer;
  const storedBuffer = Buffer.from(parsed.hash, 'hex');
  if (storedBuffer.length !== derived.length) {
    return { matches: false, needsMigration: false };
  }

  return {
    matches: timingSafeEqual(storedBuffer, derived),
    needsMigration: false
  };
}

export function assertPasswordPolicy(password: string, fieldName = 'password'): string {
  const normalized = typeof password === 'string' ? password : '';
  assert(normalized.length >= PASSWORD_MIN_LENGTH, 400, `${fieldName}: ${PASSWORD_POLICY_MESSAGE}`);
  assert(/[a-z]/.test(normalized), 400, `${fieldName}: ${PASSWORD_POLICY_MESSAGE}`);
  assert(/[A-Z]/.test(normalized), 400, `${fieldName}: ${PASSWORD_POLICY_MESSAGE}`);
  assert(/\d/.test(normalized), 400, `${fieldName}: ${PASSWORD_POLICY_MESSAGE}`);
  assert(/[^A-Za-z0-9]/.test(normalized), 400, `${fieldName}: ${PASSWORD_POLICY_MESSAGE}`);
  return normalized;
}

export async function ensurePasswordHash(passwordOrHash: string, fieldName = 'password'): Promise<string> {
  if (isPasswordHash(passwordOrHash)) {
    return passwordOrHash;
  }

  assertPasswordPolicy(passwordOrHash, fieldName);
  return hashPassword(passwordOrHash);
}
