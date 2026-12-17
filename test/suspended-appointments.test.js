// 정지와 약속: 한쪽이 정지되면 확정·[만났어요]도 막고, 데모 상대의 자동 확정도 멈춘다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proposeAppointment, confirmAppointment, markMet, autoComplete } from '../server/services/appointments.js';
import { getTodayPick, decide } from '../server/services/recommend.js';
import { processDue } from '../server/services/counterpart.js';
import { setSetting } from '../server/services/settings.js';
import { seeded, makeUser, FIXED_NOW } from './helpers.js';

const OPTS = { delayMs: 0 };
const suspend = (db, id) => db.prepare("update users set status='suspended' where id=?").run(id);
const statusOf = (db, id) => ({ ...db.prepare('select status, confirmed_a, confirmed_b from appointments where id=?').get(id) });

async function pair(status = 'proposed') {
  const db = await seeded();
  const a = makeUser(db);
  const b = makeUser(db);
  const lo = Math.min(a, b);
  const matchId = Number(db.prepare('insert into matches(user_a, user_b, created_at) values (?,?,?)').run(lo, Math.max(a, b), FIXED_NOW).lastInsertRowid);
  const apptId = Number(db.prepare(`insert into appointments(match_id, slot_key, starts_at, venue_id, reason, status, proposed_by, confirmed_a, confirmed_b, created_at, updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?)`).run(matchId, '2026-11-19|lunch', FIXED_NOW - 3600000, 1, '', status, a, 1, status === 'proposed' ? 0 : 1, FIXED_NOW, FIXED_NOW).lastInsertRowid);
  return { db, a, b, matchId, apptId };
}

test('[9] confirm is refused with 403 member_inactive when the other member was suspended after the proposal (nothing changes)', async () => {
  for (const suspended of ['partner', 'self']) {
    const { db, a, b, apptId } = await pair('proposed');
    suspend(db, suspended === 'partner' ? a : b);
    assert.throws(() => confirmAppointment(db, apptId, b, FIXED_NOW), (e) => e.status === 403 && e.code === 'member_inactive', suspended);
    assert.deepEqual(statusOf(db, apptId), { status: 'proposed', confirmed_a: 1, confirmed_b: 0 });
  }
});

test('[9] confirm of an appointment that is already confirmed is also refused while a member is suspended (the check comes before the early return)', async () => {
  const { db, a, b, apptId } = await pair('confirmed');
  suspend(db, a);
  assert.throws(() => confirmAppointment(db, apptId, b, FIXED_NOW), (e) => e.status === 403 && e.code === 'member_inactive');
});

test('[9] met is refused with 403 member_inactive when either member is suspended (status unchanged)', async () => {
  const { db, a, b, apptId } = await pair('confirmed');
  suspend(db, a);
  assert.throws(() => markMet(db, apptId, b, FIXED_NOW), (e) => e.status === 403 && e.code === 'member_inactive');
  assert.equal(statusOf(db, apptId).status, 'confirmed');
});

test('[9] with both members active, confirm and met still work', async () => {
  const { db, a, b, apptId } = await pair('proposed');
  assert.equal(confirmAppointment(db, apptId, b, FIXED_NOW).status, 'confirmed');
  assert.equal(markMet(db, apptId, a, FIXED_NOW).status, 'done');
});

async function demoMatch() {
  const db = await seeded();
  setSetting(db, 'demo_accept_rate', 1);
  const u = makeUser(db);
  const pick = getTodayPick(db, u, FIXED_NOW).pick;
  decide(db, u, pick.candidateId, 'accept', null, FIXED_NOW, OPTS);
  processDue(db, FIXED_NOW + 1, {});
  return { db, u, partner: pick.candidateId, matchId: db.prepare('select id from matches').get().id };
}

for (const who of ['member', 'demo']) {
  test(`[9] the demo partner does not auto-confirm when the ${who} was suspended after the proposal, and nothing is logged as an error`, async () => {
    const { db, u, partner, matchId } = await demoMatch();
    const appt = proposeAppointment(db, matchId, u, { slotKey: '2026-11-21|evening', venueId: 1 }, FIXED_NOW, OPTS);
    suspend(db, who === 'member' ? u : partner);
    const logged = [];
    const origError = console.error;
    console.error = (...x) => logged.push(x.join(' '));
    try { processDue(db, FIXED_NOW + 5, {}); } finally { console.error = origError; }
    const after = statusOf(db, appt.id);
    assert.equal(after.status, 'proposed');
    assert.equal(after.confirmed_a + after.confirmed_b, 1, 'only the proposer has confirmed');
    assert.deepEqual(logged, [], 'a quiet skip must not log an error');
  });
}

test('[9] the demo partner still auto-confirms when both are active', async () => {
  const { db, u, matchId } = await demoMatch();
  const appt = proposeAppointment(db, matchId, u, { slotKey: '2026-11-21|evening', venueId: 1 }, FIXED_NOW, OPTS);
  processDue(db, FIXED_NOW + 5, {});
  assert.equal(statusOf(db, appt.id).status, 'confirmed');
});

// ----- [6] 시간이 지난 약속의 자동 완료는 정지된 회원이 낀 약속을 건너뛴다
for (const who of ['a', 'b']) {
  test(`[6] autoComplete leaves a past confirmed appointment alone when member ${who} is suspended (quiet skip), and completes the others`, async () => {
    const { db, a, b, apptId } = await pair('confirmed');
    suspend(db, who === 'a' ? a : b);
    assert.equal(autoComplete(db, FIXED_NOW), 0);
    assert.equal(statusOf(db, apptId).status, 'confirmed', 'a suspended member\'s appointment must not be completed automatically');
  });
}

test('[6] autoComplete still completes a past confirmed appointment when both members are active, and counts only those', async () => {
  const { db, a, b, apptId } = await pair('confirmed');
  const c = makeUser(db);
  const d = makeUser(db);
  const matchId = Number(db.prepare('insert into matches(user_a, user_b, created_at) values (?,?,?)').run(Math.min(c, d), Math.max(c, d), FIXED_NOW).lastInsertRowid);
  const second = Number(db.prepare(`insert into appointments(match_id, slot_key, starts_at, venue_id, reason, status, proposed_by, confirmed_a, confirmed_b, created_at, updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?)`).run(matchId, '2026-11-19|dinner', FIXED_NOW - 3600000, 1, '', 'confirmed', c, 1, 1, FIXED_NOW, FIXED_NOW).lastInsertRowid);
  suspend(db, a);
  assert.equal(autoComplete(db, FIXED_NOW), 1, 'only the pair with two active members is completed');
  assert.equal(statusOf(db, apptId).status, 'confirmed');
  assert.equal(statusOf(db, second).status, 'done');
  void b;
});
