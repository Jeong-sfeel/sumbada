// 차단과 약속: 확정·[만났어요] 거절, 차단하면 진행 중인 약속 취소, 데모 자동 확정 멈춤, 조율 중 차단
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proposeAppointment, confirmAppointment, markMet } from '../server/services/appointments.js';
import { block } from '../server/services/safety.js';
import { getTodayPick, decide } from '../server/services/recommend.js';
import { processDue } from '../server/services/counterpart.js';
import { setSetting } from '../server/services/settings.js';
import { dayKey } from '../server/lib/time.js';
import { seeded, makeUser, startApp, signupViaHttp, FIXED_NOW } from './helpers.js';

const OPTS = { delayMs: 0 };

/** 실제 회원 둘 + 매칭 + 약속 줄을 직접 넣는다 (차단은 blocks 줄을 따로 넣어 시험한다). */
async function pair(status = 'proposed') {
  const db = await seeded();
  const a = makeUser(db);
  const b = makeUser(db);
  const matchId = Number(db.prepare('insert into matches(user_a, user_b, created_at) values (?,?,?)').run(Math.min(a, b), Math.max(a, b), FIXED_NOW).lastInsertRowid);
  const addAppt = (st, startsAt = FIXED_NOW - 3600000, mid = matchId) => Number(db.prepare(`insert into appointments(match_id, slot_key, starts_at, venue_id, reason, status, proposed_by, confirmed_a, confirmed_b, created_at, updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?)`).run(mid, '2026-11-19|lunch', startsAt, 1, '', st, a, 1, st === 'confirmed' || st === 'done' ? 1 : 0, FIXED_NOW, FIXED_NOW).lastInsertRowid);
  return { db, a, b, matchId, apptId: addAppt(status), addAppt };
}
const insertBlock = (db, from, to) => db.prepare('insert into blocks(user_id, target_id, created_at) values (?,?,?)').run(from, to, FIXED_NOW);
const statusOf = (db, id) => db.prepare('select status, confirmed_a, confirmed_b from appointments where id=?').get(id);

test('confirm is refused with 403 blocked when either side blocked the other (status unchanged)', async () => {
  for (const flip of [false, true]) {
    const { db, a, b, apptId } = await pair('proposed');
    if (flip) insertBlock(db, b, a); else insertBlock(db, a, b);
    assert.throws(() => confirmAppointment(db, apptId, flip ? a : b, FIXED_NOW), (e) => e.status === 403 && e.code === 'blocked');
    assert.deepEqual({ ...statusOf(db, apptId) }, { status: 'proposed', confirmed_a: 1, confirmed_b: 0 });
  }
});

test('met is refused with 403 blocked when there is a block between the two (status unchanged)', async () => {
  const { db, a, b, apptId } = await pair('confirmed');
  insertBlock(db, a, b);
  assert.throws(() => markMet(db, apptId, b, FIXED_NOW), (e) => e.status === 403 && e.code === 'blocked');
  assert.equal(statusOf(db, apptId).status, 'confirmed');
});

test('block() cancels the proposed and confirmed appointments of that pair only; done stays done', async () => {
  const { db, a, b, apptId, addAppt } = await pair('proposed');
  const confirmed = addAppt('confirmed');
  const done = addAppt('done');
  const c = makeUser(db);
  const otherMatch = Number(db.prepare('insert into matches(user_a, user_b, created_at) values (?,?,?)').run(Math.min(a, c), Math.max(a, c), FIXED_NOW).lastInsertRowid);
  const others = addAppt('proposed', FIXED_NOW + 86400000, otherMatch);
  block(db, b, a, FIXED_NOW + 1000);
  assert.equal(statusOf(db, apptId).status, 'cancelled');
  assert.equal(statusOf(db, confirmed).status, 'cancelled');
  assert.equal(statusOf(db, done).status, 'done');
  assert.equal(statusOf(db, others).status, 'proposed');
});

test('block() cancels the appointments and records the block in one transaction (if the cancel fails, no block is saved)', async () => {
  const { db, a, b, apptId } = await pair('proposed');
  const original = db.prepare;
  db.prepare = function prepare(sql) {
    if (/update appointments set status='cancelled'/.test(sql)) { delete db.prepare; throw new Error('injected'); }
    return original.call(this, sql);
  };
  assert.throws(() => block(db, a, b, FIXED_NOW), /injected/);
  assert.equal(db.prepare('select count(*) c from blocks').get().c, 0, 'the block was saved although the cancel failed');
  assert.equal(statusOf(db, apptId).status, 'proposed');
});

