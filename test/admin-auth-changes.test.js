// 관리자 비밀번호를 바꾸거나 검사하는 동안 일어나는 일: 다른 세션 정리, 검사 중 비밀번호가 바뀐 경우
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { hashPassword } from '../server/auth/password.js';
import { startApp, adminLogin, onceAfterQuery, failOnceOnQuery, TEST_ADMIN_PASSWORDS, CHANGED_ADMIN_PASSWORDS } from './helpers.js';

const login = async (c, username) => {
  const r = await c.json('POST', '/api/admin/auth/login', { username, password: TEST_ADMIN_PASSWORDS[username] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  c.setCsrf(r.body.csrf);
  return r;
};

test('changing the password ends every other session of that admin, keeps the current one, and leaves other admins alone', async () => {
  const { client, close } = await startApp();
  try {
    const a = client();
    const b = client();
    const other = client();
    await login(a, 'editor');
    await login(b, 'editor'); // 같은 초기 비밀번호로 연 두 번째 세션
    await login(other, 'owner');
    assert.equal((await b.json('GET', '/api/admin/auth/me')).status, 200);
    const r = await a.json('POST', '/api/admin/auth/change-password', { current: TEST_ADMIN_PASSWORDS.editor, next: CHANGED_ADMIN_PASSWORDS.editor });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const me = await b.json('GET', '/api/admin/auth/me');
    assert.equal(me.status, 401);
    assert.equal(me.body.error, 'admin_login_required');
    assert.equal((await b.json('GET', '/api/admin/content')).status, 401);
    assert.equal((await a.json('GET', '/api/admin/auth/me')).status, 200);
    assert.equal((await a.json('GET', '/api/admin/content')).status, 200); // 바꾼 쪽은 계속 쓴다
    assert.equal((await other.json('GET', '/api/admin/auth/me')).status, 200); // 다른 관리자의 세션은 그대로
  } finally { await close(); }
});

test('login: a password change during the check makes the login fail and opens no session', async () => {
  const { client, db, close } = await startApp();
  try {
    const injected = await hashPassword(randomBytes(12).toString('hex'));
    // 핸들러가 관리자 줄을 읽은 직후(비밀번호를 검사하는 동안) 다른 요청이 비밀번호를 바꾼 상황
    onceAfterQuery(db, /select \* from admins where username=\?/, () => db.prepare("update admins set password_hash=? where username='editor'").run(injected));
    const r = await client().json('POST', '/api/admin/auth/login', { username: 'editor', password: TEST_ADMIN_PASSWORDS.editor });
    assert.equal(db.prepare("select password_hash from admins where username='editor'").get().password_hash, injected, 'injection did not run');
    assert.equal(r.status, 401);
    assert.equal(r.body.error, 'invalid_credentials');
    assert.equal(db.prepare('select count(*) c from admin_sessions').get().c, 0);
  } finally { await close(); }
});

test('change-password: if the password changed during the check, answer 409 and keep the newer password', async () => {
  const { client, db, close } = await startApp();
  try {
    const c = client();
    await login(c, 'editor');
    const injected = await hashPassword(randomBytes(12).toString('hex'));
    onceAfterQuery(db, /select \* from admins where id=\?/, () => db.prepare("update admins set password_hash=? where username='editor'").run(injected));
    const r = await c.json('POST', '/api/admin/auth/change-password', { current: TEST_ADMIN_PASSWORDS.editor, next: CHANGED_ADMIN_PASSWORDS.editor });
    assert.equal(db.prepare("select password_hash from admins where username='editor'").get().password_hash, injected, 'the newer password was overwritten or the injection did not run');
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'password_changed');
    assert.match(r.body.message, /그 사이 비밀번호가 바뀌었어요/);
    assert.equal(db.prepare("select must_change_pw from admins where username='editor'").get().must_change_pw, 1);
  } finally { await close(); }
});

// ----- 관문 ① 3차: 비밀번호를 바꾸는 문장과 세션을 끊는 문장은 한 번에 확정된다 -----

test('change-password: if ending the other sessions fails, the password is not changed either (one transaction)', async () => {
  const { client, db, close } = await startApp();
  try {
    const a = client();
    const b = client();
    await login(a, 'editor');
    await login(b, 'editor');
    const before = db.prepare("select password_hash, must_change_pw from admins where username='editor'").get();
    failOnceOnQuery(db, /delete from admin_sessions where admin_id=\? and token_hash/);
    const r = await a.json('POST', '/api/admin/auth/change-password', { current: TEST_ADMIN_PASSWORDS.editor, next: CHANGED_ADMIN_PASSWORDS.editor });
    assert.equal(r.status, 500, JSON.stringify(r.body));
    const after = db.prepare("select password_hash, must_change_pw from admins where username='editor'").get();
    assert.equal(after.password_hash, before.password_hash, 'the password changed although the session cleanup failed');
    assert.equal(after.must_change_pw, before.must_change_pw);
    assert.equal(db.prepare("select count(*) c from admin_sessions s join admins a on a.id=s.admin_id where a.username='editor'").get().c, 2);
  } finally { await close(); }
});

test('reset-password: if ending the sessions fails, the temporary password is not set either (one transaction)', async () => {
  const { client, db, close } = await startApp();
  try {
    const owner = await adminLogin(client(), 'owner');
    const editor = client();
    await login(editor, 'editor');
    const id = db.prepare("select id from admins where username='editor'").get().id;
    const before = db.prepare('select password_hash, must_change_pw, failed_count from admins where id=?').get(id);
    failOnceOnQuery(db, /delete from admin_sessions where admin_id=\?\s*$/);
    const r = await owner.json('POST', `/api/admin/admins/${id}/reset-password`, {});
    assert.equal(r.status, 500, JSON.stringify(r.body));
    assert.deepEqual({ ...db.prepare('select password_hash, must_change_pw, failed_count from admins where id=?').get(id) }, { ...before }, 'the password was reset although the session cleanup failed');
    assert.equal((await editor.json('GET', '/api/admin/auth/me')).status, 200); // 세션도 그대로
    // 정상일 때는 둘 다 일어난다
    const ok = await owner.json('POST', `/api/admin/admins/${id}/reset-password`, {});
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(ok.body.tempPassword);
    assert.equal((await editor.json('GET', '/api/admin/auth/me')).status, 401);
    assert.equal((await owner.json('POST', '/api/admin/admins/999999/reset-password', {})).status, 404);
  } finally { await close(); }
});
