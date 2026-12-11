import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAgent } from '../server/ai/agent.js';
import { TOOL_DEFS, runTool } from '../server/ai/tools.js';
import { draftProfile } from '../server/ai/fallback.js';
import { INTERVIEW_STEPS, interviewState, answerInterview, acceptDraft } from '../server/services/interview.js';
import { getModel } from '../server/services/learning.js';
import { getTodayPick, decide } from '../server/services/recommend.js';
import { processDue } from '../server/services/counterpart.js';
import { setSetting } from '../server/services/settings.js';
import { seeded, makeUser, FIXED_NOW } from './helpers.js';

const ANSWERS = {
  ei: '외향', jp: '계획형', ft: '감성', hs: '활동파', keywords: ['러닝', '카페', '전시'], weekend: '광안리에서 러닝하고 카페에 가요',
  contact: '적당히 연락', date: '활동적인 데이트', drink: '가끔', smoke: '비흡연', ageRange: '±3살', important: ['거리'], ideal: '웃음이 많은 사람',
};

async function matched(db, userOverrides = {}) {
  setSetting(db, 'demo_accept_rate', 1);
  const u = makeUser(db, userOverrides);
  const pick = getTodayPick(db, u, FIXED_NOW).pick;
  decide(db, u, pick.candidateId, 'accept', null, FIXED_NOW, { delayMs: 0 });
  processDue(db, FIXED_NOW + 1, {});
  return { u, matchId: db.prepare('select id from matches').get().id, partner: pick.candidateId };
}

test('interview has 13 structured steps', () => {
  assert.deepEqual(INTERVIEW_STEPS.map((s) => s.key), ['ei', 'jp', 'ft', 'hs', 'keywords', 'weekend', 'contact', 'date', 'drink', 'smoke', 'ageRange', 'important', 'ideal']);
  assert.ok(INTERVIEW_STEPS.every((s) => s.question && ['choice', 'multi', 'text'].includes(s.kind)));
});

test('interview completes with fallback agent and seeds weights', async () => {
  const db = await seeded();
  const u = makeUser(db, { interview_done: 0 });
  const agent = createAgent({ db });
  assert.equal(agent.mode, 'basic');
  const s0 = interviewState(db, u);
  assert.equal(s0.step.key, 'ei');
  assert.ok(s0.messages.length >= 2);
  let r;
  for (const step of INTERVIEW_STEPS) r = await answerInterview(db, u, ANSWERS[step.key], { agent });
  assert.equal(r.done, true);
  assert.ok(r.draft.intro.length > 20);
  assert.ok(r.draft.idealType.length > 5);
  assert.equal(getModel(db, u).w.distance, 1.5);
  const row = db.prepare('select * from users where id=?').get(u);
  assert.deepEqual(JSON.parse(row.traits), { ei: 'E', jp: 'J', ft: 'F', hs: 'S' });
  assert.deepEqual(JSON.parse(row.vals), { contact: 'sometimes', date: 'active' });
  assert.deepEqual(JSON.parse(row.pref), { ageMin: 24, ageMax: 30 });
  assert.equal(row.interview_done, 0);
  assert.equal(interviewState(db, u).draft.intro, r.draft.intro); // 새로고침해도 초안 유지
  acceptDraft(db, u, { intro: '직접 고친 소개', idealType: '직접 고친 이상형' });
  assert.equal(db.prepare('select interview_done, intro from users where id=?').get(u).intro, '직접 고친 소개');
});

test('interview rejects invalid answers', async () => {
  const db = await seeded();
  const u = makeUser(db, { interview_done: 0 });
  const agent = createAgent({ db });
  interviewState(db, u);
  await assert.rejects(answerInterview(db, u, '무슨 말', { agent }), (e) => e.code === 'invalid_answer');
});

test('fallback draftProfile mentions district and keywords', () => {
  const d = draftProfile({ nickname: '바다', district: '수영구', age: 26, jobType: 'worker', traits: { ei: 'E', jp: 'J' }, keywords: ['러닝', '카페'], weekend: '러닝해요', values: { contact: 'sometimes', date: 'calm' }, ideal: '다정한 사람' });
  assert.match(d.intro, /수영구/);
  assert.match(d.intro, /러닝/);
  assert.match(d.idealType, /다정한 사람/);
});

test('tools wrap the same service functions', async () => {
  const db = await seeded();
  const { u, matchId } = await matched(db);
  assert.deepEqual(TOOL_DEFS.map((t) => t.name).sort(), ['compare_schedules', 'explain_recommendation', 'search_candidates', 'search_places']);
  const places = runTool(db, 'search_places', { kind: '카페' }, { userId: u, matchId, now: FIXED_NOW });
  assert.ok(places.places.every((p) => p.kind === '카페'));
  const slots = runTool(db, 'compare_schedules', {}, { userId: u, matchId, now: FIXED_NOW });
  assert.ok(Array.isArray(slots.slots));
  const cands = runTool(db, 'search_candidates', { query: '' }, { userId: makeUser(db), now: FIXED_NOW });
  assert.ok(cands.candidates.length > 0 && cands.candidates[0].reason);
});

test('agent coordinate falls back without key and proposes a common slot + public place', async () => {
  const db = await seeded();
  const { u, matchId, partner } = await matched(db);
  // 두 사람의 가능 시간을 겹치게 맞춤
  db.prepare('update users set availability=? where id in (?,?)').run(JSON.stringify({ sat: ['afternoon'], sun: ['evening'] }), u, partner);
  const agent = createAgent({ db });
  const r = await agent.coordinate(matchId, u, FIXED_NOW);
  assert.equal(r.proposal.slotKey, '2026-11-21|afternoon');
  const venue = db.prepare('select * from venues where id=?').get(r.proposal.venueId);
  assert.equal(venue.is_public, 1);
  assert.equal(venue.kind, '카페');
  assert.match(r.message, /11월 21일/);
});

test('agent coordinate reports no overlap', async () => {
  const db = await seeded();
  const { u, matchId, partner } = await matched(db);
  db.prepare('update users set availability=? where id=?').run(JSON.stringify({ mon: ['lunch'] }), u);
  db.prepare('update users set availability=? where id=?').run(JSON.stringify({ tue: ['lunch'] }), partner);
  const r = await createAgent({ db }).coordinate(matchId, u, FIXED_NOW);
  assert.equal(r.proposal, null);
  assert.match(r.message, /겹치지/);
});

test('agent falls back when claude client throws', async () => {
  const db = await seeded();
  const { u, matchId, partner } = await matched(db);
  db.prepare('update users set availability=? where id in (?,?)').run(JSON.stringify({ sat: ['evening'] }), u, partner);
  const broken = {
    beta: { messages: { create: async () => { throw new Error('network down'); }, parse: async () => { throw new Error('network down'); }, toolRunner: () => Promise.reject(new Error('network down')) } },
  };
  const agent = createAgent({ db, apiKey: 'test-key', client: broken });
  assert.equal(agent.mode, 'claude');
  const r = await agent.coordinate(matchId, u, FIXED_NOW);
  assert.equal(r.proposal.slotKey, '2026-11-21|evening');
  const d = await agent.draftProfile({ nickname: '바다', district: '수영구', age: 26, jobType: 'worker', traits: {}, keywords: ['러닝'], weekend: '', values: {}, ideal: '' });
  assert.ok(d.intro.length > 10);
  const reply = await agent.demoReply({ district: '수영구', keywords: ['러닝'] }, '안녕하세요');
  assert.match(reply, /반가워요/);
});
