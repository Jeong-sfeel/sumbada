// 둘에게 서로 소개하기: 오늘의 추천을 고를 때 상대에게도 같은 소개를 남긴다 (고침 8차-b)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getTodayPick, rankCandidates, decide, sendInterest, advanceDemoDay, eligibleCandidates, currentDayKey } from '../server/services/recommend.js';
import { hydrateUser, featureVector } from '../server/services/features.js';
import { getModel, saveModel, defaultModel, score } from '../server/services/learning.js';
import { block } from '../server/services/safety.js';
import { mulberry32, hashSeed } from '../server/lib/rng.js';
import { seeded, makeUser, startApp, signupViaHttp, FIXED_NOW } from './helpers.js';

const OPTS = { delayMs: 0 };
const DAY = '2026-11-20';
const rowOf = (db, userId, day = DAY) => db.prepare('select * from daily_picks where user_id=? and day_key=?').get(userId, day);
const rows = (db, userId) => db.prepare('select * from daily_picks where user_id=?').all(userId);
const suspendDemos = (db) => db.prepare("update users set status='suspended' where is_demo=1").run();
const userOf = (db, id) => hydrateUser(db.prepare('select * from users where id=?').get(id));
const hateModel = (db, id) => saveModel(db, id, { w: defaultModel().w, b: -20 }, FIXED_NOW);

test('intro: when A is shown B, B gets A as today pick too (written in the same step); both accept -> one match', async () => {
  const db = await seeded();
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  const first = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(first.candidateId, b);
  assert.equal(first.source, 'top');
  assert.equal(first.mutual, true);
  const bRow = rowOf(db, b);
  assert.equal(bRow.candidate_id, a);
  assert.equal(bRow.source, 'intro');
  assert.equal(bRow.created_at, FIXED_NOW);
  assert.equal(bRow.action, null);
  // B 쪽 줄의 score·reason 은 B 쪽 점수와 B 쪽 설명이다
  const expected = score(getModel(db, b), featureVector(userOf(db, b), userOf(db, a), 2026));
  assert.ok(Math.abs(bRow.score - expected) < 1e-12);
  assert.ok(JSON.parse(bRow.reason).sentence.length > 0);
  // A 쪽 줄의 score 는 A 쪽 점수 (후보 목록의 일치도와 같다)
  assert.equal(rowOf(db, a).score, rankCandidates(db, a, {}, FIXED_NOW).find((r) => r.candidate.id === b).score);
  // B 가 열면 A 가 보이고 mutual 이 참이다
  const second = getTodayPick(db, b, FIXED_NOW).pick;
  assert.equal(second.candidateId, a);
  assert.equal(second.source, 'intro');
  assert.equal(second.mutual, true);
  // 짝 줄에도 지금 규칙대로 결정이 돈다
  assert.equal(decide(db, a, b, 'accept', null, FIXED_NOW, OPTS).matchId, null);
  assert.ok(decide(db, b, a, 'accept', null, FIXED_NOW, OPTS).matchId);
  assert.equal(db.prepare('select count(*) c from matches').get().c, 1);
  // 두 번 열어도 줄은 바뀌지 않는다
  getTodayPick(db, a, FIXED_NOW + 3600e3);
  assert.equal(rows(db, a).length, 1);
  assert.equal(rows(db, b).length, 1);
});

test('intro: a virtual profile is never given a pair row and mutual is false for it', async () => {
  const db = await seeded();
  const a = makeUser(db);
  const p = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(db.prepare('select is_demo from users where id=?').get(p.candidateId).is_demo, 1);
  assert.equal(p.mutual, false);
  assert.equal(db.prepare('select count(*) c from daily_picks').get().c, 1);
});

test('intro: a real member is shown before a virtual profile even when the virtual profile scores higher', async () => {
  const db = await seeded();
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const b = makeUser(db, { gender: 'F', seeking: 'M', district: '기장군', job_type: 'worker', keywords: ['독서'], lifestyle: { drink: 'often', smoke: 'yes' } });
  hateModel(db, b); // 내 쪽 점수도 낮고 B 쪽 점수는 거의 0 -> 함께 본 점수도 가장 낮다
  const top = rankCandidates(db, a, {}, FIXED_NOW)[0];
  assert.notEqual(top.candidate.id, b);
  const p = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(p.candidateId, b);
  assert.equal(p.source, 'top');
});

