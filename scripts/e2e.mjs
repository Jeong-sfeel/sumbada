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
const port = 4100 + Math.floor(Math.random() * 800);
const base = `http://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;

// 관리자 비밀번호는 실행마다 새로 만든다 (저장소에는 고정 값이 없다). 값은 출력하지 않는다.
const ADMIN_PASSWORDS = Object.fromEntries(Object.keys(ADMIN_PASSWORD_ENV).map((u) => [u, `E2e-${randomBytes(12).toString('hex')}`]));
const server = spawn(process.execPath, [join(ROOT, 'server', 'index.js')], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(port), DATA_DIR: join(dir, 'data'), UPLOADS_DIR: join(dir, 'uploads'), BACKUPS_DIR: join(dir, 'backups'),
    DEMO_RESPONSE_DELAY_MS: '0', ANTHROPIC_API_KEY: '',
    ...Object.fromEntries(Object.entries(ADMIN_PASSWORD_ENV).map(([u, name]) => [name, ADMIN_PASSWORDS[u]])),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });

function client() {
  const jar = new Map();
  let csrf = null;
  const c = {
    setCsrf(v) { csrf = v; },
    async raw(method, path, body) {
      const headers = {};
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
    async json(method, path, body) {
      const res = await c.raw(method, path, body);
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      return { status: res.status, body: data };
    },
  };
  return c;
}

async function step(name, fn) {
  try {
    const note = await fn();
    passed++;
    console.log(`  ✔ ${name}${note ? `  — ${note}` : ''}`);
  } catch (err) {
    failed++;
    console.log(`  ✘ ${name}\n      ${err.message}`);
  }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

async function adminLogin(username) {
  const c = client();
  const l = await c.json('POST', '/api/admin/auth/login', { username, password: ADMIN_PASSWORDS[username] });
  expect(l.status === 200, `${username} 로그인 실패: ${l.status} ${JSON.stringify(l.body)}`);
  c.setCsrf(l.body.csrf);
  const ch = await c.json('POST', '/api/admin/auth/change-password', { current: ADMIN_PASSWORDS[username], next: `${username}-E2E!2026x` });
  expect(ch.status === 200, `${username} 비밀번호 변경 실패: ${JSON.stringify(ch.body)}`);
  return c;
}

async function main() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(base)).ok) break; } catch { /* 아직 */ }
    await sleep(250);
  }
  console.log(`\n🌊 썸바다 E2E — ${base}\n`);

  // ---------------------------------------------------------------- 준비
  let owner;
  await step('최고관리자 로그인·비밀번호 변경·데모 수락률 1', async () => {
    owner = await adminLogin('owner');
    const r = await owner.json('PUT', '/api/admin/settings', { demo_accept_rate: 1 });
    expect(r.body.settings.demo_accept_rate === 1, '설정 저장 실패');
  });

  // ---------------------------------------------------------------- 회원 흐름
  console.log('\n[회원 흐름]');
  const u = client();
  const phone = '01077779999';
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
  await step('휴대폰 인증번호 요청 (데모 코드)', async () => {
    const r = await u.json('POST', '/api/auth/request-code', { target: phone, purpose: 'phone' });
    expect(/^\d{6}$/.test(r.body.demoCode), JSON.stringify(r.body));
    token = (await u.json('POST', '/api/auth/verify-code', { target: phone, purpose: 'phone', code: r.body.demoCode })).body.token;
    expect(token, '인증 토큰 없음');
  });
  await step('가입 (실명·번호는 응답에 없음)', async () => {
    const r = await u.json('POST', '/api/auth/signup', { phoneToken: token, realName: '이바다', nickname: '이투이러너', gender: 'M', seeking: 'F', birthYear: 2000, district: '수영구', jobType: 'worker', password: 'e2e-pass-1234', busanConfirm: true });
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
    return `거리 가중치 ${modelBefore.distance}`;
  });
  await step('오늘의 추천 (하루 1명 + 추천 이유)', async () => {
    const r = await u.json('GET', '/api/app/today');
    pick = r.body.pick;
    expect(pick && pick.reason.sentence, JSON.stringify(r.body));
    return `${pick.candidate.nickname} · 일치도 ${Math.round(pick.score * 100)}%`;
  });
  await step('하루 넘기기 → 다른 상대 추천', async () => {
    await u.json('POST', '/api/app/today/decide', { decision: 'pass', reason: 'distance' });
    const adv = await u.json('POST', '/api/app/demo/advance-day');
    expect(adv.body.dayOffset === 1, '날짜 넘기기 실패');
    const r = await u.json('GET', '/api/app/today');
    expect(r.body.pick && r.body.pick.candidate.id !== pick.candidate.id, '같은 상대');
    pick = r.body.pick;
  });
  await step('수락 → 데모 상대 수락 → 매칭', async () => {
    await u.json('POST', '/api/app/today/decide', { decision: 'accept' });
    const p = await u.json('GET', '/api/app/pulse?since=0');
    expect(p.body.matches.length === 1, '매칭 없음');
    matchId = p.body.matches[0].id;
  });
  await step('대화: 연락처는 가려지고 데모 상대가 답장', async () => {
    const r = await u.json('POST', `/api/app/matches/${matchId}/messages`, { body: '제 번호 010-2222-3333 이에요' });
    expect(r.body.filtered.flagged && !r.body.message.body.includes('2222'), '필터 실패');
    const d = await u.json('GET', `/api/app/matches/${matchId}`);
    expect(d.body.messages.length >= 2, '답장 없음');
  });
  await step('가능 시간 저장 → 바다에게 약속 조율 → 제안', async () => {
    const all = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, ['lunch', 'afternoon', 'evening']]));
    await u.json('PUT', '/api/app/me/availability', { pattern: all });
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
    const f = await u.json('POST', `/api/app/appointments/${apptId}/feedback`, { rating: 5, again: true, tags: ['매너가 좋아요'], comment: '즐거웠어요' });
    expect(f.status === 200, JSON.stringify(f.body));
    const me = (await u.json('GET', '/api/app/me')).body;
    expect(me.events.some((e) => e.signal === 'feedback'), '학습 기록 없음');
    expect(JSON.stringify(me.model.w) !== JSON.stringify(modelBefore), '가중치 변화 없음');
    return `거리 ${modelBefore.distance.toFixed(2)} → ${me.model.w.distance.toFixed(2)}, 학습 ${me.events.length}회`;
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
    const r = await editor.json('PUT', '/api/admin/content/draft', { doc });
    expect(r.status === 200 && r.body.diff.includes('sections[hero].data.title'), JSON.stringify(r.body).slice(0, 200));
  });
  await step('편집자는 게시할 수 없음 (403)', async () => {
    const r = await editor.json('POST', '/api/admin/content/approve', {});
    expect(r.status === 403, `상태 ${r.status}`);
  });
  await step('승인 요청 → 미리보기에는 보이고 공개 홈페이지에는 없음', async () => {
    expect((await editor.json('POST', '/api/admin/content/request', { memo: 'E2E' })).status === 200, '요청 실패');
    const pub = await (await fetch(`${base}/api/site`)).json();
    const pre = (await editor.json('GET', '/api/site?preview=draft')).body;
    const t = (d) => d.sections.find((s) => s.type === 'hero')?.data.title;
    expect(t(pub.doc) !== 'E2E로 바꾼 제목' && t(pre.doc) === 'E2E로 바꾼 제목', '미리보기/공개 구분 실패');
  });
  await step('승인자 승인 → 공개 홈페이지에 반영', async () => {
    publisher = await adminLogin('publisher');
    const r = await publisher.json('POST', '/api/admin/content/approve', {});
    expect(r.body.version === 2, JSON.stringify(r.body));
    const html = await (await fetch(base)).text();
    expect(html.includes('E2E로 바꾼 제목'), '공개 화면에 반영 안 됨');
  });
  await step('지난 버전(v1) 바로 복원 게시 → 반영', async () => {
    const r = await publisher.json('POST', '/api/admin/content/versions/1/restore', { memo: 'E2E 복원' });
    expect(r.body.version === 3, JSON.stringify(r.body));
    const html = await (await fetch(base)).text();
    expect(!html.includes('E2E로 바꾼 제목'), '복원 안 됨');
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

  console.log(`\n결과: ✔ ${passed}  ✘ ${failed}\n`);
}

main()
  .catch((err) => { failed++; console.error('E2E 중단:', err); })
  .finally(() => {
    server.kill();
    if (failed) console.log('--- 서버 로그 (마지막 1500자) ---\n' + serverLog.slice(-1500));
    setTimeout(() => {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* 임시 폴더 */ }
      process.exit(failed ? 1 : 0);
    }, 300);
  });
