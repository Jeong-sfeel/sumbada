// 고침 12차 T2: 회원 길에서 AI 응답이나 파일 올리기를 기다린 뒤에는 requireUser 의 검사 전체를 같은 함수(checkUser)로 다시 하고 그 회원의 것을 쓴다.
// 기다리는 사이 그 회원이 정지되거나 (403: 약속 조율은 도구의 확인이 먼저라 member_inactive, 나머지는 suspended) 로그아웃되면 (401 login_required) 기다리던 요청은 쓰지 않고 그 코드로 끝난다.
// 시험은 기다림을 실제로 만든다: AI 길은 가짜 agent 의 함수를 붙잡아 두고, 사진 길은 요청 몸통을 늦게 보낸다.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { setSetting } from '../server/services/settings.js';
import { startApp, signupViaHttp, adminLogin, INTERVIEW_ANSWERS, FIXED_NOW } from './helpers.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, what) {
  for (let i = 0; i < 300; i += 1) { if (cond()) return; await sleep(10); }
  assert.fail(`기다림 끝: ${what}`);
}
const gate = () => { let release; const p = new Promise((r) => { release = r; }); let entered; const e = new Promise((r) => { entered = r; }); return { wait: async () => { entered(); await p; }, entered: e, release }; };
function slowMultipart(c, path, { field, filename, mime, content }) {
  const boundary = `----sumbada${Math.random().toString(16).slice(2)}`;
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const half = Math.floor(content.length / 2);
  let ctrl;
  const body = new ReadableStream({ start(cc) { ctrl = cc; cc.enqueue(head); cc.enqueue(content.subarray(0, half)); } });
  const result = fetch(c.base + path, { method: 'POST', headers: { ...c.authHeaders(), 'content-type': `multipart/form-data; boundary=${boundary}` }, body, duplex: 'half' })
    .then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
  return { result, rest() { ctrl.enqueue(content.subarray(half)); ctrl.enqueue(tail); ctrl.close(); } };
}

async function setup(opts = {}) {
  const clock = { calls: 0, now() { clock.calls += 1; return FIXED_NOW; } };
  const made = await startApp({ now: () => clock.now() });
  const c = made.client();
  await signupViaHttp(c, opts);
  const me = made.db.prepare('select id from users where is_demo=0').get().id;
  return { ...made, clock, c, me };
}
const agentOf = (s) => s.app.locals.ctx.agent;
const setAgent = (s, patch) => { s.app.locals.ctx.agent = { ...agentOf(s), ...patch }; };

