// 회원 로그인 중에 그 회원의 번호나 비밀번호가 바뀌면 로그인하지 않는다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { hashPassword } from '../server/auth/password.js';
import { startApp, signupViaHttp, onceAfterQuery } from './helpers.js';

async function setup() {
  const app = await startApp();
  await signupViaHttp(app.client(), { phone: '01044444444', nickname: '경쟁시험' });
  const password = randomBytes(12).toString('hex');
  app.db.prepare('update users set password_hash=? where phone=?').run(await hashPassword(password), '01044444444');
  return { ...app, password };
}

for (const [name, change] of [
  ['password hash', async () => ({ sql: 'update users set password_hash=? where phone=?', args: [await hashPassword(randomBytes(12).toString('hex')), '01044444444'] })],
  ['phone number', async () => ({ sql: 'update users set phone=? where phone=?', args: ['01033334444', '01044444444'] })],
]) {
  test(`user login: ${name} changed during the password check -> 401 and no session`, async () => {
    const { client, db, close, password } = await setup();
    try {
      const { sql, args } = await change();
      onceAfterQuery(db, /select \* from users where phone=\?/, () => db.prepare(sql).run(...args));
      const r = await client().json('POST', '/api/auth/login', { phone: '01044444444', password });
      assert.equal(db.prepare('select count(*) c from users where phone in (?, ?)').get('01033334444', '01044444444').c, 1);
      assert.equal(r.status, 401, JSON.stringify(r.body));
      assert.equal(r.body.error, 'invalid_credentials');
      assert.equal(db.prepare('select count(*) c from user_sessions').get().c, 1); // 가입 때 만든 세션 하나만
    } finally { await close(); }
  });
}

test('user login: an untouched account still logs in', async () => {
  const { client, close, password } = await setup();
  try {
    const r = await client().json('POST', '/api/auth/login', { phone: '010-4444-4444', password });
    assert.equal(r.status, 200);
  } finally { await close(); }
});
