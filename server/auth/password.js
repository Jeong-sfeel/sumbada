// 비밀번호 해시 (scrypt + 무작위 솔트)
import { scrypt, scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';

const PARAMS = { N: 16384, r: 8, p: 1 };
const KEYLEN = 64;

/**
 * 대신 검사할 해시: 로그인에서 그 번호의 회원이 없을 때도 같은 scrypt 검사를 한 번 하게 쓴다 (결과는 버린다).
 * 프로세스마다 무작위 비밀번호·솔트로 한 번만 만들고, 그 비밀번호는 어디에도 남기지 않는다. 형식·매개변수·길이는 hashPassword 와 같다.
 */
export const STAND_IN_HASH = (() => {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(randomBytes(32), salt, KEYLEN, PARAMS).toString('hex')}`;
})();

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
