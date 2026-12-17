// 인터뷰의 프로필(관심사 등)과 학습 시작값 저장은 마지막 답을 처음 받을 때 한 번만 한다 (마지막 답 저장과 한 묶음).
// 초안이 없어서 다시 만드는 길(같은 마지막 답을 다시 보냄, 인터뷰 화면을 다시 엶)은 초안만 만들고 프로필·학습값을 덮어쓰지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { j } from '../server/db.js';
import { answerInterview, interviewState, resumeInterview } from '../server/services/interview.js';
import { updateProfile } from '../server/services/users.js';
import { getModel, saveModel } from '../server/services/learning.js';
import { createAgent } from '../server/ai/agent.js';
import { seeded, makeUser, failOnceOnQuery, INTERVIEW_ANSWERS, FIXED_NOW } from './helpers.js';

async function lastAnswerWithoutDraft() {
  const db = await seeded();
  const agent = createAgent({ db });
  const u = makeUser(db, { interview_done: 0 });
  for (const a of INTERVIEW_ANSWERS.slice(0, -1)) await answerInterview(db, u, a, { agent, now: FIXED_NOW });
  const broken = { ...agent, async draftProfile() { throw new Error('agent down'); } };
  await assert.rejects(answerInterview(db, u, INTERVIEW_ANSWERS.at(-1), { agent: broken, now: FIXED_NOW }), /agent down/);
  assert.equal(interviewState(db, u).draft, null);
  return { db, agent, u };
}
const keywords = (db, u) => JSON.parse(db.prepare('select keywords from users where id=?').get(u).keywords);

test('opening the interview again after the member edited the profile makes only the draft: interests and learned weights stay as the member left them', async () => {
  const { db, agent, u } = await lastAnswerWithoutDraft();
  assert.deepEqual(keywords(db, u), ['러닝', '카페', '전시'], 'the first receipt of the last answer should have saved the profile');
  updateProfile(db, u, { keywords: ['영화', '독서'] });
  const model = getModel(db, u);
  model.w.distance = 0.777;
  saveModel(db, u, model, FIXED_NOW);
  const weightsBefore = j(getModel(db, u));
  const r = await resumeInterview(db, u, { agent, now: FIXED_NOW + 1000 });
  assert.ok(r?.draft?.intro, 'the draft should be made');
  assert.deepEqual(keywords(db, u), ['영화', '독서']);
  assert.equal(j(getModel(db, u)), weightsBefore);
});

test('sending the same last answer again after the member edited the profile makes only the draft', async () => {
  const { db, agent, u } = await lastAnswerWithoutDraft();
  updateProfile(db, u, { keywords: ['영화'] });
  const traitsBefore = db.prepare('select traits, vals, lifestyle, pref from users where id=?').get(u);
  const model = getModel(db, u);
  model.w.distance = 0.321;
  saveModel(db, u, model, FIXED_NOW);
  const weightsBefore = j(getModel(db, u));
  const r = await answerInterview(db, u, INTERVIEW_ANSWERS.at(-1), { agent, now: FIXED_NOW + 1000 });
  assert.equal(r.done, true);
  assert.ok(r.draft?.intro);
  assert.deepEqual(keywords(db, u), ['영화']);
  assert.equal(j(getModel(db, u)), weightsBefore);
  assert.deepEqual({ ...db.prepare('select traits, vals, lifestyle, pref from users where id=?').get(u) }, { ...traitsBefore });
});

test('the last answer and the profile save are one step: if the profile save fails, the answer is not stored and the same answer can be sent again', async () => {
  const db = await seeded();
  const agent = createAgent({ db });
  const u = makeUser(db, { interview_done: 0 });
  for (const a of INTERVIEW_ANSWERS.slice(0, -1)) await answerInterview(db, u, a, { agent, now: FIXED_NOW });
  const answers = () => db.prepare("select count(*) c from interview_messages where user_id=? and role='user'").get(u).c;
  const before = answers();
  failOnceOnQuery(db, /update users set traits=/);
  await assert.rejects(answerInterview(db, u, INTERVIEW_ANSWERS.at(-1), { agent, now: FIXED_NOW }), /injected failure/);
  assert.equal(answers(), before, 'the last answer stayed although the profile save failed');
  const retry = await answerInterview(db, u, INTERVIEW_ANSWERS.at(-1), { agent, now: FIXED_NOW });
  assert.equal(retry.done, true);
  assert.deepEqual(keywords(db, u), ['러닝', '카페', '전시']);
});
