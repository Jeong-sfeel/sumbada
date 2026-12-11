// 비밀번호 해시 (scrypt + 무작위 솔트)
import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';

const PARAMS = { N: 16384, r: 8, p: 1 };
const KEYLEN = 64;

function scryptAsync(pw, salt) {
  return new Promise((resolve, reject) => {
    scrypt(pw, salt, KEYLEN, PARAMS, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(pw) {
  const salt = randomBytes(16);
  const key = await scryptAsync(String(pw), salt);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

export async function verifyPassword(pw, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  if (expected.length !== KEYLEN) return false;
  const key = await scryptAsync(String(pw), salt);
  return timingSafeEqual(key, expected);
}