// 가상 프로필만 있을 때 기대하는 고르기: 함께 본 점수 순서 + 같은 시드의 10% 탐색 (구현과 같은 식을 시험 안에서 다시 계산한다)
function expectedVirtualPick(db, u, now) {
  const me = userOf(db, u);
  const day = currentDayKey(db, u, now);
  const list = rankCandidates(db, u, {}, now).map((r) => ({
    id: r.candidate.id, mine: r.score, joint: Math.sqrt(r.score * score(getModel(db, r.candidate.id), featureVector(r.candidate, me, 2026))),
  })).sort((x, y) => y.joint - x.joint || y.mine - x.mine || x.id - y.id);
  const rng = mulberry32(hashSeed(`${u}:${day}`));
  if (rng() < 0.1 && list.length > 1) return { want: list[1 + Math.floor(rng() * (Math.min(10, list.length) - 1))], source: 'explore', list };
  return { want: list[0], source: 'top', list };
}

test('intro: with only virtual profiles the joint score decides (a virtual profile that dislikes me loses its first place)', async () => {
  const db = await seeded();
  const u = makeUser(db, { district: '해운대구' });
  const ownFirst = rankCandidates(db, u, {}, FIXED_NOW)[0].candidate.id;
  hateModel(db, ownFirst); // 내 쪽 1위지만 그쪽 점수가 거의 0
  const { want, source, list } = expectedVirtualPick(db, u, FIXED_NOW);
  assert.notEqual(list[0].id, ownFirst);
  if (source === 'top') assert.notEqual(want.id, ownFirst);
  const p = getTodayPick(db, u, FIXED_NOW).pick;
  assert.equal(p.candidateId, want.id);
  assert.equal(p.source, source);
  assert.equal(p.score, want.mine); // 저장되는 점수는 내 쪽 점수
});

test('intro: with only virtual profiles the 10% exploring still happens (same seed, 2nd to 10th of the joint order)', async () => {
  const db = await seeded();
  const u = makeUser(db, { district: '해운대구' });
  hateModel(db, rankCandidates(db, u, {}, FIXED_NOW)[0].candidate.id);
  let offset = 0;
  for (; offset < 400; offset += 1) {
    db.prepare('update users set demo_day_offset=? where id=?').run(offset, u);
    if (expectedVirtualPick(db, u, FIXED_NOW).source === 'explore') break;
  }
  assert.ok(offset < 400, '탐색이 걸리는 날짜를 찾지 못했어요');
  const { want, list } = expectedVirtualPick(db, u, FIXED_NOW);
  assert.notEqual(want.id, list[0].id);
  const p = getTodayPick(db, u, FIXED_NOW).pick;
  assert.equal(p.source, 'explore');
  assert.equal(p.candidateId, want.id);
});

test('intro: the pick with the best joint score wins over one that only I like', async () => {
  const db = await seeded();
  suspendDemos(db);
  const a = makeUser(db, { gender: 'M', seeking: 'F', district: '수영구' });
  const near = makeUser(db, { gender: 'F', seeking: 'M', district: '수영구' });
  const far = makeUser(db, { gender: 'F', seeking: 'M', district: '기장군' });
  hateModel(db, near);
  const ranked = rankCandidates(db, a, {}, FIXED_NOW);
  assert.equal(ranked[0].candidate.id, near); // 내 쪽 점수는 near 가 더 높다
  const p = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(p.candidateId, far);
  assert.equal(p.score, ranked.find((r) => r.candidate.id === far).score);
  assert.equal(rowOf(db, far).candidate_id, a);
  assert.equal(rowOf(db, near), undefined);
});

