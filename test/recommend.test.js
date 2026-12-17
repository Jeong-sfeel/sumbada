import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  eligibleCandidates, rankCandidates, getTodayPick, decide, sendInterest, advanceDemoDay, learnFrom, currentDayKey,
} from '../server/services/recommend.js';
import { processDue } from '../server/services/counterpart.js';
import { block, isBlocked, report } from '../server/services/safety.js';
import { getModel } from '../server/services/learning.js';
import { setSetting } from '../server/services/settings.js';
import { BUSAN_DISTRICTS, distanceKm } from '../server/lib/geo.js';
import { seeded, makeUser, FIXED_NOW } from './helpers.js';

const OPTS = { delayMs: 0 };
const kmFrom = (d) => distanceKm(BUSAN_DISTRICTS['수영구'], BUSAN_DISTRICTS[d]);

test('eligible candidates respect seeking both ways and exclude self', async () => {
  const db = await seeded();
  const u = makeUser(db);
  const list = eligibleCandidates(db, u);
  assert.equal(list.length, 20);
  assert.ok(list.every((c) => c.gender === 'F' && c.id !== u));
});

test('rankCandidates sorts by score and filters by query/district/age/badge', async () => {
  const db = await seeded();
  const u = makeUser(db);
  const all = rankCandidates(db, u, {}, FIXED_NOW);
  for (let i = 1; i < all.length; i++) assert.ok(all[i - 1].score >= all[i].score);
  assert.ok(all[0].reason.sentence.length > 0);
  const kw = rankCandidates(db, u, { q: '서핑' }, FIXED_NOW);
  assert.ok(kw.length > 0 && kw.every((x) => x.candidate.keywords.includes('서핑') || x.candidate.intro.includes('서핑') || x.candidate.nickname.includes('서핑')));
  const d = rankCandidates(db, u, { district: '해운대구' }, FIXED_NOW);
  assert.ok(d.every((x) => x.candidate.district === '해운대구'));
  const age = rankCandidates(db, u, { ageMin: 25, ageMax: 26 }, FIXED_NOW);
  assert.ok(age.every((x) => [25, 26].includes(2026 - x.candidate.birth_year)));
  const badge = rankCandidates(db, u, { badge: '1' }, FIXED_NOW);
  assert.ok(badge.length > 0 && badge.every((x) => x.candidate.badge_verified === 1));
});

test('today pick is stable within a day and changes after advance', async () => {
  const db = await seeded();
  const u = makeUser(db);
  const a = getTodayPick(db, u, FIXED_NOW);
  const b = getTodayPick(db, u, FIXED_NOW + 3600e3);
  assert.equal(a.day, '2026-11-20');
  assert.equal(a.pick.candidateId, b.pick.candidateId);
  decide(db, u, a.pick.candidateId, 'pass', 'none', FIXED_NOW, OPTS);
  assert.equal(advanceDemoDay(db, u), 1);
  const c = getTodayPick(db, u, FIXED_NOW);
  assert.equal(c.day, '2026-11-21');
  assert.notEqual(c.pick.candidateId, a.pick.candidateId);
});

test('today pick is null with reason no_candidates when pool empty', async () => {
  const db = await seeded();
  const u = makeUser(db, { seeking: 'X' });
  const r = getTodayPick(db, u, FIXED_NOW);
  assert.equal(r.pick, null);
  assert.equal(r.reasonCode, 'no_candidates');
});

test('decide rejects non-pick and double decisions', async () => {
  const db = await seeded();
  const u = makeUser(db);
  const pick = getTodayPick(db, u, FIXED_NOW).pick;
  const other = eligibleCandidates(db, u).find((c) => c.id !== pick.candidateId);
  assert.throws(() => decide(db, u, other.id, 'accept', null, FIXED_NOW, OPTS), (e) => e.status === 409 && e.code === 'not_today_pick');
  decide(db, u, pick.candidateId, 'pass', 'distance', FIXED_NOW, OPTS);
  assert.throws(() => decide(db, u, pick.candidateId, 'accept', null, FIXED_NOW, OPTS), (e) => e.code === 'already_decided');
  assert.equal(getTodayPick(db, u, FIXED_NOW).pick.action, 'pass');
});

