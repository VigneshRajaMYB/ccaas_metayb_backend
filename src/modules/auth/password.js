import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const KEY_LENGTH = 64;
const DUMMY_HASH = `${randomBytes(16).toString('hex')}:${Buffer.alloc(KEY_LENGTH).toString('hex')}`;

/**
 * Hash a plaintext password using scrypt with a random 16-byte hex salt.
 */
export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await deriveKey(password, salt, KEY_LENGTH);
  return `${salt}:${key.toString('hex')}`;
}

/**
 * Verify a plaintext password against a stored `salt:hash` string in constant time.
 */
export async function verifyPassword(password, storedHash) {
  const [salt, storedKey] = (storedHash ?? DUMMY_HASH).split(':');
  const key = await deriveKey(password, salt, KEY_LENGTH);
  return Boolean(storedHash) && timingSafeEqual(key, Buffer.from(storedKey, 'hex'));
}