test('intro: someone who is busy today (has another pick) is not given a pair row; a free person is picked first', async () => {
  const db = await seeded();
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  const c = makeUser(db, { gender: 'F', seeking: 'M' });
  const demo = db.prepare('select id from users where is_demo=1 and gender=? limit 1').get('M').id;
  db.prepare("insert into daily_picks(user_id, day_key, candidate_id, score, reason, source, created_at) values (?,?,?,?,?,'top',?)")
    .run(b, DAY, demo, 0.5, '{"top":[],"sentence":""}', FIXED_NOW);
  const p = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(p.candidateId, c); // 비어 있는 실제 회원 C 가 먼저
  assert.equal(rowOf(db, b).candidate_id, demo); // B 의 줄은 그대로
  assert.equal(rowOf(db, c).candidate_id, a);
});

test('intro: when nobody is free, the busy person is picked without a pair row and sees the other tomorrow (source intro)', async () => {
  const db = await seeded();
  suspendDemos(db);
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  const other = makeUser(db, { gender: 'M', seeking: 'F' });
  // B 는 오늘 이미 다른 사람(other)을 추천받았다 (B 가 먼저 열었다)
  db.prepare("insert into daily_picks(user_id, day_key, candidate_id, score, reason, source, created_at) values (?,?,?,?,?,'top',?)")
    .run(b, DAY, other, 0.5, '{"top":[],"sentence":""}', FIXED_NOW);
  const p = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(p.candidateId, b);
  assert.equal(p.source, 'top');
  assert.equal(p.mutual, false);
  assert.equal(rows(db, b).length, 1);
  assert.equal(rowOf(db, b).candidate_id, other);
  // B 의 다음 날: A 가 B 를 소개받았지만 B 는 몰랐다 -> 먼저 보인다
  assert.equal(advanceDemoDay(db, b), 1);
  const next = getTodayPick(db, b, FIXED_NOW).pick;
  assert.equal(next.candidateId, a);
  assert.equal(next.source, 'intro');
  assert.equal(next.mutual, true);
});

test('intro: someone who passed me is never my pick, but stays in the browse list', async () => {
  const db = await seeded();
  suspendDemos(db);
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  db.prepare("insert into decisions(from_id, to_id, kind, day_key, created_at) values (?,?,'pass',?,?)").run(b, a, DAY, FIXED_NOW);
  assert.ok(rankCandidates(db, a, {}, FIXED_NOW).some((r) => r.candidate.id === b));
  const r = getTodayPick(db, a, FIXED_NOW);
  assert.equal(r.pick, null);
  assert.equal(r.reasonCode, 'no_candidates');
  assert.equal(db.prepare('select count(*) c from daily_picks').get().c, 0);
});

test('intro: a virtual profile that passed me is not picked either', async () => {
  const db = await seeded();
  const a = makeUser(db);
  const first = getTodayPick(db, a, FIXED_NOW).pick.candidateId;
  db.prepare('delete from daily_picks').run();
  db.prepare("insert into decisions(from_id, to_id, kind, day_key, created_at) values (?,?,'pass',?,?)").run(first, a, DAY, FIXED_NOW);
  const again = getTodayPick(db, a, FIXED_NOW).pick;
  assert.notEqual(again.candidateId, first);
});

test('intro: someone who already sent me a positive signal is my pick (incoming) and gets no pair row', async () => {
  const db = await seeded();
  const a = makeUser(db, { gender: 'M', seeking: 'F', district: '기장군' });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  sendInterest(db, b, a, FIXED_NOW, OPTS);
  const p = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(p.candidateId, b);
  assert.equal(p.source, 'incoming');
  assert.equal(p.mutual, false);
  assert.equal(rowOf(db, b), undefined);
});

test('intro: the person waiting for B (X sent B interest) is not pushed aside by A being shown B', async () => {
  const db = await seeded();
  suspendDemos(db);
  const x = makeUser(db, { gender: 'M', seeking: 'F' });
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  sendInterest(db, x, b, FIXED_NOW, OPTS);
  const p = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(p.candidateId, b); // 다른 후보가 없어 B 가 뽑히지만
  assert.equal(p.mutual, false);
  assert.equal(rowOf(db, b), undefined); // B 의 오늘 줄은 만들지 않는다
  const bPick = getTodayPick(db, b, FIXED_NOW).pick;
  assert.equal(bPick.candidateId, x);
  assert.equal(bPick.source, 'incoming');
});

