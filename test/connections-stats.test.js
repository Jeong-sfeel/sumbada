// 연결 요금 통계 (getStats(db, now).connections) 와 홈페이지 응답의 요금 값 (GET /api/site 의 pricing)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStats } from '../server/services/stats.js';
import { createMatch, findMatch } from '../server/services/matching.js';
import { setSetting } from '../server/services/settings.js';
import { connectionView, pressConnect, cancelConnect, openAllOnFeeOff } from '../server/services/connections.js';
import { seeded, makeUser, enableFee, FIXED_NOW, startApp, adminLogin, saveSettingsHttp } from './helpers.js';

const T0 = FIXED_NOW;
const DAY = 86400000;
const F = { gender: 'F', seeking: 'M' };
const DEMO_F = { gender: 'F', seeking: 'M', is_demo: 1 };
const view = (db, a, b, userId, now) => connectionView(db, findMatch(db, a, b), userId, now);
const press = (db, a, b, userId, now) => {
  const v = view(db, a, b, userId, now);
  return pressConnect(db, findMatch(db, a, b), userId, { status: v.status, pressed: v.pressed, quote: v.quote }, now);
};
const statusOf = (db, a, b) => db.prepare('select status, round, a_pressed_at, b_pressed_at from connections where match_id=?').get(findMatch(db, a, b).id);
const EMPTY = { enabled: false, waiting: { real: 0, demo: 0 }, connected: { real: 0, demo: 0 }, expired: { real: 0, demo: 0 }, paid: { count: 0, sum: 0 }, trialPaid: { count: 0, sum: 0 }, free: { real: 0, trial: 0 } };

test('with the fee off and no rows, stats.connections is all zero and enabled is false', async () => {
  const db = await seeded();
  assert.deepEqual(getStats(db, T0).connections, EMPTY);
});

test('stats split real and demo pairs, paid and trial payments, and count free payment rows per person', async () => {
  const db = await seeded();
  enableFee(db, { connection_free_count: 1 });
  const pair = () => [makeUser(db), makeUser(db, F)];
  // 무료 1회가 남아 있을 때: 실제 쌍 연결 (free 2줄), 가상 상대 연결 (free 1줄, 체험)
  const [a, b] = pair(); createMatch(db, a, b, T0); press(db, a, b, a, T0); press(db, a, b, b, T0);
  const q = makeUser(db); const r = makeUser(db, DEMO_F); createMatch(db, q, r, T0); press(db, q, r, q, T0);
  // 무료 0회: 실제 쌍 연결 (paid 4900 × 2), 가상 상대 연결 (paid 4900, 체험)
  setSetting(db, 'connection_free_count', 0);
  const [c, d] = pair(); createMatch(db, c, d, T0); press(db, c, d, c, T0); press(db, c, d, d, T0);
  const e = makeUser(db); const f = makeUser(db, DEMO_F); createMatch(db, e, f, T0); press(db, e, f, e, T0);
  // 기다리는 줄: 실제 쌍 회차 1 (한쪽이 누름), 가상 상대 회차 1 (아무도 누르지 않음)
  const [g, h] = pair(); createMatch(db, g, h, T0); press(db, g, h, g, T0);
  const k = makeUser(db); const l = makeUser(db, DEMO_F); createMatch(db, k, l, T0);
  // 닫힌 줄: 마감이 T0 + 1000 이라 통계를 읽는 때 (T0 + 2000) 에는 지났다. T0 의 누르기들이 마감을 적용할 때는 아직 전이라 표에는 waiting 으로 남아 있다
  const [o, p] = pair(); createMatch(db, o, p, T0 - 3 * DAY + 1000);
  // 다시 연 사람이 취소한 줄 (waiting, 회차 2, 누름 없음) → 닫힘으로 센다
  const [i, j] = pair(); createMatch(db, i, j, T0 - 4 * DAY); press(db, i, j, i, T0);
  const vi = view(db, i, j, i, T0); cancelConnect(db, findMatch(db, i, j), i, { status: vi.status, pressed: vi.pressed, pressSeq: vi.pressSeq }, T0);
  // 다시 연 사람이 누른 채인 줄 (waiting, 회차 2, 한쪽 누름) → 기다림으로 센다
  const [m, n] = pair(); createMatch(db, m, n, T0 - 4 * DAY); press(db, m, n, m, T0);

  assert.equal(statusOf(db, o, p).status, 'waiting', 'the due row is still waiting in the table before stats');
  assert.deepEqual({ ...statusOf(db, i, j) }, { status: 'waiting', round: 2, a_pressed_at: null, b_pressed_at: null });
  assert.equal(statusOf(db, m, n).round, 2);
  const s = getStats(db, T0 + 2000).connections;
  assert.deepEqual(s, {
    enabled: true,
    waiting: { real: 2, demo: 1 },
    connected: { real: 2, demo: 2 },
    expired: { real: 2, demo: 0 },
    paid: { count: 2, sum: 9800 },
    trialPaid: { count: 1, sum: 4900 },
    free: { real: 2, trial: 1 },
  });
  assert.equal(statusOf(db, o, p).status, 'expired', 'stats applied the deadline to the table');
});

test('rows opened by turning the fee off count as connected but not as payments', async () => {
  const db = await seeded();
  enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F); createMatch(db, a, b, T0); press(db, a, b, a, T0);
  const c = makeUser(db); const d = makeUser(db, DEMO_F); createMatch(db, c, d, T0);
  setSetting(db, 'connection_fee_enabled', false);
  assert.equal(openAllOnFeeOff(db, T0 + 1000), 2);
  assert.deepEqual(getStats(db, T0 + 2000).connections, { ...EMPTY, connected: { real: 1, demo: 1 } });
});

test('/api/site: pricing is null when the fee is off, and carries the settings when on (published page, draft preview and version preview)', async () => {
  const s = await startApp();
  try {
    const { client } = s;
    const owner = await adminLogin(client(), 'owner');
    const pages = async () => [
      (await client().json('GET', '/api/site')).body,
      (await owner.json('GET', '/api/site?preview=draft')).body,
      (await owner.json('GET', '/api/site?preview=v1')).body,
    ];
    for (const body of await pages()) {
      assert.ok(body.doc, JSON.stringify(body).slice(0, 120));
      assert.ok(Object.hasOwn(body, 'pricing') && body.pricing === null, JSON.stringify(body.pricing));
    }
    assert.equal((await saveSettingsHttp(owner, { connection_fee_enabled: true })).status, 200);
    for (const body of await pages()) assert.deepEqual(body.pricing, { amount: 4900, freeCount: 1, waitDays: 3, demoMode: true });
    assert.equal((await saveSettingsHttp(owner, { connection_fee_amount: 0, connection_free_count: 0, connection_wait_days: 7, demo_mode: false })).status, 200);
    for (const body of await pages()) assert.deepEqual(body.pricing, { amount: 0, freeCount: 0, waitDays: 7, demoMode: false });
  } finally { await s.close(); }
});
