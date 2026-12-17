// 되돌리기(restore)가 await 사이에 끼어들면 옛 번호로 엉뚱한 곳에 쓰지 않는다 (DB 세대 번호)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dbEpoch, bumpDbEpoch } from '../server/db.js';
import { buildBackup, restoreBackup } from '../server/services/backup.js';
import { answerInterview } from '../server/services/interview.js';
import { sendMessage } from '../server/services/chat.js';
import { processDue } from '../server/services/counterpart.js';
import { createAgent } from '../server/ai/agent.js';
import { setSetting } from '../server/services/settings.js';
import { getTodayPick, decide } from '../server/services/recommend.js';
import { seeded, makeUser, startApp, signupViaHttp, onceAfterQuery, INTERVIEW_ANSWERS, FIXED_NOW } from './helpers.js';

const dirs = () => { const d = mkdtempSync(join(tmpdir(), 'sumbada-epoch-')); return { uploadsDir: join(d, 'uploads'), backupsDir: join(d, 'backups') }; };
/** 지금 DB 를 (회원 포함) 백업해 두었다가, 나중에 그 백업으로 되돌리는 함수를 돌려준다. */
const snapshotAndRestorer = (db) => {
  const d = dirs();
  const backup = buildBackup(db, { includeMembers: true, uploadsDir: d.uploadsDir }, FIXED_NOW);
  return () => restoreBackup(db, JSON.parse(JSON.stringify(backup)), d, FIXED_NOW + 1);
};

test('the epoch goes up once for each restore that is committed, and not for a refused one', async () => {
  const db = await seeded();
  const d = dirs();
  const backup = buildBackup(db, { includeMembers: true, uploadsDir: d.uploadsDir }, FIXED_NOW);
  const before = dbEpoch(db);
  assert.throws(() => restoreBackup(db, { format: 'nope' }, d, FIXED_NOW));
  assert.equal(dbEpoch(db), before, 'a refused restore must not change the epoch');
  restoreBackup(db, backup, d, FIXED_NOW);
  assert.equal(dbEpoch(db), before + 1);
  const other = await seeded();
  assert.equal(dbEpoch(other), 0, 'each connection counts on its own');
});

test('interview: a restore during the draft wait gives 409 data_changed, writes nothing, and the answer can be sent again', async () => {
  const db = await seeded();
  const u = makeUser(db, { interview_done: 0 });
  const agent = createAgent({ db });
  for (const a of INTERVIEW_ANSWERS.slice(0, -1)) await answerInterview(db, u, a, { agent, now: FIXED_NOW });
  const restore = snapshotAndRestorer(db);
  const racing = { ...agent, async draftProfile(answers) { restore(); return agent.draftProfile(answers); } };
  await assert.rejects(answerInterview(db, u, INTERVIEW_ANSWERS.at(-1), { agent: racing, now: FIXED_NOW }), (e) => e.status === 409 && e.code === 'data_changed');
  const rows = db.prepare('select step_key from interview_messages where user_id=?').all(u).map((r) => r.step_key);
  assert.ok(!rows.includes('finish') && !rows.includes('draft'), 'the draft was written after the restore');
  const retry = await answerInterview(db, u, INTERVIEW_ANSWERS.at(-1), { agent, now: FIXED_NOW });
  assert.equal(retry.done, true);
});

async function demoMatch() {
  const db = await seeded();
  setSetting(db, 'demo_accept_rate', 1);
  const u = makeUser(db);
  const pick = getTodayPick(db, u, FIXED_NOW).pick;
  decide(db, u, pick.candidateId, 'accept', null, FIXED_NOW, { delayMs: 0 });
  processDue(db, FIXED_NOW + 1, {});
  return { db, u, partner: pick.candidateId, matchId: db.prepare('select id from matches').get().id };
}
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const partnerMessages = (db, partner) => db.prepare('select count(*) c from messages where sender_id=?').get(partner).c;

test('demo reply: a restore while the reply is being written drops the reply quietly', async () => {
  const { db, u, partner, matchId } = await demoMatch();
  const restore = snapshotAndRestorer(db);
  sendMessage(db, matchId, u, '안녕하세요', FIXED_NOW + 2, { delayMs: 0 });
  const before = db.prepare('select count(*) c from messages').get().c;
  let release;
  const slow = new Promise((r) => { release = r; });
  processDue(db, FIXED_NOW + 5, { agent: { demoReply: () => slow } });
  restore();
  release('답장이에요');
  await tick();
  assert.equal(partnerMessages(db, partner), 0, 'the reply was written into the restored database');
  assert.ok(db.prepare('select count(*) c from messages').get().c <= before);
});