test('intro: a person with someone waiting is not "free" -- another free real member is picked first', async () => {
  const db = await seeded();
  suspendDemos(db);
  const x = makeUser(db, { gender: 'M', seeking: 'F' });
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  const c = makeUser(db, { gender: 'F', seeking: 'M', district: '기장군' });
  sendInterest(db, x, b, FIXED_NOW, OPTS);
  const p = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(p.candidateId, c);
  assert.equal(rowOf(db, c).candidate_id, a);
  assert.equal(rowOf(db, b), undefined);
});

test('intro: pair row day_key is the partner\'s own today when demo days differ', async () => {
  const db = await seeded();
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const b = makeUser(db, { gender: 'F', seeking: 'M', demo_day_offset: 3 });
  assert.equal(getTodayPick(db, a, FIXED_NOW).pick.candidateId, b);
  assert.equal(rowOf(db, b, DAY), undefined);
  assert.equal(rowOf(db, b, '2026-11-23').candidate_id, a);
  assert.equal(getTodayPick(db, b, FIXED_NOW).pick.candidateId, a);
});

test('intro: a pair row stops being shown once the partner is suspended or blocks, and the saved row stays', async () => {
  for (const how of ['suspend', 'block', 'blocked-by-me']) {
    const db = await seeded();
    const a = makeUser(db, { gender: 'M', seeking: 'F' });
    const b = makeUser(db, { gender: 'F', seeking: 'M' });
    assert.equal(getTodayPick(db, a, FIXED_NOW).pick.candidateId, b);
    // 반대로 B 가 A 의 짝 줄을 보는 쪽: A 가 정지·차단되면 B 에게는 보이지 않는다
    if (how === 'suspend') db.prepare("update users set status='suspended' where id=?").run(a);
    else if (how === 'block') block(db, a, b, FIXED_NOW);
    else block(db, b, a, FIXED_NOW);
    const r = getTodayPick(db, b, FIXED_NOW);
    assert.equal(r.pick, null, how);
    assert.equal(r.reasonCode, 'no_candidates');
    assert.equal(rows(db, b).length, 1, how); // 저장된 줄은 지우지 않고 새로 뽑지도 않는다
    assert.throws(() => decide(db, b, a, 'accept', null, FIXED_NOW, OPTS), (e) => e.status === 409 && e.code === 'not_today_pick');
  }
});

test('intro: no pair row when I cannot be the partner\'s candidate (my interview is not finished)', async () => {
  const db = await seeded();
  suspendDemos(db);
  const a = makeUser(db, { gender: 'M', seeking: 'F', interview_done: 0 });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  assert.equal(getTodayPick(db, a, FIXED_NOW).pick.candidateId, b);
  assert.ok(!eligibleCandidates(db, b).some((c) => c.id === a));
  assert.equal(rows(db, b).length, 0);
});

test('intro: when B already sent A a positive signal, B is picked as incoming and no pair row is written (accept counts too)', async () => {
  const db = await seeded();
  const a = makeUser(db, { gender: 'M', seeking: 'F', district: '기장군' });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  db.prepare("insert into decisions(from_id, to_id, kind, day_key, created_at) values (?,?,'accept',?,?)").run(b, a, DAY, FIXED_NOW);
  const p = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(p.source, 'incoming');
  assert.equal(rows(db, b).length, 0);
});

test('intro: the response says only whether I was also introduced (mutual), nothing about the partner\'s decision', async () => {
  const db = await seeded();
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  getTodayPick(db, a, FIXED_NOW);
  decide(db, b, a, 'pass', 'none', FIXED_NOW, OPTS); // B 가 A 를 패스
  const again = getTodayPick(db, a, FIXED_NOW).pick;
  assert.deepEqual(Object.keys(again).sort(), ['action', 'candidateId', 'mutual', 'reason', 'score', 'source']);
  assert.equal(again.mutual, true);
  assert.equal(again.action, null); // 상대의 결정은 보이지 않는다
});

