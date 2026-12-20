// 공개 시연판 옵션 DEMO_PHONE_ONLY: 데모 인증일 때 010-0000 으로 시작하는 11자리 번호만 인증번호를 받고 가입된다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { loadConfig } from '../server/config.js';
import { startApp, adminLogin, saveSettingsHttp, makeUser } from './helpers.js';

const MESSAGE = '시연판에서는 010-0000 으로 시작하는 번호만 받아요. 010-0000 뒤에 숫자 네 자리를 아무거나 넣어 주세요.';
const IN_RANGE = '010-0000-4444';
const OUT_RANGE = '010-2345-4444';

const signupBody = (phoneToken, nickname = '시연번호') => ({
  phoneToken, realName: '테스터', nickname, gender: 'M', seeking: 'F', birthYear: 2000, district: '해운대구', jobType: 'student',
  password: randomBytes(12).toString('hex'), busanConfirm: true,
});

const countCodes = (app) => app.db.prepare('select count(*) c from verifications').get().c;

async function tokenFor(c, phone) {
  const r = await c.json('POST', '/api/auth/request-code', { target: phone, purpose: 'phone' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const v = await c.json('POST', '/api/auth/verify-code', { target: phone, purpose: 'phone', code: r.body.demoCode });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  return v.body.token;
}

test('loadConfig: DEMO_PHONE_ONLY is on only when it is exactly 1', () => {
  assert.equal(loadConfig({ DEMO_PHONE_ONLY: '1' }).demoPhoneOnly, true);
  for (const v of [undefined, '', '0', 'true', 'yes', ' 1']) assert.equal(loadConfig(v === undefined ? {} : { DEMO_PHONE_ONLY: v }).demoPhoneOnly, false, String(v));
});

test('on + demo verify: a number outside 010-0000 gets 400 demo_phone_only and no code row', async () => {
  const app = await startApp({ demoPhoneOnly: true });
  try {
    const before = countCodes(app);
    const r = await app.client().json('POST', '/api/auth/request-code', { target: OUT_RANGE, purpose: 'phone' });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.error, 'demo_phone_only');
    assert.equal(r.body.message, MESSAGE);
    assert.equal(r.body.demoCode, undefined);
    assert.equal(countCodes(app), before);
  } finally { await app.close(); }
});

test('on + demo verify: a 010-0000 number still gets a demo code and can sign up', async () => {
  const app = await startApp({ demoPhoneOnly: true });
  try {
    const c = app.client();
    const token = await tokenFor(c, IN_RANGE);
    const s = await c.json('POST', '/api/auth/signup', signupBody(token));
    assert.equal(s.status, 201, JSON.stringify(s.body));
  } finally { await app.close(); }
});

test('on + demo verify: a badly formed number is still invalid_phone first', async () => {
  const app = await startApp({ demoPhoneOnly: true });
  try {
    const r = await app.client().json('POST', '/api/auth/request-code', { target: '12-4444', purpose: 'phone' });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'invalid_phone');
  } finally { await app.close(); }
});

test('signup with a token issued before the option was on is refused the same way whether or not the number is taken', async () => {
  const results = [];
  for (const taken of [false, true]) {
    const off = await startApp();
    const token = await tokenFor(off.client(), OUT_RANGE);
    if (taken) off.db.prepare('update users set phone=? where id=?').run(OUT_RANGE.replace(/\D/g, ''), makeUser(off.db));
    // 같은 DB 를 그대로 두고 옵션만 켠 상태를 흉내 낸다 (서버가 쓰는 설정 값을 바꾼다)
    off.app.locals.ctx.demoPhoneOnly = true;
    try {
      const s = await off.client().json('POST', '/api/auth/signup', signupBody(token, taken ? '가입있음' : '가입없음'));
      results.push({ status: s.status, body: s.body });
      assert.equal(off.db.prepare('select count(*) c from users where phone=?').get(OUT_RANGE.replace(/\D/g, '')).c, taken ? 1 : 0);
    } finally { await off.close(); }
  }
  assert.equal(results[0].status, 400, JSON.stringify(results[0].body));
  assert.equal(results[0].body.error, 'demo_phone_only');
  assert.equal(results[0].body.message, MESSAGE);
  assert.deepEqual(results[1], results[0]);
});

for (const [name, patch] of [['verify_mode admin', { verify_mode: 'admin' }], ['demo_mode off', { demo_mode: false }]]) {
  test(`on + ${name}: the option changes nothing (code request for any number is accepted)`, async () => {
    const app = await startApp({ demoPhoneOnly: true });
    try {
      const owner = await adminLogin(app.client(), 'owner');
      assert.equal((await saveSettingsHttp(owner, patch)).status, 200);
      const r = await app.client().json('POST', '/api/auth/request-code', { target: OUT_RANGE, purpose: 'phone' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.demoCode, undefined);
    } finally { await app.close(); }
  });
}

test('on + demo verify: email verification is unchanged', async () => {
  const app = await startApp({ demoPhoneOnly: true });
  try {
    const r = await app.client().json('POST', '/api/auth/request-code', { target: 'tester@example.com', purpose: 'email' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.demoCode, /^\d{6}$/);
  } finally { await app.close(); }
});

test('off (default): any well-formed number gets a demo code and signs up as before', async () => {
  const app = await startApp({ demoPhoneOnly: false });
  try {
    const c = app.client();
    const token = await tokenFor(c, OUT_RANGE);
    const s = await c.json('POST', '/api/auth/signup', signupBody(token));
    assert.equal(s.status, 201, JSON.stringify(s.body));
  } finally { await app.close(); }
});
