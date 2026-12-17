// 인증 방식(또는 데모 모드)이 바뀌면 이전 방식으로 받은 인증번호·가입용 토큰은 쓸 수 없다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { startApp, adminLogin, saveSettingsHttp, failOnceOnQuery } from './helpers.js';

const signupBody = (phoneToken) => ({
  phoneToken, realName: '테스터', nickname: '인증시험', gender: 'M', seeking: 'F', birthYear: 2000, district: '해운대구', jobType: 'student',
  password: randomBytes(12).toString('hex'), busanConfirm: true,
});

async function issue(app, phone) {
  const c = app.client();
  const demoCode = (await c.json('POST', '/api/auth/request-code', { target: phone, purpose: 'phone' })).body.demoCode;
  assert.match(demoCode, /^\d{6}$/);
  return { c, demoCode };
}

async function issueToken(app, phone) {
  const { c, demoCode } = await issue(app, phone);
  const v = await c.json('POST', '/api/auth/verify-code', { target: phone, purpose: 'phone', code: demoCode });
  assert.equal(v.status, 200);
  return { c, token: v.body.token };
}

for (const [name, patch] of [['verify_mode demo -> admin', { verify_mode: 'admin' }], ['demo_mode off (demo becomes admin check)', { demo_mode: false }]]) {
  test(`${name}: a code and a signup token issued before the change stop working`, async () => {
    const app = await startApp();
    try {
      const owner = await adminLogin(app.client(), 'owner');
      const code = await issue(app, '01051514444');
      const tok = await issueToken(app, '01052524444');
      assert.equal((await saveSettingsHttp(owner, patch)).status, 200);
      const check = await code.c.json('POST', '/api/auth/verify-code', { target: '01051514444', purpose: 'phone', code: code.demoCode });
      assert.equal(check.status, 400, JSON.stringify(check.body));
      const signup = await tok.c.json('POST', '/api/auth/signup', signupBody(tok.token));
      assert.equal(signup.status, 400, JSON.stringify(signup.body));
      assert.equal(signup.body.error, 'invalid_token');
      assert.equal(app.db.prepare('select count(*) c from users where is_demo=0').get().c, 0);
    } finally { await app.close(); }
  });
}

test('a settings change that does not change the effective mode keeps pending codes alive', async () => {
  const app = await startApp();
  try {
    const owner = await adminLogin(app.client(), 'owner');
    const code = await issue(app, '01053534444');
    assert.equal((await saveSettingsHttp(owner, { interest_daily_limit: 4, verify_mode: 'demo' })).status, 200);
    assert.equal((await code.c.json('POST', '/api/auth/verify-code', { target: '01053534444', purpose: 'phone', code: code.demoCode })).status, 200);
  } finally { await app.close(); }
});

test('leaving admin mode and coming back does not bring old plain codes back to the admin lookup', async () => {
  const app = await startApp();
  try {
    const owner = await adminLogin(app.client(), 'owner');
    await saveSettingsHttp(owner, { verify_mode: 'admin' });
    await app.client().json('POST', '/api/auth/request-code', { target: '01054544444', purpose: 'phone' });
    const mod = await adminLogin(app.client(), 'moderator');
    assert.equal((await mod.json('GET', '/api/admin/verification-codes')).body.items.length, 1);
    // 목록을 보지 않은 채 방식만 바꿨다가 되돌린다
    await saveSettingsHttp(owner, { verify_mode: 'demo' });
    await saveSettingsHttp(owner, { verify_mode: 'admin' });
    assert.deepEqual((await mod.json('GET', '/api/admin/verification-codes')).body.items, []);
    assert.equal(app.db.prepare('select count(*) c from verifications where used_at is null').get().c, 0);
  } finally { await app.close(); }
});

// ----- 관문 ① 3차: 설정 저장은 검사를 먼저 모두 하고, 통과하면 한 번에 확정한다 -----
const verifyCodeOk = async (code) => (await code.c.json('POST', '/api/auth/verify-code', { target: code.phone, purpose: 'phone', code: code.demoCode })).status === 200;

test('a save with a bad key later in the patch stores nothing (400) and keeps the old codes alive', async () => {
  const app = await startApp();
  try {
    const owner = await adminLogin(app.client(), 'owner');
    const code = { ...(await issue(app, '01055564444')), phone: '01055564444' };
    const r = await owner.json('PUT', '/api/admin/settings', { verify_mode: 'admin', not_a_setting: 1 });
    assert.equal(r.status, 400);
    assert.equal((await owner.json('GET', '/api/admin/settings')).body.settings.verify_mode, 'demo', 'the first key must not be saved');
    assert.equal(await verifyCodeOk(code), true, 'the code issued before must still work');
  } finally { await app.close(); }
});

for (const [name, patch] of [
  ['a value that fails its check', { demo_mode: false, interest_daily_limit: 999 }],
  ['a birth year range that is reversed', { demo_mode: false, birth_year_min: 2008, birth_year_max: 2000 }],
  ['a birth year out of range', { verify_mode: 'admin', birth_year_min: 1900 }],
]) {
  test(`a save with ${name} stores nothing and keeps the old codes alive`, async () => {
    const app = await startApp();
    try {
      const owner = await adminLogin(app.client(), 'owner');
      const code = { ...(await issue(app, '01056564444')), phone: '01056564444' };
      const before = (await owner.json('GET', '/api/admin/settings')).body.settings;
      const r = await owner.json('PUT', '/api/admin/settings', patch);
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.deepEqual((await owner.json('GET', '/api/admin/settings')).body.settings, before);
      assert.equal(app.db.prepare('select count(*) c from app_settings').get().c, 0, 'nothing may be written');
      assert.equal(await verifyCodeOk(code), true);
    } finally { await app.close(); }
  });
}

test('a save that changes the mode keeps the settings and the old-code cleanup together: if the cleanup fails, no setting is saved', async () => {
  const app = await startApp();
  try {
    const owner = await adminLogin(app.client(), 'owner');
    const code = { ...(await issue(app, '01057574444')), phone: '01057574444' };
    failOnceOnQuery(app.db, /delete from verifications where used_at is null/);
    const r = await saveSettingsHttp(owner, { interest_daily_limit: 5, verify_mode: 'admin' });
    assert.equal(r.status, 500, JSON.stringify(r.body));
    const s = (await owner.json('GET', '/api/admin/settings')).body.settings;
    assert.equal(s.verify_mode, 'demo');
    assert.equal(s.interest_daily_limit, 3);
    assert.equal(await verifyCodeOk(code), true);
    // 다시 저장하면 둘 다 일어난다
    assert.equal((await saveSettingsHttp(owner, { interest_daily_limit: 5, verify_mode: 'admin' })).status, 200);
    assert.equal(app.db.prepare('select count(*) c from verifications where used_at is null').get().c, 0);
  } finally { await app.close(); }
});