test('intro over HTTP: /api/app/today carries pick.mutual for the member who is shown a real member', async () => {
  const { client, db, close } = await startApp();
  try {
    const ca = client();
    await signupViaHttp(ca, { nickname: '둘에게남', gender: 'M', seeking: 'F' });
    const b = makeUser(db, { gender: 'F', seeking: 'M', nickname: '둘에게여' });
    const ta = (await ca.json('GET', '/api/app/today')).body;
    assert.equal(ta.pick.candidate.nickname, '둘에게여');
    assert.equal(ta.pick.mutual, true);
    assert.equal(db.prepare("select candidate_id, source from daily_picks where user_id=?").get(b).source, 'intro');
  } finally { await close(); }
});

test('intro: mutual only looks at the partner\'s own today (an old row for me is not enough)', async () => {
  const db = await seeded();
  suspendDemos(db);
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  // B 에게는 어제 날짜로만 A 줄이 있다 (B 는 열어 보지 않았다). 지금 B 의 오늘 줄은 없다.
  db.prepare("insert into daily_picks(user_id, day_key, candidate_id, score, reason, source, created_at) values (?,?,?,?,?,'top',?)")
    .run(b, '2026-11-19', a, 0.5, '{"top":[],"sentence":""}', FIXED_NOW - 86400e3);
  // B 가 이미 오늘 줄이 있는 것처럼 보이지 않게, B 쪽 오늘 줄을 다른 사람(c)으로 채워 짝 줄이 새로 생기지 않게 한다
  const c = makeUser(db, { gender: 'M', seeking: 'F' });
  db.prepare("insert into daily_picks(user_id, day_key, candidate_id, score, reason, source, created_at) values (?,?,?,?,?,'top',?)")
    .run(b, DAY, c, 0.5, '{"top":[],"sentence":""}', FIXED_NOW);
  const p = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(p.candidateId, b);
  assert.equal(p.mutual, false); // 옛 날짜 줄(A)은 세지 않고, 오늘 줄은 c 다
  // B 의 오늘 줄이 A 로 바뀐 경우에는 참이다
  db.prepare('update daily_picks set candidate_id=? where user_id=? and day_key=?').run(a, b, DAY);
  assert.equal(getTodayPick(db, a, FIXED_NOW).pick.mutual, true);
});

test('intro: mutual uses the partner\'s own day when demo days differ', async () => {
  const db = await seeded();
  suspendDemos(db);
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const b = makeUser(db, { gender: 'F', seeking: 'M', demo_day_offset: 2 });
  assert.equal(getTodayPick(db, a, FIXED_NOW).pick.mutual, true); // B 의 오늘은 2026-11-22
  assert.ok(rowOf(db, b, '2026-11-22'));
  // B 가 하루 더 넘기면 B 의 오늘 줄은 없다 -> 거짓 (그 줄은 B 의 어제 줄이 됐다)
  advanceDemoDay(db, b);
  assert.equal(getTodayPick(db, a, FIXED_NOW).pick.mutual, false);
});

test('intro: mutual is not given when the pick is hidden because of a block or suspension', async () => {
  for (const how of ['block', 'suspend']) {
    const db = await seeded();
    suspendDemos(db);
    const a = makeUser(db, { gender: 'M', seeking: 'F' });
    const b = makeUser(db, { gender: 'F', seeking: 'M' });
    assert.equal(getTodayPick(db, a, FIXED_NOW).pick.mutual, true);
    if (how === 'block') block(db, b, a, FIXED_NOW); else db.prepare("update users set status='suspended' where id=?").run(b);
    assert.equal(getTodayPick(db, a, FIXED_NOW).pick, null, how); // pick 이 없으니 mutual 도 없다
  }
});

