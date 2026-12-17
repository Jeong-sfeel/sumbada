// 회원 앱: 오늘의 추천 이유 다듬기(기다리는 동안 상황이 바뀜)와 프로필 사진 교체
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { eligibleCandidates } from '../server/services/recommend.js';
import { startApp, signupViaHttp, failOnceOnQuery } from './helpers.js';

const POLISHED = '다듬은 이유 문장이에요';

/** 가짜 agent: mode 가 claude 이고, polishReason 이 기다리는 동안 onPolish 가 상황을 바꾼다. */
function fakeClaude(app, onPolish) {
  const ctx = app.locals.ctx;
  const calls = { n: 0 };
  ctx.agent = { ...ctx.agent, mode: 'claude', async polishReason() { calls.n += 1; await onPolish?.(); return POLISHED; } };
  return calls;
}
const savedReason = (db, me) => db.prepare('select candidate_id, reason from daily_picks where user_id=?').all(me);

test('B1: when the pick is polished and nothing changes meanwhile, the polished reason is saved on that pick and returned', async () => {
  const { client, close, db, app } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c);
    const me = db.prepare('select id from users where is_demo=0').get().id;
    const calls = fakeClaude(app);
    const r = (await c.json('GET', '/api/app/today')).body;
    assert.equal(r.pick.reason.polished, POLISHED);
    assert.equal(JSON.parse(savedReason(db, me)[0].reason).polished, POLISHED);
    assert.equal((await c.json('GET', '/api/app/today')).body.pick.reason.polished, POLISHED);
    assert.equal(calls.n, 1, 'a saved polished reason must not be polished again');
  } finally { await close(); }
});

test('B1: if the candidate blocks the member while the reason is being polished, the response has no profile of that candidate and nothing is saved', async () => {
  const { client, close, db, app } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c);
    const me = db.prepare('select id from users where is_demo=0').get().id;
    let blocker = null;
    fakeClaude(app, () => {
      blocker = db.prepare('select candidate_id from daily_picks where user_id=?').get(me).candidate_id;
      db.prepare('insert into blocks(user_id, target_id, created_at) values (?,?,?)').run(blocker, me, Date.now());
    });
    const r = await c.json('GET', '/api/app/today');
    assert.equal(r.status, 200);
    assert.ok(blocker, 'the block did not happen while waiting');
    assert.equal(r.body.pick, null, 'the blocked candidate was still shown');
    assert.equal(r.body.reasonCode, 'no_candidates');
    assert.ok(!JSON.stringify(r.body).includes(POLISHED));
    assert.ok(!savedReason(db, me).some((row) => row.reason.includes(POLISHED)), 'the polished reason was saved anyway');
  } finally { await close(); }
});

test('B1: if the pick changes to another candidate while the reason is being polished, the old reason is not saved on the new pick', async () => {
  const { client, close, db, app } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c);
    const me = db.prepare('select id from users where is_demo=0').get().id;
    let other = null;
    fakeClaude(app, () => {
      const now = db.prepare('select candidate_id from daily_picks where user_id=?').get(me).candidate_id;
      other = eligibleCandidates(db, me).find((x) => x.id !== now).id;
      db.prepare('update daily_picks set candidate_id=? where user_id=?').run(other, me);
    });
    const r = (await c.json('GET', '/api/app/today')).body;
    assert.ok(other, 'the pick was not changed while waiting');
    assert.equal(r.pick.candidate.id, other, 'the response must show the new pick');
    const rows = savedReason(db, me);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].candidate_id, other);
    assert.ok(!rows[0].reason.includes(POLISHED), 'the old reason was saved on the new pick');
    assert.ok(!r.pick.reason.polished, 'the old polished reason was returned with the new candidate');
  } finally { await close(); }
});

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const photoForm = () => { const f = new FormData(); f.append('photo', new Blob([PNG], { type: 'image/png' }), 'me.png'); return f; };
const profileFiles = (app) => readdirSync(join(app.locals.ctx.uploadsDir, 'profile'));

test('B2: a new profile photo replaces the old file only after the new path is saved', async () => {
  const { client, close, db, app } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c, { finishInterview: false });
    const first = (await (await c.raw('POST', '/api/app/me/photo', { form: photoForm() })).json()).photoUrl;
    const second = (await (await c.raw('POST', '/api/app/me/photo', { form: photoForm() })).json()).photoUrl;
    assert.notEqual(first, second);
    assert.deepEqual(profileFiles(app), [basename(second)], 'the old file must be gone after a successful replacement');
    assert.equal(db.prepare('select photo_path from users where is_demo=0').get().photo_path, second);
  } finally { await close(); }
});

test('B2: if saving the new path fails, the old photo file stays and the new upload is removed', { timeout: 15000 }, async () => {
  const { client, close, db, app } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c, { finishInterview: false });
    const first = (await (await c.raw('POST', '/api/app/me/photo', { form: photoForm() })).json()).photoUrl;
    failOnceOnQuery(db, /update users set photo_path/);
    const r = await c.raw('POST', '/api/app/me/photo', { form: photoForm() });
    assert.equal(r.status, 500);
    assert.ok(existsSync(join(app.locals.ctx.uploadsDir, 'profile', basename(first))), 'the old photo file was deleted although the save failed');
    assert.deepEqual(profileFiles(app), [basename(first)], 'the new upload was left behind');
    assert.equal(db.prepare('select photo_path from users where is_demo=0').get().photo_path, first);
  } finally { await close(); }
});
