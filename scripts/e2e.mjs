// 전 과정 점검 (E2E): 임시 폴더로 실제 서버를 띄우고 HTTP 로 회원 흐름과 관리자 흐름을 끝까지 진행합니다.
// 실행: npm run e2e   (실제 data/·uploads/·backups/ 는 건드리지 않습니다)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { ADMIN_PASSWORD_ENV } from '../server/auth/admin-password-policy.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'sumbada-e2e-'));
// 시험에서는 E2E_PORT 로 포트를 정해 '이미 다른 프로그램이 쓰는 포트' 상황을 만든다.
const port = process.env.E2E_PORT ? Number(process.env.E2E_PORT) : 4100 + Math.floor(Math.random() * 800);
const base = `http://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;

// 관리자 비밀번호는 실행마다 새로 만든다 (저장소에는 고정 값이 없다). 값은 출력하지 않는다.
const ADMIN_PASSWORDS = Object.fromEntries(Object.keys(ADMIN_PASSWORD_ENV).map((u) => [u, `E2e-${randomBytes(12).toString('hex')}`]));
const server = spawn(process.execPath, [join(ROOT, 'server', 'index.js')], {
  cwd: ROOT,
  env: {
    ...process.env, HOST: '127.0.0.1', PORT: String(port), DATA_DIR: join(dir, 'data'), UPLOADS_DIR: join(dir, 'uploads'), BACKUPS_DIR: join(dir, 'backups'),
    DEMO_RESPONSE_DELAY_MS: '0', ANTHROPIC_API_KEY: '', DEMO_PHONE_ONLY: '0', // 이 PC 의 .env 에 시연판 번호 제한이 켜져 있어도 이 점검은 끈 채로 돈다
    ...Object.fromEntries(Object.entries(ADMIN_PASSWORD_ENV).map(([u, name]) => [name, ADMIN_PASSWORDS[u]])),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });
// 자식이 죽었으면(종료 코드나 신호가 생겼으면) 포트가 응답해도 그것은 우리 서버가 아니다. 그때부터는 어떤 요청도 보내지 않는다.
let serverExit = null;
server.on('exit', (code, signal) => { serverExit = { code, signal }; });
server.on('error', (err) => { serverExit = { code: null, signal: null, error: err.message }; });
const serverDied = () => serverExit !== null;
const deathNote = () => `서버 프로세스가 끝났어요 (종료 코드 ${serverExit.code ?? serverExit.signal ?? serverExit.error}). 이 포트에 응답하는 것이 있어도 우리 서버가 아니라서 요청을 보내지 않아요.`;
// 서버가 준비됐는지는 자식의 출력에서 '서버가 켜졌어요' 줄과 이 포트를 본 뒤에만 인정한다.
const startedLine = new RegExp(`서버가 켜졌어요 → http://localhost:${port}(?!\\d)`);
const serverSaidStarted = () => startedLine.test(serverLog);

/** 이 스크립트를 끝내야 하는 오류 (뒤 단계를 돌리지 않는다). */
class FatalStep extends Error {}

function client() {
  const jar = new Map();
  let csrf = null;
  const c = {
    setCsrf(v) { csrf = v; },
    async raw(method, path, body, extraHeaders = {}) {
      if (serverDied()) throw new FatalStep(deathNote());
      const headers = { ...extraHeaders };
      if (jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
      if (csrf) headers['x-csrf-token'] = csrf;
      if (body !== undefined) headers['content-type'] = 'application/json';
      const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      for (const sc of res.headers.getSetCookie?.() || []) {
        const [pair] = sc.split(';');
        const i = pair.indexOf('=');
        const v = pair.slice(i + 1);
        if (!v || /Expires=Thu, 01 Jan 1970/i.test(sc)) jar.delete(pair.slice(0, i)); else jar.set(pair.slice(0, i), v);
      }
      return res;
    },
    async json(method, path, body, extraHeaders) {
      const res = await c.raw(method, path, body, extraHeaders);
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      return { status: res.status, body: data };
    },
  };
  return c;
}

async function step(name, fn) {
  if (serverDied()) throw new FatalStep(deathNote()); // 단계가 시작될 때마다 자기 서버가 살아 있는지 본다
  try {
    const note = await fn();
    passed++;
    console.log(`  ✔ ${name}${note ? `  — ${note}` : ''}`);
  } catch (err) {
    failed++;
    console.log(`  ✘ ${name}\n      ${err.message}`);
    if (err instanceof FatalStep) throw err; // 준비 단계 실패 등 — 뒤 단계를 돌리지 않는다
  }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

const PREP_STOP = '관리자 준비 단계가 실패해서 뒤 단계를 돌리지 않아요.';

/** 관리자 준비 단계: 통신 예외나 예상 밖의 오류를 포함한 모든 실패를 FatalStep 으로 바꿔 뒤 단계를 돌리지 않고 끝낸다. */
async function adminPrep(what, fn) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof FatalStep) throw err;
    throw new FatalStep(`${what} 실패: ${err?.message || err} — ${PREP_STOP}`);
  }
}

