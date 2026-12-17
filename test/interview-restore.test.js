// 인터뷰 마지막 답과 되돌리기
// (a) 세대 번호는 회원 표가 든 백업을 되돌렸을 때만 올린다.
// (b) 마지막 답이 저장됐는데 초안이 없으면, 다시 요청할 때 초안을 다시 만들어 준다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dbEpoch } from '../server/db.js';
import { buildBackup, restoreBackup } from '../server/services/backup.js';
import { answerInterview, interviewState, resumeInterview } from '../server/services/interview.js';
import { createAgent } from '../server/ai/agent.js';
import { seeded, makeUser, startApp, signupViaHttp, INTERVIEW_ANSWERS, FIXED_NOW } from './helpers.js';

const dirs = () => { const d = mkdtempSync(join(tmpdir(), 'sumbada-ir-')); return { uploadsDir: join(d, 'uploads'), backupsDir: join(d, 'backups') }; };
const stepKeys = (db, u) => db.prepare('select step_key from interview_messages where user_id=?').all(u).map((r) => r.step_key);

test('(a) a restore of a backup without member tables does not raise the epoch; one with member tables does', async () => {
  const db = await seeded();
  const d = dirs();
  const content = buildBackup(db, { includeMembers: false, uploadsDir: d.uploadsDir }, FIXED_NOW);
  const full = buildBackup(db, { includeMembers: true, uploadsDir: d.uploadsDir }, FIXED_NOW);
  const before = dbEpoch(db);
  restoreBackup(db, JSON.parse(JSON.stringify(content)), d, FIXED_NOW);
  assert.equal(dbEpoch(db), before, 'a restore that leaves the members alone must not change the epoch');
  restoreBackup(db, JSON.parse(JSON.stringify(full)), d, FIXED_NOW + 1);
  assert.equal(dbEpoch(db), before + 1);
});

async function allButLast(db, agent) {
  const u = makeUser(db, { interview_done: 0 });
  for (const a of INTERVIEW_ANSWERS.slice(0, -1)) await answerInterview(db, u, a, { agent, now: FIXED_NOW });
  return u;
}

test('(b) restore WITH members after the last answer was saved but before the draft: the retry with the same answer gets a draft (no interview_finished)', async () => {
  const db = await seeded();
  const agent = createAgent({ db });
  const u = await allButLast(db, agent);
  const d = dirs();
  const racing = {
    ...agent,
    async draftProfile(answers) {
      // 마지막 답이 저장된 뒤의 상태를 백업해 두었다가 되돌린다 → 답 13개, 초안 없음
      const backup = buildBackup(db, { includeMembers: true, uploadsDir: d.uploadsDir }, FIXED_NOW);
      restoreBackup(db, JSON.parse(JSON.stringify(backup)), d, FIXED_NOW + 1);
      return agent.draftProfile(answers);
    },
  };
  await assert.rejects(answerInterview(db, u, INTERVIEW_ANSWERS.at(-1), { agent: racing, now: FIXED_NOW }), (e) => e.status === 409 && e.code === 'data_changed');
  assert.ok(!stepKeys(db, u).includes('draft'));
  assert.equal(interviewState(db, u).index, INTERVIEW_ANSWERS.length, 'the last answer should still be saved');
  const retry = await answerInterview(db, u, INTERVIEW_ANSWERS.at(-1), { agent, now: FIXED_NOW });
  assert.equal(retry.done, true);
  assert.ok(retry.draft?.intro && retry.draft?.idealType);
  assert.equal(stepKeys(db, u).filter((k) => k === 'draft').length, 1);
  assert.equal(stepKeys(db, u).filter((k) => k === 'user').length, 0);
  assert.equal(db.prepare("select count(*) c from interview_messages where user_id=? and role='user'").get(u).c, INTERVIEW_ANSWERS.length, 'the answer must not be stored twice');
});

test('(b) the draft step failed (agent throws): sending again, or opening the interview again, gives a draft', async () => {
  const db = await seeded();
  const agent = createAgent({ db });
  const u = await allButLast(db, agent);
  const broken = { ...agent, async draftProfile() { throw new Error('agent down'); } };
  await assert.rejects(answerInterview(db, u, INTERVIEW_ANSWERS.at(-1), { agent: broken, now: FIXED_NOW }), /agent down/);
  assert.equal(interviewState(db, u).draft, null);
  assert.equal(interviewState(db, u).step, null);
  const retry = await answerInterview(db, u, INTERVIEW_ANSWERS.at(-1), { agent, now: FIXED_NOW });
  assert.equal(retry.done, true);
  assert.ok(retry.draft);

  const v = await allButLast(db, agent);
  await assert.rejects(answerInterview(db, v, INTERVIEW_ANSWERS.at(-1), { agent: broken, now: FIXED_NOW }), /agent down/);
  await resumeInterview(db, v, { agent, now: FIXED_NOW });
  const state = interviewState(db, v);
  assert.ok(state.draft?.intro, 'opening the interview again must give a draft');
  assert.equal(stepKeys(db, v).filter((k) => k === 'draft').length, 1);
  await resumeInterview(db, v, { agent, now: FIXED_NOW });
  assert.equal(stepKeys(db, v).filter((k) => k === 'draft').length, 1, 'a second open must not add another draft');
});

test('(b) once a draft exists, or the draft was accepted, sending a 14th answer is still refused with 409 interview_finished', async () => {
  const db = await seeded();
  const agent = createAgent({ db });
  const u = await allButLast(db, agent);
  await answerInterview(db, u, INTERVIEW_ANSWERS.at(-1), { agent, now: FIXED_NOW });
  await assert.rejects(answerInterview(db, u, '또', { agent, now: FIXED_NOW }), (e) => e.status === 409 && e.code === 'interview_finished');
  db.prepare('update users set interview_done=1 where id=?').run(u);
  db.prepare("delete from interview_messages where user_id=? and step_key='draft'").run(u);
  await assert.rejects(answerInterview(db, u, '또', { agent, now: FIXED_NOW }), (e) => e.status === 409 && e.code === 'interview_finished');
});

