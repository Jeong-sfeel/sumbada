// [8b-S5] 신고의 matchId 는 숫자이고, 신고한 사람이 참여한 대화방이며, 신고 대상이 그 대화방의 상대여야 한다. 자기 자신은 신고할 수 없다. 차단도 없는 회원은 차단할 수 없다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { report, block } from '../server/services/safety.js';
import { startApp, signupViaHttp, makeUser, seeded, FIXED_NOW } from './helpers.js';

function matchOf(db, a, b) {
  return Number(db.prepare('insert into matches(user_a, user_b, created_at) values (?,?,?)').run(Math.min(a, b), Math.max(a, b), FIXED_NOW).lastInsertRowid);
}
async function memberClient() {
  const made = await startApp();
  const me = made.client();
  await signupViaHttp(me);
  const meId = (await me.json('GET', '/api/app/me')).body.user.id;
  return { ...made, me, meId };
}

test('[8b-S5] report: a non-number matchId (object, array, text, zero, negative, fraction) is 400 invalid_matchId, never a 500, and nothing is saved', async () => {
  const { me, db, close } = await memberClient();
  try {
    const other = makeUser(db);
    for (const bad of [{}, { a: 1 }, [1], 'abc', '1; drop', 0, -1, 1.5, true]) {
      const r = await me.json('POST', '/api/app/reports', { targetId: other, matchId: bad, reason: 'fake', detail: '' });
      assert.equal(r.status, 400, JSON.stringify(bad));
      assert.equal(r.body.error, 'invalid_matchId', JSON.stringify(bad));
    }
    assert.equal(db.prepare('select count(*) c from reports').get().c, 0);
  } finally { await close(); }
});

test('[8b-S5] report: the match must be the reporter\'s own conversation and the target its other member', async () => {
  const { me, meId, db, close } = await memberClient();
  try {
    const partner = makeUser(db);
    const stranger = makeUser(db);
    const third = makeUser(db);
    const mine = matchOf(db, meId, partner);
    const theirs = matchOf(db, stranger, third);
    const notMine = await me.json('POST', '/api/app/reports', { targetId: stranger, matchId: theirs, reason: 'fake', detail: '' });
    assert.equal(notMine.status, 404);
    assert.equal(notMine.body.error, 'match_not_found');
    const missing = await me.json('POST', '/api/app/reports', { targetId: partner, matchId: 99999, reason: 'fake', detail: '' });
    assert.equal(missing.status, 404);
    const wrongTarget = await me.json('POST', '/api/app/reports', { targetId: stranger, matchId: mine, reason: 'fake', detail: '' });
    assert.equal(wrongTarget.status, 400);
    assert.equal(wrongTarget.body.error, 'invalid_target');
    assert.equal(db.prepare('select count(*) c from reports').get().c, 0);
    const ok = await me.json('POST', '/api/app/reports', { targetId: partner, matchId: mine, reason: 'fake', detail: '' });
    assert.equal(ok.status, 201);
    const asText = await me.json('POST', '/api/app/reports', { targetId: partner, matchId: String(mine), reason: 'abuse', detail: '' });
    assert.equal(asText.status, 201, 'a numeric string is the same number');
    assert.deepEqual(db.prepare('select match_id from reports order by id').all().map((r) => r.match_id), [mine, mine]);
    // 8차-b R3: 대화방 없이는 신고할 수 없다 (회원 화면에서 신고는 대화방 화면에서만 보낸다). 아무 회원이나 신고하는 길이 없다.
    const before = db.prepare('select count(*) c from reports').get().c;
    for (const body of [{ targetId: stranger, reason: 'spam', detail: '' }, { targetId: stranger, matchId: null, reason: 'spam' }, { targetId: stranger, matchId: '', reason: 'spam' }]) {
      const none = await me.json('POST', '/api/app/reports', body);
      assert.equal(none.status, 400, JSON.stringify(body));
      assert.equal(none.body.error, 'match_required');
      assert.equal(none.body.message, '신고는 대화방에서만 할 수 있어요.');
    }
    assert.equal(db.prepare('select count(*) c from reports').get().c, before, '아무것도 저장되지 않아요');
  } finally { await close(); }
});

test('[8b-S5] report: reporting yourself is 400 invalid_target, a missing member is 404', async () => {
  const { me, meId, close } = await memberClient();
  try {
    const self = await me.json('POST', '/api/app/reports', { targetId: meId, matchId: 1, reason: 'fake', detail: '' });
    assert.equal(self.status, 400);
    assert.equal(self.body.error, 'invalid_target');
    assert.equal((await me.json('POST', '/api/app/reports', { targetId: 999999, matchId: 1, reason: 'fake', detail: '' })).status, 404);
  } finally { await close(); }
});

test('[8b-S5] report (service): the same checks hold when the service is called directly', async () => {
  const db = await seeded();
  const a = makeUser(db);
  const b = makeUser(db);
  const m = matchOf(db, a, b);
  assert.throws(() => report(db, { reporterId: a, targetId: a, reason: 'fake' }, FIXED_NOW), (e) => e.status === 400 && e.code === 'invalid_target');
  assert.throws(() => report(db, { reporterId: a, targetId: b, matchId: { x: 1 }, reason: 'fake' }, FIXED_NOW), (e) => e.status === 400 && e.code === 'invalid_matchId');
  assert.equal(typeof report(db, { reporterId: a, targetId: b, matchId: m, reason: 'fake' }, FIXED_NOW), 'number');
  assert.equal(typeof report(db, { reporterId: a, targetId: b, matchId: null, reason: 'fake' }, FIXED_NOW), 'number');
});

test('[8b-S5] block: a member that does not exist is 404 and no block row is written; yourself is still 400', async () => {
  const { me, meId, db, close } = await memberClient();
  try {
    const ghost = await me.json('POST', '/api/app/blocks', { targetId: 999999 });
    assert.equal(ghost.status, 404);
    assert.equal(db.prepare('select count(*) c from blocks').get().c, 0);
    assert.equal((await me.json('POST', '/api/app/blocks', { targetId: meId })).status, 400);
    const other = makeUser(db);
    assert.equal((await me.json('POST', '/api/app/blocks', { targetId: other })).status, 200);
    assert.equal(db.prepare('select count(*) c from blocks').get().c, 1);
  } finally { await close(); }
});
