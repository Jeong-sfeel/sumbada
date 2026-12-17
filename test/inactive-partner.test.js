// 정지된 회원은 차단과 같은 방식으로 다룬다: 저장된 오늘의 추천에서 빼고, 결정·매칭을 만들지 않는다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getTodayPick, decide } from '../server/services/recommend.js';
import { registerPositive } from '../server/services/matching.js';
import { seeded, makeUser, FIXED_NOW } from './helpers.js';

const OPTS = { delayMs: 0 };
const suspend = (db, id) => db.prepare("update users set status='suspended' where id=?").run(id);

test('a saved pick whose candidate was suspended is not shown again and is not replaced by a new pick', async () => {
  const db = await seeded();
  const u = makeUser(db);
  const pick = getTodayPick(db, u, FIXED_NOW).pick;
  suspend(db, pick.candidateId);
  const r = getTodayPick(db, u, FIXED_NOW);
  assert.equal(r.pick, null);
  assert.equal(r.reasonCode, 'no_candidates');
  assert.equal(db.prepare('select count(*) c from daily_picks where user_id=?').get(u).c, 1, 'a new pick must not be created');
});

test('decide on a suspended candidate is refused (409 not_today_pick) and leaves no decision, signal or match', async () => {
  const db = await seeded();
  const u = makeUser(db);
  const pick = getTodayPick(db, u, FIXED_NOW).pick;
  suspend(db, pick.candidateId);
  assert.throws(() => decide(db, u, pick.candidateId, 'accept', null, FIXED_NOW, OPTS), (e) => e.status === 409 && e.code === 'not_today_pick');
  assert.equal(db.prepare('select count(*) c from decisions where from_id=?').get(u).c, 0);
  assert.equal(db.prepare('select count(*) c from learning_events where user_id=?').get(u).c, 0);
  assert.equal(db.prepare('select action from daily_picks where user_id=?').get(u).action, null);
  assert.equal(db.prepare('select count(*) c from matches').get().c, 0);
});

test('registerPositive makes no match and queues no demo answer when the other member is not active', async () => {
  const db = await seeded();
  const a = makeUser(db);
  const b = makeUser(db);
  db.prepare("insert into decisions(from_id, to_id, kind, day_key, created_at) values (?,?,'accept','2026-11-20',?)").run(b, a, FIXED_NOW);
  suspend(db, b);
  assert.equal(registerPositive(db, a, b, FIXED_NOW, OPTS), null);
  assert.equal(db.prepare('select count(*) c from matches').get().c, 0);
  const demo = db.prepare('select id from users where is_demo=1 limit 1').get().id;
  suspend(db, demo);
  assert.equal(registerPositive(db, a, demo, FIXED_NOW, OPTS), null);
  assert.equal(db.prepare('select count(*) c from demo_queue').get().c, 0, 'a suspended demo member must not get a queued answer');
});

test('registerPositive still matches two active members (regression)', async () => {
  const db = await seeded();
  const a = makeUser(db);
  const b = makeUser(db);
  db.prepare("insert into decisions(from_id, to_id, kind, day_key, created_at) values (?,?,'accept','2026-11-20',?)").run(b, a, FIXED_NOW);
  assert.ok(registerPositive(db, a, b, FIXED_NOW, OPTS) > 0);
});

test('the demo answer handler makes no decision row and no match when the demo member or the asker is not active by then', async () => {
  const { setSetting } = await import('../server/services/settings.js');
  const { processDue } = await import('../server/services/counterpart.js');
  for (const who of ['demo', 'asker']) {
    const db = await seeded();
    setSetting(db, 'demo_accept_rate', 1);
    const u = makeUser(db);
    const pick = getTodayPick(db, u, FIXED_NOW).pick;
    decide(db, u, pick.candidateId, 'accept', null, FIXED_NOW, OPTS); // 데모 상대의 응답이 예약된다
    assert.equal(db.prepare("select count(*) c from demo_queue where kind='respond'").get().c, 1);
    suspend(db, who === 'demo' ? pick.candidateId : u);
    processDue(db, FIXED_NOW + 5, {});
    assert.equal(db.prepare('select count(*) c from decisions where from_id=?').get(pick.candidateId).c, 0, `${who}: a decision row was made for a member who is not active`);
    assert.equal(db.prepare('select count(*) c from matches').get().c, 0, who);
  }
});