// 길마다 begin(s) → { finish, snapshot, unchanged } 을 돌려준다. finish() 는 풀어 주고 응답을 돌려준다. snapshot() 은 그 길이 쓰는 것.
const PATHS = {
  '오늘의 추천 (이유 다듬기)': {
    ok: 200,
    async begin(s) {
      const g = gate();
      setAgent(s, { mode: 'claude', async polishReason() { await g.wait(); return '다듬은 이유'; } });
      // 추천 줄 자체는 기다리기 전에 만들어진다. 기다린 뒤에 쓰는 것은 그 줄의 다듬은 이유(polished)다.
      const snapshot = () => JSON.stringify(s.db.prepare('select reason from daily_picks where user_id=?').all(s.me).map((r) => JSON.parse(r.reason).polished ?? null));
      const unchanged = JSON.stringify([null]);
      const p = s.c.json('GET', '/api/app/today');
      await g.entered;
      return { finish: async () => { g.release(); return p; }, snapshot, unchanged };
    },
  },
  '인터뷰 마지막 답 (초안 만들기)': {
    ok: 200, signup: { finishInterview: false },
    async begin(s) {
      await s.c.json('GET', '/api/app/interview');
      for (const a of INTERVIEW_ANSWERS.slice(0, -1)) assert.equal((await s.c.json('POST', '/api/app/interview', { answer: a })).status, 200);
      const g = gate();
      const real = agentOf(s).draftProfile;
      setAgent(s, { async draftProfile(...args) { await g.wait(); return real.apply(agentOf(s), args); } });
      const drafts = () => s.db.prepare("select count(*) c from interview_messages where user_id=? and step_key in ('finish','draft')").get(s.me).c;
      const p = s.c.json('POST', '/api/app/interview', { answer: INTERVIEW_ANSWERS.at(-1) });
      await g.entered;
      return { finish: async () => { g.release(); return p; }, snapshot: drafts, unchanged: 0 };
    },
  },
  '인터뷰 화면 열기 (빠진 초안 다시 만들기)': {
    ok: 200, signup: { finishInterview: false },
    async begin(s) {
      await s.c.json('GET', '/api/app/interview');
      for (const a of INTERVIEW_ANSWERS.slice(0, -1)) await s.c.json('POST', '/api/app/interview', { answer: a });
      const real = agentOf(s).draftProfile;
      setAgent(s, { async draftProfile() { throw new Error('초안 실패'); } }); // 마지막 답은 저장되고 초안은 없다
      await s.c.json('POST', '/api/app/interview', { answer: INTERVIEW_ANSWERS.at(-1) });
      const g = gate();
      setAgent(s, { async draftProfile(...args) { await g.wait(); return real.apply(agentOf(s), args); } });
      const drafts = () => s.db.prepare("select count(*) c from interview_messages where user_id=? and step_key in ('finish','draft')").get(s.me).c;
      const unchanged = drafts();
      const p = s.c.json('GET', '/api/app/interview');
      await g.entered;
      return { finish: async () => { g.release(); return p; }, snapshot: drafts, unchanged };
    },
  },
  '약속 조율': {
    ok: 200, suspendedCode: 'member_inactive', // 정지는 조율 도구(약속 서비스)의 확인이 먼저라 match.js 의 재확인에 닿기 전에 'member_inactive' 로 끝난다. 로그아웃은 이 재확인만 잡는다
    async begin(s) {
      setSetting(s.db, 'demo_accept_rate', 1);
      const pick = (await s.c.json('GET', '/api/app/today')).body.pick.candidate.id;
      await s.c.json('POST', '/api/app/today/decide', { candidateId: pick, decision: 'accept' });
      const matchId = (await s.c.json('GET', '/api/app/matches')).body.items[0].id;
      s.db.prepare('update users set availability=? where id in (?,?)').run(JSON.stringify({ sat: ['afternoon'], sun: ['evening'] }), s.me, pick);
      const g = gate();
      const real = agentOf(s).coordinate;
      setAgent(s, { async coordinate(...args) { await g.wait(); return real.apply(agentOf(s), args); } });
      const snapshot = () => s.db.prepare('select count(*) c from appointments').get().c;
      const unchanged = snapshot();
      const p = s.c.json('POST', `/api/app/matches/${matchId}/coordinate`);
      await g.entered;
      return { finish: async () => { g.release(); return p; }, snapshot, unchanged };
    },
  },
  '사진 올리기': {
    ok: 200,
    async begin(s) {
      const dir = join(s.app.locals.ctx.uploadsDir, 'profile');
      const files = existsSync(dir) ? readdirSync(dir) : [];
      const snapshot = () => JSON.stringify([s.db.prepare('select photo_path from users where id=?').get(s.me).photo_path, existsSync(dir) ? readdirSync(dir).sort() : []]);
      const unchanged = snapshot();
      const calls = s.clock.calls;
      const up = slowMultipart(s.c, '/api/app/me/photo', { field: 'photo', filename: 'me.png', mime: 'image/png', content: Buffer.alloc(4000, 3) });
      await until(() => s.clock.calls > calls && (existsSync(dir) ? readdirSync(dir).length : 0) > files.length, '올리기가 시작됨');
      return { finish: () => { up.rest(); return up.result; }, snapshot, unchanged };
    },
  },
};

for (const [label, spec] of Object.entries(PATHS)) {
  test(`[12차-T2] ${label}: nothing happened while waiting: it goes through as before`, async () => {
    const s = await setup(spec.signup);
    try {
      const w = await spec.begin(s);
      const res = await w.finish();
      assert.equal(res.status, spec.ok, JSON.stringify(res.body));
      assert.notEqual(w.snapshot(), w.unchanged, '쓰는 것이 실제로 쓰였다 (아래 시험이 "쓰지 않음" 을 뜻 있게 본다)');
    } finally { await s.close(); }
  });

  test(`[12차-T2] ${label}: the member was suspended while waiting: 403 ${spec.suspendedCode ?? 'suspended'} and nothing is written`, async () => {
    const s = await setup(spec.signup);
    try {
      const w = await spec.begin(s);
      s.db.prepare("update users set status='suspended' where id=?").run(s.me);
      const res = await w.finish();
      assert.equal(res.status, 403, JSON.stringify(res.body));
      assert.equal(res.body.error, spec.suspendedCode ?? 'suspended');
      assert.equal(w.snapshot(), w.unchanged);
    } finally { await s.close(); }
  });

  test(`[12차-T2] ${label}: the member logged out (session removed) while waiting: 401 login_required and nothing is written`, async () => {
    const s = await setup(spec.signup);
    try {
      const w = await spec.begin(s);
      s.db.prepare('delete from user_sessions where user_id=?').run(s.me);
      const res = await w.finish();
      assert.equal(res.status, 401, JSON.stringify(res.body));
      assert.equal(res.body.error, 'login_required');
      assert.equal(w.snapshot(), w.unchanged);
    } finally { await s.close(); }
  });
}

