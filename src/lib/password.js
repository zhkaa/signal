/**
 * Хэширование паролей через scrypt из стандартной библиотеки Node.js.
 * Формат хранения: scrypt$<соль base64>$<хэш base64>
 */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const KEY_LENGTH = 64;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, KEY_LENGTH);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [algorithm, salt, expected] = String(stored ?? '').split('$');
  if (algorithm !== 'scrypt' || !salt || !expected) return false;

  const actual = await scryptAsync(password, Buffer.from(salt, 'base64'), KEY_LENGTH);
  const expectedBuffer = Buffer.from(expected, 'base64');
  return expectedBuffer.length === actual.length && timingSafeEqual(actual, expectedBuffer);
}