test('demo reply: a failing write inside the catch does not crash the process (no unhandled rejection)', async () => {
  const { db, u, matchId } = await demoMatch();
  sendMessage(db, matchId, u, '안녕하세요', FIXED_NOW + 2, { delayMs: 0 });
  const unhandled = [];
  const listener = (err) => unhandled.push(err);
  process.on('unhandledRejection', listener);
  const original = db.prepare;
  db.prepare = function prepare(sql) {
    if (/insert into messages/.test(sql)) throw new Error('injected write failure');
    return original.call(this, sql);
  };
  const logged = [];
  const origError = console.error;
  console.error = (...x) => logged.push(x.join(' '));
  try {
    processDue(db, FIXED_NOW + 5, { agent: { demoReply: () => Promise.reject(new Error('claude down')) } });
    await tick(30);
  } finally {
    delete db.prepare;
    console.error = origError;
    process.off('unhandledRejection', listener);
  }
  assert.deepEqual(unhandled.map((e) => e.message), []);
});

const POLISHED = '다듬은 이유예요';
async function appWithMatch() {
  const made = await startApp();
  const c = made.client();
  await signupViaHttp(c);
  const me = made.db.prepare('select id from users where is_demo=0').get().id;
  setSetting(made.db, 'demo_accept_rate', 1);
  return { ...made, c, me };
}

test('today: a restore while the reason is polished gives 409 data_changed and saves nothing', async () => {
  const { c, close, db, app } = await appWithMatch();
  try {
    const restore = snapshotAndRestorer(db);
    app.locals.ctx.agent = { ...app.locals.ctx.agent, mode: 'claude', async polishReason() { restore(); return POLISHED; } };
    const r = await c.json('GET', '/api/app/today');
    assert.equal(r.status, 409, JSON.stringify(r.body).slice(0, 200));
    assert.equal(r.body.error, 'data_changed');
    assert.equal(db.prepare('select count(*) c from daily_picks where reason like ?').get(`%${POLISHED}%`).c, 0);
  } finally { await close(); }
});

test('coordinate: a restore while the agent works gives 409 data_changed and no appointment', async () => {
  const { c, close, db, app, me } = await appWithMatch();
  try {
    const pick = (await c.json('GET', '/api/app/today')).body.pick.candidate.id;
    await c.json('POST', '/api/app/today/decide', { candidateId: pick, decision: 'accept' });
    const matchId = (await c.json('GET', '/api/app/matches')).body.items[0].id;
    const { dayKey } = await import('../server/lib/time.js');
    const slotKey = `${dayKey(Date.now() + 2 * 86400000)}|lunch`;
    const venueId = db.prepare('select id from venues where is_public=1 and visible=1 order by id').get().id;
    const restore = snapshotAndRestorer(db);
    app.locals.ctx.agent = { ...app.locals.ctx.agent, async coordinate() { restore(); return { proposal: { slotKey, venueId }, message: 'm', slots: [slotKey], mode: 'claude' }; } };
    const r = await c.json('POST', `/api/app/matches/${matchId}/coordinate`, {});
    assert.equal(r.status, 409, JSON.stringify(r.body).slice(0, 200));
    assert.equal(r.body.error, 'data_changed');
    assert.equal(db.prepare('select count(*) c from appointments').get().c, 0);
    assert.ok(me);
  } finally { await close(); }
});

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

test('profile photo: a restore while the file is being uploaded gives 409, keeps the saved path, and removes the new file', async () => {
  const { c, close, db, app } = await appWithMatch();
  try {
    const { readdirSync } = await import('node:fs');
    const form = () => { const f = new FormData(); f.append('photo', new Blob([PNG], { type: 'image/png' }), 'me.png'); return f; };
    const first = (await (await c.raw('POST', '/api/app/me/photo', { form: form() })).json()).photoUrl;
    onceAfterQuery(db, /update appointments set status='done'/, () => bumpDbEpoch(db)); // 요청 처리가 업로드를 기다리기 시작한 직후
    const r = await c.raw('POST', '/api/app/me/photo', { form: form() });
    assert.equal(r.status, 409);
    assert.equal(db.prepare('select photo_path from users where is_demo=0').get().photo_path, first);
    assert.equal(readdirSync(join(app.locals.ctx.uploadsDir, 'profile')).length, 1, 'the new upload was left behind');
  } finally { await close(); }
});

test('signup: a restore while the password is being hashed gives 409 and creates no member', async () => {
  const { client, close, db } = await startApp();
  try {
    const c = client();
    const phone = '01055554444';
    const code = (await c.json('POST', '/api/auth/request-code', { target: phone, purpose: 'phone' })).body.demoCode;
    const token = (await c.json('POST', '/api/auth/verify-code', { target: phone, purpose: 'phone', code })).body.token;
    onceAfterQuery(db, /select 1 from users where phone=\?/, () => bumpDbEpoch(db));
    const r = await c.json('POST', '/api/auth/signup', { phoneToken: token, realName: '테스터', nickname: '해운대러너', gender: 'M', seeking: 'F', birthYear: 2000, district: '해운대구', jobType: 'student', password: 'pass1234!', busanConfirm: true });
    assert.equal(r.status, 409, JSON.stringify(r.body).slice(0, 200));
    assert.equal(r.body.error, 'data_changed');
    assert.equal(db.prepare('select count(*) c from users where is_demo=0').get().c, 0);
  } finally { await close(); }
});