async function adminLogin(username) {
  return adminPrep(`${username} 로그인·비밀번호 변경`, async () => {
    const c = client();
    const l = await c.json('POST', '/api/admin/auth/login', { username, password: ADMIN_PASSWORDS[username] });
    if (l.status !== 200) throw new FatalStep(`${username} 로그인 실패: ${l.status} ${JSON.stringify(l.body)} — ${PREP_STOP}`);
    c.setCsrf(l.body.csrf);
    const ch = await c.json('POST', '/api/admin/auth/change-password', { current: ADMIN_PASSWORDS[username], next: `E2e9-${randomBytes(12).toString('hex')}` });
    if (ch.status !== 200) throw new FatalStep(`${username} 비밀번호 변경 실패: ${JSON.stringify(ch.body)} — ${PREP_STOP}`);
    return c;
  });
}

async function main() {
  // 자식이 '켜졌어요' 를 출력한 뒤에만 접속해 본다. 그 전에 자식이 죽으면(예: 포트가 이미 쓰이는 중) 바로 실패로 끝낸다.
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) {
    if (serverDied()) throw new FatalStep(`서버가 시작되지 못했어요. ${deathNote()}\n${serverLog.slice(-600)}`);
    if (serverSaidStarted()) {
      try { ready = (await fetch(base)).ok; } catch { /* 아직 */ }
      if (serverDied()) throw new FatalStep(deathNote());
    }
    if (!ready) await sleep(250);
  }
  if (!ready) throw new FatalStep(`서버가 20초 안에 준비되지 않았어요 (${base}).\n${serverLog.slice(-600)}`);
  console.log(`\n🌊 썸바다 E2E — ${base}\n`);

  // ---------------------------------------------------------------- 준비
  let owner;
  await step('최고관리자 로그인·비밀번호 변경·데모 수락률 1', async () => {
    owner = await adminLogin('owner');
    await adminPrep('데모 수락률 저장', async () => {
      // 설정 화면이 하는 대로: 읽어 온 값(base)을 함께 보낸다 (base 없는 저장은 400, 그 사이 바뀌었으면 409)
      const current = (await owner.json('GET', '/api/admin/settings')).body?.settings;
      const r = await owner.json('PUT', '/api/admin/settings', { demo_accept_rate: 1, base: { demo_accept_rate: current?.demo_accept_rate } });
      if (r.status !== 200 || r.body?.settings?.demo_accept_rate !== 1) throw new FatalStep(`데모 수락률 저장 실패: ${r.status} ${JSON.stringify(r.body)} — ${PREP_STOP}`);
    });
  });

  // ---------------------------------------------------------------- 회원 흐름
  console.log('\n[회원 흐름]');
  const u = client();
  // 회원 번호·비밀번호도 실행마다 새로 만든다 (010 + 무작위 4자리 + 4444). 값은 출력하지 않는다.
  const phone = `010${String(randomBytes(2).readUInt16BE(0) % 10000).padStart(4, '0')}4444`;
  const memberPassword = `E2eM-${randomBytes(12).toString('hex')}`;
  let token;
  let pick;
  let matchId;
  let apptId;
  let modelBefore;
  await step('홈페이지 첫 화면에 게시본 제목·색이 들어감', async () => {
    const html = await (await fetch(base)).text();
    expect(html.includes('<title>썸바다') && html.includes('html:root{--accent:'), '제목 또는 테마 주입 없음');
    expect(html.includes('class="hero"'), '첫 화면 미리 그리기 없음');
  });
  await step('홈페이지에 비교표(id="why"·<table)와 메뉴 #why 가 있음', async () => {
    const html = await (await fetch(base)).text();
    expect(html.includes('id="why"'), '비교표 구역(id="why") 없음');
    // id="why" 구역의 시작부터 그 구역이 닫히는 </section> 까지 안에 비교표가 있어야 한다 (구역 안에 다른 section 은 없다. 페이지 다른 곳의 표는 세지 않는다)
    const start = html.indexOf('id="why"');
    const next = html.indexOf('</section>', start);
    expect(next !== -1, 'id="why" 구역을 닫는 </section> 없음');
    const whySection = html.slice(start, next);
    expect(/<table class="compare"/.test(whySection), 'id="why" 구역 안에 비교표(<table class="compare") 없음');
    expect(/<a href="#why">왜 썸바다\?<\/a>/.test(html), '메뉴에 왜 썸바다? (#why) 없음');
    expect(html.indexOf('id="why"') > html.indexOf('class="hero"') && html.indexOf('id="why"') < html.indexOf('id="about"'), '비교표가 첫 화면 바로 다음에 있지 않음');
  });
  await step('휴대폰 인증번호 요청 (데모 코드)', async () => {
    const r = await u.json('POST', '/api/auth/request-code', { target: phone, purpose: 'phone' });
    expect(/^\d{6}$/.test(r.body.demoCode), JSON.stringify(r.body));
    token = (await u.json('POST', '/api/auth/verify-code', { target: phone, purpose: 'phone', code: r.body.demoCode })).body.token;
    expect(token, '인증 토큰 없음');
  });
  await step('가입 (실명·번호는 응답에 없음)', async () => {
    const r = await u.json('POST', '/api/auth/signup', { phoneToken: token, realName: '이바다', nickname: '이투이러너', gender: 'M', seeking: 'F', birthYear: 2000, district: '수영구', jobType: 'worker', password: memberPassword, busanConfirm: true });
    expect(r.status === 201, `${r.status} ${JSON.stringify(r.body)}`);
    expect(r.body.user.realName === undefined && r.body.user.phone === undefined, '개인정보 노출');
  });
  await step('AI 인터뷰 13단계 → 자기소개 초안 → 저장', async () => {
    await u.json('GET', '/api/app/interview');
    const answers = ['외향', '계획형', '감성', '활동파', ['러닝', '카페', '전시'], '광안리에서 러닝해요', '적당히 연락', '활동적인 데이트', '가끔', '비흡연', '±3살', ['거리'], '잘 웃는 사람'];
    let last;
    for (const a of answers) last = await u.json('POST', '/api/app/interview', { answer: a });
    expect(last.body.done && last.body.draft.intro.length > 20, '초안 없음');
    const s = await u.json('POST', '/api/app/interview/accept', { intro: last.body.draft.intro, idealType: last.body.draft.idealType });
    expect(s.status === 200, '초안 저장 실패');
    modelBefore = (await u.json('GET', '/api/app/me')).body.model.w;
    const me0 = (await u.json('GET', '/api/app/me')).body.user;
    const noBase = await u.json('PUT', '/api/app/me', { intro: '기준값 없이 보내는 소개' });
    expect(noBase.status === 400 && noBase.body.error === 'base_required', `base 없음 ${noBase.status} ${JSON.stringify(noBase.body)}`);
    const stale = await u.json('PUT', '/api/app/me', { intro: '옛 값 기준 소개', base: { intro: `${me0.intro}(옛)` } });
    expect(stale.status === 409 && stale.body.error === 'profile_changed', `옛 값 ${stale.status} ${JSON.stringify(stale.body)}`);
    const ok = await u.json('PUT', '/api/app/me', { intro: me0.intro, base: { intro: me0.intro } });
    expect(ok.status === 200, `기준값이 맞는 저장 ${ok.status}`);
    const actor = (await u.json('GET', '/api/auth/me')).body.actor; // 서버가 주는 계정 표시 (u<번호>.<데이터 표시>)
    expect(/^u\d+\.[0-9a-f]{12}$/.test(actor), `actor 모양 ${actor}`);
    const other = await u.json('GET', '/api/app/me', undefined, { 'x-sumbada-actor': actor.replace(/^u(\d+)/, (_, n) => `u${Number(n) + 1000}`) });
    expect(other.status === 409 && other.body.error === 'account_changed', `다른 계정 화면 ${other.status} ${JSON.stringify(other.body)}`);
    const same = await u.json('GET', '/api/app/me', undefined, { 'x-sumbada-actor': actor });
    expect(same.status === 200, `같은 계정 화면 ${same.status}`);
    const again = await u.json('POST', '/api/app/interview/accept', { intro: '다시 쓴 소개', idealType: '다시 쓴 이상형' });
    expect(again.status === 409 && again.body.error === 'interview_already_done', `인터뷰 다시 저장 ${again.status} ${JSON.stringify(again.body)}`);
    return `거리 가중치 ${modelBefore.distance}`;
  });
  await step('오늘의 추천 (하루 1명 + 추천 이유)', async () => {
    const r = await u.json('GET', '/api/app/today');
    pick = r.body.pick;
    expect(pick && pick.reason.sentence, JSON.stringify(r.body));
    return `${pick.candidate.nickname} · 일치도 ${Math.round(pick.score * 100)}%`;
  });
  await step('하루 넘기기 → 다른 상대 추천', async () => {
    const passed = await u.json('POST', '/api/app/today/decide', { decision: 'pass', reason: 'distance', candidateId: pick.candidate.id });
    expect(passed.status === 200, `패스 실패 ${passed.status} ${JSON.stringify(passed.body)}`);
    const adv = await u.json('POST', '/api/app/demo/advance-day');
    expect(adv.body.dayOffset === 1, '날짜 넘기기 실패');
    const r = await u.json('GET', '/api/app/today');
    expect(r.body.pick && r.body.pick.candidate.id !== pick.candidate.id, '같은 상대');
    pick = r.body.pick;
  });
  await step('수락 → 데모 상대 수락 → 매칭', async () => {
    await u.json('POST', '/api/app/today/decide', { decision: 'accept', candidateId: pick.candidate.id });
    const p = await u.json('GET', '/api/app/pulse?since=0');
    expect(p.body.matches.length === 1, '매칭 없음');
    matchId = p.body.matches[0].id;
  });
  await step('대화: 연락처는 가려지고 데모 상대가 답장', async () => {
    const r = await u.json('POST', `/api/app/matches/${matchId}/messages`, { body: '제 번호 010-2222-4444 이에요' });
    expect(r.body.filtered.flagged && !r.body.message.body.includes('2222'), '필터 실패');
    const d = await u.json('GET', `/api/app/matches/${matchId}`);
    expect(d.body.messages.length >= 2, '답장 없음');
  });
  await step('가능 시간 저장 → 바다에게 약속 조율 → 제안', async () => {
    const all = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, ['lunch', 'afternoon', 'evening']]));
    const mine = (await u.json('GET', '/api/app/me')).body.user.availability; // 화면이 읽어 온 시간표 (기준값)
    const saved = await u.json('PUT', '/api/app/me/availability', { pattern: all, base: mine });
    expect(saved.status === 200, `시간표 저장 ${saved.status} ${saved.body?.error || ''}`);
    const r = await u.json('POST', `/api/app/matches/${matchId}/coordinate`);
    expect(r.body.proposal && r.body.appointment, r.body.message);
    apptId = r.body.appointment.id;
    return r.body.message.slice(0, 50);
  });
  await step('데모 상대 확정 → 만났어요 → 완료', async () => {
    await u.json('GET', '/api/app/pulse?since=0');
    const d = await u.json('GET', `/api/app/matches/${matchId}`);
    expect(d.body.appointment.status === 'confirmed', `상태 ${d.body.appointment.status}`);
    const m = await u.json('POST', `/api/app/appointments/${apptId}/met`);
    expect(m.body.appointment.status === 'done', '완료 실패');
  });
  await step('피드백 → 바다가 배움 (가중치 변화)', async () => {
    // 인터뷰 직후가 아니라 피드백 직전의 가중치와 비교한다 (그 사이 수락·패스로 이미 달라졌을 수 있다).
    const beforeFeedback = (await u.json('GET', '/api/app/me')).body.model.w;
    const f = await u.json('POST', `/api/app/appointments/${apptId}/feedback`, { rating: 5, again: true, tags: ['매너가 좋아요'], comment: '즐거웠어요' });
    expect(f.status === 200, JSON.stringify(f.body));
    const me = (await u.json('GET', '/api/app/me')).body;
    expect(me.events.some((e) => e.signal === 'feedback'), '학습 기록 없음');
    expect(JSON.stringify(me.model.w) !== JSON.stringify(beforeFeedback), '가중치 변화 없음');
    return `거리 ${beforeFeedback.distance.toFixed(2)} → ${me.model.w.distance.toFixed(2)}, 학습 ${me.events.length}회`;
  });

  // ---------------------------------------------------------------- 관리자 흐름
  console.log('\n[관리자 흐름]');
  let editor;
  let publisher;
  await step('편집자 로그인 → 초안 수정·저장', async () => {
    editor = await adminLogin('editor');
    const c = await editor.json('GET', '/api/admin/content');
    const doc = c.body.draft.doc;
    doc.sections.find((s) => s.type === 'hero').data.title = 'E2E로 바꾼 제목';
    const r = await editor.json('PUT', '/api/admin/content/draft', { doc, baseUpdatedAt: c.body.draft.updatedAt }); // 화면처럼 읽은 초안의 updatedAt 을 함께 보낸다
    expect(r.status === 200 && r.body.diff.includes('sections[hero].data.title'), JSON.stringify(r.body).slice(0, 200));
  });
  await step('편집자는 게시할 수 없음 (403)', async () => {
    const r = await editor.json('POST', '/api/admin/content/approve', { requestHash: 'x'.repeat(64) });
    expect(r.status === 403, `상태 ${r.status}`);
  });
  await step('승인 요청 → 미리보기에는 보이고 공개 홈페이지에는 없음', async () => {
    const seen = (await editor.json('GET', '/api/admin/content')).body.draft; // 승인 화면처럼 읽은 초안의 updatedAt 을 함께 보낸다
    expect((await editor.json('POST', '/api/admin/content/request', { memo: 'E2E', baseUpdatedAt: seen.updatedAt })).status === 200, '요청 실패');
    const pub = await (await fetch(`${base}/api/site`)).json();
    const pre = (await editor.json('GET', '/api/site?preview=draft')).body;
    const t = (d) => d.sections.find((s) => s.type === 'hero')?.data.title;
    expect(t(pub.doc) !== 'E2E로 바꾼 제목' && t(pre.doc) === 'E2E로 바꾼 제목', '미리보기/공개 구분 실패');
  });
  await step('승인자 승인 → 공개 홈페이지에 반영', async () => {
    publisher = await adminLogin('publisher');
    const pending = (await publisher.json('GET', '/api/admin/content')).body.draft; // 승인 화면처럼 대기 중 요청의 확인값을 읽어 함께 보낸다
    const r = await publisher.json('POST', '/api/admin/content/approve', { requestHash: pending.requestHash });
    expect(r.body.version === 2, JSON.stringify(r.body));
    const html = await (await fetch(base)).text();
    expect(html.includes('E2E로 바꾼 제목'), '공개 화면에 반영 안 됨');
  });
  await step('지난 버전(v1) 바로 복원 게시 → 반영', async () => {
    const none = await publisher.json('POST', '/api/admin/content/versions/1/restore', { memo: 'E2E 복원' });
    expect(none.status === 400 && none.body.error === 'base_required', `기준 없는 복원이 거절되지 않음 ${JSON.stringify(none.body)}`);
    const stale = await publisher.json('POST', '/api/admin/content/versions/1/restore', { memo: 'E2E 복원', basePublishedVersion: 99 });
    expect(stale.status === 409 && stale.body.error === 'published_changed', `옛 게시 버전 기준의 복원이 거절되지 않음 ${JSON.stringify(stale.body)}`);
    const r = await publisher.json('POST', '/api/admin/content/versions/1/restore', { memo: 'E2E 복원', basePublishedVersion: 2 });
    expect(r.body.version === 3, JSON.stringify(r.body));
    const html = await (await fetch(base)).text();
    expect(!html.includes('E2E로 바꾼 제목'), '복원 안 됨');
  });
  await step('승인 요청 취소는 화면이 본 요청의 확인값이 있어야 함', async () => {
    const seen = (await editor.json('GET', '/api/admin/content')).body.draft;
    const q = await editor.json('POST', '/api/admin/content/request', { memo: 'E2E 취소', baseUpdatedAt: seen.updatedAt });
    expect(q.status === 200 && q.body.requestHash, `요청 실패 ${JSON.stringify(q.body)}`);
    const none = await editor.json('POST', '/api/admin/content/cancel');
    expect(none.status === 400, `확인값 없는 취소가 ${none.status}`);
    const ok = await editor.json('POST', '/api/admin/content/cancel', { requestHash: q.body.requestHash });
    expect(ok.status === 200, `확인값을 보낸 취소가 ${ok.status}`);
  });
  await step('편집자가 비교표를 고쳐 저장 → 초안 미리보기에 나오고 공개 홈페이지에는 없음', async () => {
    const c = await editor.json('GET', '/api/admin/content');
    const doc = c.body.draft.doc;
    const data = doc.sections.find((x) => x.type === 'compare')?.data;
    expect(data, '초안에 비교표 섹션이 없음');
    data.title = 'E2E로 바꾼 비교표 제목';
    data.rows[0].ours = 'E2E 우리 칸 내용';
    const r = await editor.json('PUT', '/api/admin/content/draft', { doc, baseUpdatedAt: c.body.draft.updatedAt });
    expect(r.status === 200 && r.body.diff.includes('sections[why].data.title'), JSON.stringify(r.body).slice(0, 200));
    const pre = (await editor.json('GET', '/api/site?preview=draft')).body;
    const mine = pre.doc.sections.find((x) => x.type === 'compare')?.data;
    expect(mine?.title === 'E2E로 바꾼 비교표 제목' && mine.rows[0].ours === 'E2E 우리 칸 내용', '초안 미리보기에 고친 비교표가 없음');
    const html = await (await fetch(base)).text();
    expect(!html.includes('E2E로 바꾼 비교표 제목') && !html.includes('E2E 우리 칸 내용'), '저장만 한 초안이 공개 홈페이지에 나옴');
  });
  await step('백업 JSON 내려받기 (관리자 계정 미포함)', async () => {
    const r = await owner.json('GET', '/api/admin/backup?members=1');
    expect(r.body.format === 'sumbada-backup' && r.body.tables.users.length >= 41 && !r.body.tables.admins, '백업 형식 오류');
    return `표 ${Object.keys(r.body.tables).length}개`;
  });
  await step('감사 로그에 모든 작업이 남음', async () => {
    const r = await owner.json('GET', '/api/admin/audit');
    const actions = new Set(r.body.items.map((x) => x.action));
    for (const a of ['content.save', 'content.request', 'content.approve', 'content.restore', 'backup.download']) expect(actions.has(a), `${a} 없음`);
  });

  // 연결 요금을 켠 흐름 (관리자 흐름 끝에 잇는다. 위 단계들은 요금이 꺼진 채로 돈다). 이 단계들이 마지막이고 임시 폴더는 끝나면 지우므로 설정을 되돌리지 않는다.
  console.log('\n[연결 요금 흐름]');
  const v = client();
  let phone2 = phone;
  while (phone2 === phone) phone2 = `010${String(randomBytes(2).readUInt16BE(0) % 10000).padStart(4, '0')}4444`;
  let feeMatchId;
  let seen;
  await step('관리자가 연결 요금을 켬 → 홈페이지 응답에 요금 값', async () => {
    const current = (await owner.json('GET', '/api/admin/settings')).body.settings;
    const r = await owner.json('PUT', '/api/admin/settings', { connection_fee_enabled: true, base: { connection_fee_enabled: current.connection_fee_enabled } });
    expect(r.status === 200 && r.body.settings.connection_fee_enabled === true, `요금 켜기 ${r.status} ${JSON.stringify(r.body)}`);
    const site = await (await fetch(`${base}/api/site`)).json();
    expect(site.pricing?.amount === 4900, `홈페이지 요금 값 ${JSON.stringify(site.pricing)}`);
    return `1건 ${site.pricing.amount}원 · 무료 ${site.pricing.freeCount}회 · 기다림 ${site.pricing.waitDays}일 (기본값)`;
  });
  await step('새 회원 가입·인터뷰 → 가상 상대와 매칭 → 연결 전 대화 읽기 403', async () => {
    const code = (await v.json('POST', '/api/auth/request-code', { target: phone2, purpose: 'phone' })).body.demoCode;
    const tok = (await v.json('POST', '/api/auth/verify-code', { target: phone2, purpose: 'phone', code })).body.token;
    const s = await v.json('POST', '/api/auth/signup', { phoneToken: tok, realName: '테스터', nickname: '요금러너', gender: 'M', seeking: 'F', birthYear: 2000, district: '수영구', jobType: 'worker', password: `E2eM-${randomBytes(12).toString('hex')}`, busanConfirm: true });
    expect(s.status === 201, `가입 ${s.status} ${JSON.stringify(s.body)}`);
    await v.json('GET', '/api/app/interview');
    const answers = ['외향', '계획형', '감성', '활동파', ['러닝', '카페', '전시'], '광안리에서 러닝해요', '적당히 연락', '활동적인 데이트', '가끔', '비흡연', '±3살', ['거리'], '잘 웃는 사람'];
    let last;
    for (const a of answers) last = await v.json('POST', '/api/app/interview', { answer: a });
    expect((await v.json('POST', '/api/app/interview/accept', { intro: last.body.draft.intro, idealType: last.body.draft.idealType })).status === 200, '초안 저장 실패');
    // 앞의 회원과 같은 성별·찾는 성별이라 앞의 회원은 후보가 아니다: 오늘의 추천은 가상 프로필이다.
    const today = (await v.json('GET', '/api/app/today')).body.pick;
    expect(today?.candidate?.isDemo === true, `오늘의 추천이 가상 프로필이 아님 ${JSON.stringify(today?.candidate?.id)}`);
    await v.json('POST', '/api/app/today/decide', { decision: 'accept', candidateId: today.candidate.id });
    const p = await v.json('GET', '/api/app/pulse?since=0');
    expect(p.body.matches.length === 1, '매칭 없음');
    feeMatchId = p.body.matches[0].id;
    const read = await v.json('GET', `/api/app/matches/${feeMatchId}/messages`);
    expect(read.status === 403 && read.body.error === 'connection_required', `연결 전 대화 읽기 ${read.status} ${JSON.stringify(read.body)}`);
    seen = (await v.json('GET', `/api/app/matches/${feeMatchId}`)).body.connection; // 화면이 읽어 온 연결 상태 (누르기의 base)
    expect(seen?.status === 'waiting' && seen.pressed === false && seen.quote?.kind === 'free', `연결 상태 ${JSON.stringify(seen)}`);
  });
  await step('연결하기 → 가상 상대와 연결됨 (무료) → 대화 보내기 → 관리자 통계', async () => {
    const r = await v.json('POST', `/api/app/matches/${feeMatchId}/connect`, { base: { status: seen.status, pressed: seen.pressed, quote: seen.quote } });
    expect(r.status === 200 && r.body.connection?.status === 'connected' && r.body.connection.payment?.kind === 'free', `연결하기 ${r.status} ${JSON.stringify(r.body)}`);
    const m = await v.json('POST', `/api/app/matches/${feeMatchId}/messages`, { body: '연결됐어요, 반가워요' });
    expect(m.status === 200, `연결 뒤 대화 보내기 ${m.status} ${JSON.stringify(m.body)}`);
    const st = (await owner.json('GET', '/api/admin/stats')).body.connections;
    expect(st?.connected?.demo >= 1, `통계 ${JSON.stringify(st)}`);
    return `통계 연결됨 가상 상대 ${st.connected.demo}건 · 무료 체험 ${st.free.trial}건`;
  });

  console.log(`\n결과: ✔ ${passed}  ✘ ${failed}\n`);
}

main()
  .catch((err) => { if (!failed || !(err instanceof FatalStep)) failed++; console.error('E2E 중단:', err instanceof FatalStep ? err.message : err); })
  .finally(() => {
    server.kill();
    if (failed) console.log('--- 서버 로그 (마지막 1500자) ---\n' + serverLog.slice(-1500));
    setTimeout(() => {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* 임시 폴더 */ }
      process.exit(failed ? 1 : 0);
    }, 300);
  });
