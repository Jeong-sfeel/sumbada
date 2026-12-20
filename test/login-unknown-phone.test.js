// 회원 로그인: 가입되지 않은 번호도 비밀번호 해시 검사(scrypt)를 한 번 거친다 (가입 여부에 따라 하는 일이 달라지지 않게)
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { randomBytes } from 'node:crypto';
import { loginUser } from '../server/services/users.js';
import { hashPassword } from '../server/auth/password.js';
import { seeded, makeUser } from './helpers.js';

/** fn 을 실행하는 동안 crypto.scrypt(비동기) 가 불린 횟수를 센다. 끝나면 원래대로 돌려 놓는다. */
async function countScrypt(fn) {
  const spy = mock.method(crypto, 'scrypt');
  syncBuiltinESMExports(); // password.js 의 `import { scrypt }` 가 감시하는 함수를 보게
  try {
    const result = await fn();
    return { calls: spy.mock.callCount(), result };
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
}

async function attempt(db, phone, password) {
  try { await loginUser(db, phone, password); return { ok: true }; } catch (err) { return { status: err.status, code: err.code, message: err.message }; }
}

test('loginUser: an unknown phone number still runs one password hash check, and the answer is the same 401 as a wrong password', async () => {
  const db = await seeded();
  const id = makeUser(db);
  db.prepare('update users set phone=?, password_hash=? where id=?').run('01012124444', await hashPassword(randomBytes(12).toString('hex')), id);

  const unknown = await countScrypt(() => attempt(db, '010-3434-4444', 'wrong-pass-1'));
  const wrong = await countScrypt(() => attempt(db, '010-1212-4444', 'wrong-pass-1'));

  assert.equal(wrong.calls, 1, 'a known number checks the hash once');
  assert.equal(unknown.calls, 1, 'an unknown number checks a hash once too');
  assert.deepEqual(unknown.result, { status: 401, code: 'invalid_credentials', message: '휴대폰 번호 또는 비밀번호가 맞지 않아요.' });
  assert.deepEqual(unknown.result, wrong.result);
});

test('loginUser: a member row without a password hash is still refused (the stand-in hash never lets anyone in)', async () => {
  const db = await seeded();
  const id = makeUser(db);
  db.prepare('update users set phone=?, password_hash=null where id=?').run('01056564444', id);
  const r = await countScrypt(() => attempt(db, '01056564444', ''));
  assert.equal(r.result.status, 401);
  assert.equal(r.result.code, 'invalid_credentials');
  assert.equal(r.calls, 1, 'a member without a stored hash checks the stand-in hash once');
});