test('intro: a real member who is busy today is still introduced before any virtual profile, and meets me the next day', async () => {
  const db = await seeded(); // 가상 프로필은 그대로 둔다
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const first = getTodayPick(db, a, FIXED_NOW).pick; // 실제 회원이 없으니 가상 프로필
  assert.equal(db.prepare('select is_demo from users where id=?').get(first.candidateId).is_demo, 1);
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  hateModel(db, a); // B 쪽 점수가 거의 0 이라 함께 본 점수는 가상 프로필이 더 높다
  const p = getTodayPick(db, b, FIXED_NOW).pick;
  assert.equal(p.candidateId, a); // A 는 오늘 다른 추천을 받고 있지만 가상 프로필보다 먼저
  assert.equal(p.source, 'top');
  assert.equal(p.mutual, false);
  assert.equal(rowOf(db, a).candidate_id, first.candidateId); // A 의 오늘 줄은 그대로 (짝 줄 없음)
  assert.equal(rows(db, a).length, 1);
  // A 가 날짜를 넘겨 열면 B 를 먼저 소개받은 사람으로 만난다
  assert.equal(advanceDemoDay(db, a), 1);
  const next = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(next.candidateId, b);
  assert.equal(next.source, 'intro');
  assert.equal(next.mutual, true);
});

test('[8c-C2] in demo mode, skipping days in one real day writes the pair row only for the first pick; a new real day writes it again', async () => {
  const db = await seeded();
  suspendDemos(db);
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  for (let i = 0; i < 4; i += 1) makeUser(db, { gender: 'F', seeking: 'M' });
  const first = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(first.mutual, true);
  assert.equal(rows(db, first.candidateId).length, 1); // 첫 번째는 상대의 오늘 줄이 쓰인다
  decide(db, a, first.candidateId, 'pass', 'none', FIXED_NOW, OPTS);
  // 같은 실제 날에 하루 넘기기 -> 두 번째 추천: 내 줄은 새로 생기고 상대의 줄은 쓰이지 않는다
  assert.equal(advanceDemoDay(db, a), 1);
  const second = getTodayPick(db, a, FIXED_NOW).pick;
  assert.notEqual(second.candidateId, first.candidateId);
  assert.equal(second.mutual, false);
  assert.equal(rows(db, a).length, 2);
  assert.equal(rows(db, second.candidateId).length, 0);
  decide(db, a, second.candidateId, 'pass', 'none', FIXED_NOW, OPTS);
  // 세 번째도 같은 실제 날이면 쓰이지 않는다
  assert.equal(advanceDemoDay(db, a), 2);
  const third = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(rows(db, third.candidateId).length, 0);
  decide(db, a, third.candidateId, 'pass', 'none', FIXED_NOW, OPTS);
  // 실제 날이 바뀌면 다시 쓰인다 (그 날의 첫 추천이므로)
  const NEXT_REAL_DAY = FIXED_NOW + 86400e3;
  assert.equal(advanceDemoDay(db, a), 3);
  const next = getTodayPick(db, a, NEXT_REAL_DAY).pick;
  assert.equal(rows(db, next.candidateId).length, 1);
  assert.equal(rows(db, next.candidateId)[0].candidate_id, a);
  assert.equal(rows(db, next.candidateId)[0].created_at, NEXT_REAL_DAY);
});

test('[8c-C2] the pair row is not blocked by my own older rows from earlier real days', async () => {
  const db = await seeded();
  suspendDemos(db);
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  const other = makeUser(db, { gender: 'F', seeking: 'M' });
  db.prepare("insert into daily_picks(user_id, day_key, candidate_id, score, reason, source, created_at) values (?,?,?,?,?,'top',?)")
    .run(a, '2026-11-19', other, 0.5, '{"top":[],"sentence":""}', FIXED_NOW - 86400e3); // 어제 실제 날의 줄
  db.prepare("insert into decisions(from_id, to_id, kind, day_key, created_at) values (?,?,'pass',?,?)").run(a, other, '2026-11-19', FIXED_NOW - 86400e3);
  const p = getTodayPick(db, a, FIXED_NOW).pick;
  assert.equal(p.candidateId, b);
  assert.equal(p.mutual, true);
});