test('advance day is refused when demo mode is off', async () => {
  const db = await seeded();
  const u = makeUser(db);
  setSetting(db, 'demo_mode', false);
  assert.throws(() => advanceDemoDay(db, u), (e) => e.status === 403 && e.code === 'demo_off');
});

test('interest limited to 3 per day', async () => {
  const db = await seeded();
  setSetting(db, 'demo_accept_rate', 0);
  const u = makeUser(db);
  const ids = eligibleCandidates(db, u).slice(0, 4).map((c) => c.id);
  assert.equal(sendInterest(db, u, ids[0], FIXED_NOW, OPTS).interestLeft, 2);
  sendInterest(db, u, ids[1], FIXED_NOW, OPTS);
  assert.equal(sendInterest(db, u, ids[2], FIXED_NOW, OPTS).interestLeft, 0);
  assert.throws(() => sendInterest(db, u, ids[3], FIXED_NOW, OPTS), (e) => e.status === 409 && e.code === 'interest_limit');
  assert.throws(() => sendInterest(db, u, ids[0], FIXED_NOW, OPTS), (e) => e.code === 'already_interested');
  advanceDemoDay(db, u);
  assert.equal(sendInterest(db, u, ids[3], FIXED_NOW, OPTS).interestLeft, 2);
});

test('mutual positive creates exactly one match', async () => {
  const db = await seeded();
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  assert.equal(sendInterest(db, a, b, FIXED_NOW, OPTS).matchId, null);
  const r = sendInterest(db, b, a, FIXED_NOW, OPTS);
  assert.ok(r.matchId);
  assert.equal(db.prepare('select count(*) c from matches').get().c, 1);
  // 매칭된 상대는 더 이상 후보가 아님
  assert.ok(!eligibleCandidates(db, a).some((c) => c.id === b));
});

test('incoming positive is prioritised as next pick and accept matches', async () => {
  const db = await seeded();
  const a = makeUser(db, { gender: 'M', seeking: 'F', district: '기장군' });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  sendInterest(db, b, a, FIXED_NOW, OPTS);
  const pick = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(pick.candidateId, b);
  assert.equal(pick.source, 'incoming');
  assert.ok(decide(db, a, b, 'accept', null, FIXED_NOW, OPTS).matchId);
});

test('blocked users never appear and report is stored', async () => {
  const db = await seeded();
  const u = makeUser(db);
  const target = eligibleCandidates(db, u)[0].id;
  block(db, u, target, FIXED_NOW);
  assert.equal(isBlocked(db, target, u), true);
  assert.ok(!rankCandidates(db, u, {}, FIXED_NOW).some((x) => x.candidate.id === target));
  const id = report(db, { reporterId: u, targetId: target, reason: 'fake', detail: '사진이 달라요' }, FIXED_NOW);
  assert.ok(id > 0);
  assert.throws(() => report(db, { reporterId: u, targetId: target, reason: 'nope' }, FIXED_NOW), (e) => e.status === 400);
});

test('demo responds with accept-rate floor', async () => {
  const db = await seeded();
  setSetting(db, 'demo_accept_rate', 1);
  const u = makeUser(db);
  const pick = getTodayPick(db, u, FIXED_NOW).pick;
  assert.equal(decide(db, u, pick.candidateId, 'accept', null, FIXED_NOW, OPTS).matchId, null);
  assert.equal(processDue(db, FIXED_NOW + 10_000, {}), 1);
  assert.equal(db.prepare('select count(*) c from matches').get().c, 1);
  assert.equal(processDue(db, FIXED_NOW + 20_000, {}), 0);
});