test('(b) two retries at once leave one finish message and one draft', async () => {
  const db = await seeded();
  const agent = createAgent({ db });
  const u = await allButLast(db, agent);
  const broken = { ...agent, async draftProfile() { throw new Error('agent down'); } };
  await assert.rejects(answerInterview(db, u, INTERVIEW_ANSWERS.at(-1), { agent: broken, now: FIXED_NOW }), /agent down/);
  const slow = { ...agent, async draftProfile(a) { await new Promise((r) => setTimeout(r, 20)); return agent.draftProfile(a); } };
  const [x, y] = await Promise.all([answerInterview(db, u, INTERVIEW_ANSWERS.at(-1), { agent: slow, now: FIXED_NOW }), answerInterview(db, u, INTERVIEW_ANSWERS.at(-1), { agent: slow, now: FIXED_NOW })]);
  assert.ok(x.draft && y.draft);
  assert.equal(stepKeys(db, u).filter((k) => k === 'draft').length, 1);
  assert.equal(stepKeys(db, u).filter((k) => k === 'finish').length, 1);
});

test('(b) over HTTP: after a failed draft, GET /api/app/interview returns the draft (done is still false) and the screen can save it', async () => {
  const { client, close, app } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c, { finishInterview: false });
    await c.json('GET', '/api/app/interview');
    for (const a of INTERVIEW_ANSWERS.slice(0, -1)) assert.equal((await c.json('POST', '/api/app/interview', { answer: a })).status, 200);
    const ctx = app.locals.ctx;
    const good = ctx.agent;
    ctx.agent = { ...good, async draftProfile() { throw new Error('agent down'); } };
    const failed = await c.json('POST', '/api/app/interview', { answer: INTERVIEW_ANSWERS.at(-1) });
    assert.equal(failed.status, 500);
    ctx.agent = good;
    const reopened = await c.json('GET', '/api/app/interview');
    assert.equal(reopened.status, 200);
    assert.equal(reopened.body.step, null);
    assert.equal(reopened.body.done, false);
    assert.ok(reopened.body.draft?.intro, 'the reopened interview has no draft');
    const accept = await c.json('POST', '/api/app/interview/accept', { intro: reopened.body.draft.intro, idealType: reopened.body.draft.idealType });
    assert.equal(accept.status, 200);
  } finally { await close(); }
});

test('(b) over HTTP: if making the draft fails again while opening the screen, the screen still loads (without a draft)', async () => {
  const { client, close, app } = await startApp();
  const original = console.error;
  try {
    const c = client();
    await signupViaHttp(c, { finishInterview: false });
    await c.json('GET', '/api/app/interview');
    const ctx = app.locals.ctx;
    const good = ctx.agent;
    ctx.agent = { ...good, async draftProfile() { throw new Error('agent down'); } };
    for (const a of INTERVIEW_ANSWERS.slice(0, -1)) await c.json('POST', '/api/app/interview', { answer: a });
    assert.equal((await c.json('POST', '/api/app/interview', { answer: INTERVIEW_ANSWERS.at(-1) })).status, 500);
    console.error = () => {};
    const r = await c.json('GET', '/api/app/interview');
    console.error = original;
    assert.equal(r.status, 200);
    assert.equal(r.body.draft, null);
    ctx.agent = good;
    assert.ok((await c.json('GET', '/api/app/interview')).body.draft);
  } finally { console.error = original; await close(); }
});

test('(b) the interview screen has a way to ask for the draft again when all answers are saved but there is no draft', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(join(import.meta.dirname, '..', 'public/assets/js/app/pages/interview.js'), 'utf8');
  assert.ok(src.includes('data-retry-draft'), 'no retry button');
  assert.ok(src.includes('초안을 아직 만들지 못했어요'), 'no explanation for the missing draft');
  assert.ok(/data-retry-draft[\s\S]*api\('\/api\/app\/interview'\)/.test(src) || /api\('\/api\/app\/interview'\)[\s\S]*data-retry-draft/.test(src));
});

test('(b) opening the interview while a member-including restore lands during the draft wait gives 409 data_changed (no other member\'s data is returned)', async () => {
  const { client, close, app, db } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c, { finishInterview: false });
    await c.json('GET', '/api/app/interview');
    for (const a of INTERVIEW_ANSWERS.slice(0, -1)) await c.json('POST', '/api/app/interview', { answer: a });
    const ctx = app.locals.ctx;
    const good = ctx.agent;
    ctx.agent = { ...good, async draftProfile() { throw new Error('agent down'); } };
    assert.equal((await c.json('POST', '/api/app/interview', { answer: INTERVIEW_ANSWERS.at(-1) })).status, 500);
    // 답 13개, 초안 없음. 이제 화면을 여는데, 초안을 기다리는 사이 회원 포함 되돌리기가 확정된다.
    const d = dirs();
    const backup = buildBackup(db, { includeMembers: true, uploadsDir: d.uploadsDir }, FIXED_NOW);
    ctx.agent = { ...good, async draftProfile(answers) { restoreBackup(db, JSON.parse(JSON.stringify(backup)), d, FIXED_NOW + 1); return good.draftProfile(answers); } };
    const r = await c.json('GET', '/api/app/interview');
    assert.equal(r.status, 409, JSON.stringify(r.body).slice(0, 200));
    assert.equal(r.body.error, 'data_changed');
  } finally { await close(); }
});