async function demoMatch() {
  const db = await seeded();
  setSetting(db, 'demo_accept_rate', 1);
  const u = makeUser(db);
  const pick = getTodayPick(db, u, FIXED_NOW).pick;
  decide(db, u, pick.candidateId, 'accept', null, FIXED_NOW, OPTS);
  processDue(db, FIXED_NOW + 1, {});
  const matchId = db.prepare('select id from matches').get().id;
  return { db, u, partner: pick.candidateId, matchId };
}

test('the demo partner does not auto-confirm when a block exists (even if the appointment is still proposed)', async () => {
  const { db, u, partner, matchId } = await demoMatch();
  const appt = proposeAppointment(db, matchId, u, { slotKey: '2026-11-21|evening', venueId: 1 }, FIXED_NOW, OPTS);
  insertBlock(db, u, partner);
  const logged = [];
  const origError = console.error;
  console.error = (...x) => logged.push(x.join(' '));
  try { processDue(db, FIXED_NOW + 5, {}); } finally { console.error = origError; }
  const after = statusOf(db, appt.id);
  assert.equal(after.status, 'proposed');
  assert.equal(after.confirmed_a + after.confirmed_b, 1, 'only the proposer has confirmed');
  assert.deepEqual(logged, [], 'the handler must return quietly instead of throwing');
});

test('the demo partner does nothing for a cancelled appointment, and block() cancels the pending proposal', async () => {
  const { db, u, partner, matchId } = await demoMatch();
  const appt = proposeAppointment(db, matchId, u, { slotKey: '2026-11-21|evening', venueId: 1 }, FIXED_NOW, OPTS);
  block(db, u, partner, FIXED_NOW + 1);
  processDue(db, FIXED_NOW + 5, {});
  assert.equal(statusOf(db, appt.id).status, 'cancelled');
});

test('proposeAppointment refuses a pair with a block, and a pair where either member is not active', async () => {
  const { db, u, partner, matchId } = await demoMatch();
  insertBlock(db, partner, u);
  assert.throws(() => proposeAppointment(db, matchId, u, { slotKey: '2026-11-21|evening', venueId: 1 }, FIXED_NOW, OPTS), (e) => e.status === 403 && e.code === 'blocked');
  db.prepare('delete from blocks').run();
  db.prepare("update users set status='suspended' where id=?").run(partner);
  assert.throws(() => proposeAppointment(db, matchId, u, { slotKey: '2026-11-21|evening', venueId: 1 }, FIXED_NOW, OPTS), (e) => e.status === 403 && e.code === 'member_inactive');
  db.prepare("update users set status='active' where id=?").run(partner);
  db.prepare("update users set status='suspended' where id=?").run(u);
  assert.throws(() => proposeAppointment(db, matchId, u, { slotKey: '2026-11-21|evening', venueId: 1 }, FIXED_NOW, OPTS), (e) => e.status === 403 && e.code === 'member_inactive');
  assert.equal(db.prepare('select count(*) c from appointments').get().c, 0);
});

test('coordinate: if the partner blocks while the agent is working, no appointment is created', async () => {
  const { client, close, db, app } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c);
    const me = db.prepare('select id from users where is_demo=0').get().id;
    setSetting(db, 'demo_accept_rate', 1);
    const pick = (await c.json('GET', '/api/app/today')).body.pick.candidate.id;
    await c.json('POST', '/api/app/today/decide', { candidateId: pick, decision: 'accept' });
    const matchId = (await c.json('GET', '/api/app/matches')).body.items[0].id;
    const slotKey = `${dayKey(Date.now() + 2 * 86400000)}|lunch`;
    const venueId = db.prepare('select id from venues where is_public=1 and visible=1 order by id').get().id;
    const ctx = app.locals.ctx;
    ctx.agent = { ...ctx.agent, async coordinate() {
      await new Promise((r) => setTimeout(r, 5));
      db.prepare('insert into blocks(user_id, target_id, created_at) values (?,?,?)').run(pick, me, Date.now());
      return { proposal: { slotKey, venueId }, message: '제안이에요', slots: [slotKey], mode: 'claude' };
    } };
    const r = await c.json('POST', `/api/app/matches/${matchId}/coordinate`, {});
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal(r.body.error, 'blocked');
    assert.equal(db.prepare('select count(*) c from appointments').get().c, 0);
  } finally { await close(); }
});
