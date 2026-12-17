// [8b-S10] 설정 저장(PUT /api/admin/settings)은 화면이 읽어 온 값(base)을 함께 받는다.
// base 는 이번에 보내는 키들의 '읽어 온 값'이다. 없거나 보내는 키가 base 에 빠져 있으면 400 base_required, 서버의 지금 값이 base 와 하나라도 다르면 409 settings_changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, adminLogin } from './helpers.js';

const CHANGED = '그 사이 다른 곳에서 설정이 바뀌었어요. 값을 확인한 뒤 다시 저장해 주세요.';
const stored = (db) => db.prepare('select key from app_settings order by key').all().map((r) => r.key);

test('[8b-S10] a save without base is 400 base_required and saves nothing', async () => {
  const { client, close, db } = await startApp();
  try {
    const owner = await adminLogin(client(), 'owner');
    const r = await owner.json('PUT', '/api/admin/settings', { interest_daily_limit: 7 });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'base_required');
    assert.equal((await owner.json('GET', '/api/admin/settings')).body.settings.interest_daily_limit, 3);
    for (const bad of [null, [], 'x', 5, { demo_mode: true }]) { // base 가 객체가 아니거나 보내는 키가 빠져 있다
      const r2 = await owner.json('PUT', '/api/admin/settings', { interest_daily_limit: 7, base: bad });
      assert.equal(r2.status, 400, JSON.stringify(bad));
      assert.equal(r2.body.error, 'base_required', JSON.stringify(bad));
    }
    assert.equal((await owner.json('GET', '/api/admin/settings')).body.settings.interest_daily_limit, 3);
    assert.ok(!stored(db).includes('interest_daily_limit'));
  } finally { await close(); }
});

test('[8b-S10] a save with the values it read passes, and base itself is never stored as a setting', async () => {
  const { client, close, db } = await startApp();
  try {
    const owner = await adminLogin(client(), 'owner');
    const read = (await owner.json('GET', '/api/admin/settings')).body.settings;
    const r = await owner.json('PUT', '/api/admin/settings', { interest_daily_limit: 7, demo_accept_rate: 0.5, base: { interest_daily_limit: read.interest_daily_limit, demo_accept_rate: read.demo_accept_rate, verify_mode: 'ignored extra key' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.settings.interest_daily_limit, 7);
    assert.equal('base' in r.body.settings, false);
    assert.ok(!stored(db).includes('base'));
    const audit = JSON.parse(db.prepare("select detail from audit_log where action='settings.update' order by id desc limit 1").get().detail);
    assert.deepEqual(audit, { interest_daily_limit: 7, demo_accept_rate: 0.5 }, 'the audit entry holds the changed values, not base');
  } finally { await close(); }
});

test('[8b-S10] two owners: the window that read the old values gets 409 settings_changed and none of its keys are saved; keys the other save did not touch do not conflict', async () => {
  const { client, close } = await startApp();
  try {
    const a = await adminLogin(client(), 'owner');
    const b = a; // 두 창은 같은 로그인으로도 흉내 낼 수 있다 (비교하는 것은 로그인이 아니라 창이 읽어 온 값)
    const opened = (await b.json('GET', '/api/admin/settings')).body.settings; // B 가 화면을 연다
    assert.equal((await a.json('PUT', '/api/admin/settings', { demo_accept_rate: 0.9, base: { demo_accept_rate: opened.demo_accept_rate } })).status, 200);
    const stale = await b.json('PUT', '/api/admin/settings', { demo_accept_rate: 0.1, interest_daily_limit: 9, base: { demo_accept_rate: opened.demo_accept_rate, interest_daily_limit: opened.interest_daily_limit } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'settings_changed');
    assert.equal(stale.body.message, CHANGED);
    const now = (await b.json('GET', '/api/admin/settings')).body.settings;
    assert.equal(now.demo_accept_rate, 0.9, 'A\'s value is kept');
    assert.equal(now.interest_daily_limit, opened.interest_daily_limit, 'no key of the stale save was written');
    // A 가 건드리지 않은 키만 보내는 저장은 충돌하지 않는다
    assert.equal((await b.json('PUT', '/api/admin/settings', { interest_daily_limit: 9, base: { interest_daily_limit: opened.interest_daily_limit } })).status, 200);
    assert.equal((await b.json('GET', '/api/admin/settings')).body.settings.demo_accept_rate, 0.9);
  } finally { await close(); }
});

test('[8b-S10] an invalid key or value is still 400 invalid_setting (even without base) and saves nothing; a wrong value does not turn into a conflict', async () => {
  const { client, close } = await startApp();
  try {
    const owner = await adminLogin(client(), 'owner');
    const r = await owner.json('PUT', '/api/admin/settings', { interest_daily_limit: 8, not_a_setting: 1 });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'invalid_setting');
    assert.equal((await owner.json('PUT', '/api/admin/settings', { verify_mode: 'nope', base: { verify_mode: 'demo' } })).body.error, 'invalid_setting');
    assert.equal((await owner.json('GET', '/api/admin/settings')).body.settings.interest_daily_limit, 3);
  } finally { await close(); }
});

test('[8b-S10] the comparison and the save are one transaction: a key that is checked cannot change between the check and the write (source check: both run inside tx)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../server/routes/admin/system.js', import.meta.url), 'utf8');
  const put = src.slice(src.indexOf("r.put('/settings'"), src.indexOf('// ----- 관리자 계정'));
  const txBody = put.slice(put.indexOf('tx(db, () => {'));
  assert.ok(txBody.includes('getAllSettings(db)') && txBody.includes('assertSettingsSeen') && txBody.includes('setSetting('), 'read, compare and write are inside the transaction');
  assert.ok(put.indexOf('tx(db, () => {') < put.indexOf('assertSettingsSeen'), 'the comparison comes after the transaction starts');
});