/** 마지막 답은 저장됐고 초안은 없는 회원의 인터뷰 화면 열기 요청을 AI 기다림 중에 붙잡아 둔다. headers: 그 요청에 실을 머리글. failAfterWait: 기다림이 끝나면 AI 가 실패한다. */
async function openInterviewWaiting(s, { headers = {}, failAfterWait = false } = {}) {
  await s.c.json('GET', '/api/app/interview');
  for (const a of INTERVIEW_ANSWERS.slice(0, -1)) await s.c.json('POST', '/api/app/interview', { answer: a });
  const real = agentOf(s).draftProfile; // 진짜 초안 만들기를 먼저 잡아 둔다 (아래에서 실패하는 것으로 갈아 끼우기 전에)
  setAgent(s, { async draftProfile() { throw new Error('초안 실패'); } });
  await s.c.json('POST', '/api/app/interview', { answer: INTERVIEW_ANSWERS.at(-1) });
  const g = gate();
  setAgent(s, { async draftProfile(...args) { await g.wait(); if (failAfterWait) throw new Error('AI 실패'); return real.apply(agentOf(s), args); } });
  const p = s.c.raw('GET', '/api/app/interview', { headers }).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
  await g.entered;
  return { finish: async () => { g.release(); return p; } };
}

test('[12차-c] GET /interview: the member logged out while the AI was working and the AI then FAILED: still 401 login_required (the re-check runs after the wait whether or not the AI succeeded), and no interview content goes out', async () => {
  const s = await setup({ finishInterview: false });
  try {
    const w = await openInterviewWaiting(s, { failAfterWait: true });
    s.db.prepare('delete from user_sessions where user_id=?').run(s.me);
    const res = await w.finish();
    assert.equal(res.status, 401, JSON.stringify(res.body));
    assert.equal(res.body.error, 'login_required');
    assert.equal(res.body.messages, undefined);
  } finally { await s.close(); }
});

test('[12차-c] GET /interview: a restore WITHOUT members was confirmed while the AI was working, and the request carries its account mark: 409 data_restored, no interview content goes out (the 409 is not swallowed)', async () => {
  const s = await setup({ finishInterview: false });
  try {
    const actor = (await s.c.json('GET', '/api/auth/me')).body.actor;
    assert.match(actor, /^u\d+\.[0-9a-f]{12}$/);
    const drafts = () => s.db.prepare("select count(*) c from interview_messages where user_id=? and step_key in ('finish','draft')").get(s.me).c;
    const w = await openInterviewWaiting(s, { headers: { 'x-sumbada-actor': actor } }); // AI 는 기다림 뒤 성공한다
    const owner = s.client();
    await adminLogin(owner, 'owner');
    const backup = await (await owner.raw('GET', '/api/admin/backup')).text(); // 회원 표가 없는 백업
    const f = new FormData();
    f.append('file', new Blob([backup], { type: 'application/json' }), 'backup.json');
    assert.equal((await owner.raw('POST', '/api/admin/backup/restore', { form: f })).status, 200);
    const log = mock.method(console, 'error', () => {});
    let res;
    try { res = await w.finish(); } finally { log.mock.restore(); }
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, 'data_restored');
    assert.equal(res.body.messages, undefined);
    // AI 는 성공했고, guard 가 409 를 던졌고 (라우트가 로그만 남기고 삼킨 오류의 문장이 data_restored 의 문장이다), 그래서 초안 줄은 쓰이지 않았다. 409 는 라우트의 재검사가 다시 던진 것이다.
    assert.ok(log.mock.calls.some((c) => String(c.arguments.join(' ')).includes('데이터가 백업으로 되돌려졌어요')), 'guard 가 던진 오류가 로그에 남았다');
    assert.equal(drafts(), 0, '초안 줄이 쓰이지 않았다');
  } finally { await s.close(); }
});

test('[소스 확인][12차-T2] requireUser and the re-check call the same checkUser; the waiting member roads call the re-check after their wait and before the write', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const mw = read('server/auth/middleware.js');
  const req = mw.slice(mw.indexOf('export function requireUser'), mw.indexOf('export function recheckUserOf'));
  const rec = mw.slice(mw.indexOf('export function recheckUserOf'), mw.indexOf('export function checkAdmin'));
  assert.ok(req.includes('checkUser(req)') && rec.includes('checkUser(req)'));
  const app = read('server/routes/app.js');
  const photo = app.slice(app.indexOf("'/me/photo'"));
  assert.ok(photo.indexOf('recheckUserOf(req)') > 0 && photo.indexOf('recheckUserOf(req)') < photo.indexOf('setPhoto('));
  const today = app.slice(app.indexOf("r.get('/today'"));
  assert.ok(today.indexOf('await agent.polishReason') < today.indexOf('recheckUserOf(req)') && today.indexOf('recheckUserOf(req)') < today.indexOf('update daily_picks'));
  assert.ok(app.includes('guard: () => recheckUserOf(req)'));
  const interview = read('server/services/interview.js');
  const fin = interview.slice(interview.indexOf('async function finishInterview'));
  assert.ok(fin.indexOf('await agent.draftProfile') < fin.indexOf('guard()') && fin.indexOf('guard()') < fin.indexOf("addMessage(db, userId, 'bada', 'finish'"));
  const match = read('server/routes/match.js');
  const co = match.slice(match.indexOf("'/matches/:id/coordinate'"));
  assert.ok(co.indexOf('await agent.coordinate') < co.indexOf('recheckUserOf(req)') && co.indexOf('recheckUserOf(req)') < co.indexOf('proposeAppointment('));
});