test('demo declines when accept rate is 0 and score low (no match)', async () => {
  const db = await seeded();
  setSetting(db, 'demo_accept_rate', 0);
  const u = makeUser(db, { district: '기장군', lifestyle: { drink: 'often', smoke: 'yes' }, keywords: ['게임'] });
  // 데모 모델의 거리·생활 가중치를 극단적으로 만들어 점수를 낮춤
  const pick = getTodayPick(db, u, FIXED_NOW).pick;
  db.prepare("update pref_weights set weights=?, bias=-20 where user_id=?").run(JSON.stringify({}), pick.candidateId);
  decide(db, u, pick.candidateId, 'accept', null, FIXED_NOW, OPTS);
  processDue(db, FIXED_NOW + 10_000, {});
  assert.equal(db.prepare('select count(*) c from matches').get().c, 0);
  assert.equal(db.prepare("select kind from decisions where from_id=? and to_id=?").get(pick.candidateId, u).kind, 'pass');
});

test('learning is observable: distance passes change weight, ranking and reason', async () => {
  const db = await seeded();
  const u = makeUser(db, { district: '수영구' });
  const before = rankCandidates(db, u, {}, FIXED_NOW);
  // 가장 가까운 후보 5명의 평균 순위(0이 1위) — 학습 후 앞으로 와야 합니다.
  const nearest5 = [...before].sort((x, y) => kmFrom(x.candidate.district) - kmFrom(y.candidate.district)).slice(0, 5).map((x) => x.candidate.id);
  const meanRank = (list) => nearest5.reduce((s, id) => s + list.findIndex((x) => x.candidate.id === id), 0) / 5;
  const byDist = [...before].sort((x, y) => kmFrom(y.candidate.district) - kmFrom(x.candidate.district));
  const far = byDist.slice(0, 6);
  const near = byDist.slice(-3);
  for (const x of far) learnFrom(db, u, x.candidate.id, 'pass', { passReason: 'distance', now: FIXED_NOW });
  for (const x of near) learnFrom(db, u, x.candidate.id, 'accept', { now: FIXED_NOW });
  const m = getModel(db, u);
  assert.ok(m.w.distance > 1 + 6 * 0.3, String(m.w.distance));
  const after = rankCandidates(db, u, {}, FIXED_NOW);
  assert.notDeepEqual(after.map((x) => x.candidate.id), before.map((x) => x.candidate.id));
  assert.ok(meanRank(after) < meanRank(before), `${meanRank(after)} < ${meanRank(before)}`);
  assert.ok(kmFrom(after[0].candidate.district) < 10);
  assert.match(after[0].reason.sentence, /가까/);
  assert.equal(db.prepare('select count(*) c from learning_events where user_id=?').get(u).c, 9);
});

test('currentDayKey follows demo offset', async () => {
  const db = await seeded();
  const u = makeUser(db, { demo_day_offset: 3 });
  assert.equal(currentDayKey(db, u, FIXED_NOW), '2026-11-23');
});

test('a pick saved for today disappears once either side blocks, but the saved row stays', async () => {
  for (const blockedBy of ['me', 'them']) {
    const db = await seeded();
    const u = makeUser(db);
    const first = getTodayPick(db, u, FIXED_NOW).pick;
    assert.ok(first);
    if (blockedBy === 'me') block(db, u, first.candidateId, FIXED_NOW); else block(db, first.candidateId, u, FIXED_NOW);
    const again = getTodayPick(db, u, FIXED_NOW);
    assert.equal(again.pick, null, blockedBy);
    assert.equal(again.reasonCode, 'no_candidates');
    assert.equal(again.day, '2026-11-20');
    // 새로 뽑지 않고, 저장된 줄도 지우지 않는다
    const rows = db.prepare('select candidate_id, action from daily_picks where user_id=?').all(u);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].candidate_id, first.candidateId);
    // 결정도 적용되지 않는다
    assert.throws(() => decide(db, u, first.candidateId, 'accept', null, FIXED_NOW, OPTS), (e) => e.status === 409 && e.code === 'not_today_pick');
    assert.equal(db.prepare('select count(*) c from decisions where from_id=?').get(u).c, 0);
    assert.equal(db.prepare('select action from daily_picks where user_id=?').get(u).action, null);
  }
});
