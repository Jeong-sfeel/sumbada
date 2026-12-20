// 테스트 공용 도우미 (테스트 전용 코드 — 서버 코드에서 import 하지 않음)
import { randomBytes } from 'node:crypto';
import { openDb } from '../server/db.js';
import { setSetting } from '../server/services/settings.js';

export const FIXED_NOW = Date.parse('2026-11-20T03:00:00Z'); // KST 2026-11-20 12:00

// 관리자 비밀번호는 프로세스마다 새로 만든다 (저장소에 고정 값을 두지 않는다).
const ADMIN_USERNAMES = ['owner', 'publisher', 'editor', 'moderator'];
export const TEST_ADMIN_PASSWORDS = Object.fromEntries(ADMIN_USERNAMES.map((u) => [u, `Tp-${randomBytes(12).toString('hex')}`]));
export const SEED_ENV = { adminPasswords: TEST_ADMIN_PASSWORDS };
// 첫 비밀번호를 바꾼 뒤의 값도 프로세스마다 새로 만든다. 접두사에 영문·숫자가 모두 있어 정책(영문+숫자, 10자 이상)을 항상 지킨다.
export const CHANGED_ADMIN_PASSWORDS = Object.fromEntries(ADMIN_USERNAMES.map((u) => [u, `Cp9-${randomBytes(12).toString('hex')}`]));

export function makeDb() {
  return openDb(':memory:');
}

export async function seeded() {
  const { seedIfEmpty } = await import('../server/seed/index.js');
  const db = makeDb();
  await seedIfEmpty(db, SEED_ENV);
  return db;
}

let userSeq = 0;
/** 테스트용 회원을 만들고 id 를 돌려줍니다. 기본은 실제 회원(데모 아님)이고, overrides 에 is_demo: 1 을 주면 가상 프로필입니다. */
export function makeUser(db, overrides = {}) {
  userSeq += 1;
  const u = {
    nickname: `테스터${userSeq}`, gender: 'M', seeking: 'F', birth_year: 1999, district: '수영구', job_type: 'student',
    interview_done: 1, keywords: ['러닝', '카페', '영화'], traits: { ei: 'E', jp: 'J', ft: 'F', hs: 'S' },
    vals: { contact: 'sometimes', date: 'mixed' }, lifestyle: { drink: 'sometimes', smoke: 'no' }, pref: { ageMin: 21, ageMax: 29 },
    availability: { sat: ['afternoon', 'evening'], sun: ['lunch'] }, demo_day_offset: 0, is_demo: 0, ...overrides,
  };
  const r = db.prepare(`insert into users(nickname, gender, seeking, birth_year, district, job_type, interview_done, keywords, traits, vals,
    lifestyle, pref, availability, demo_day_offset, is_demo, created_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(u.nickname, u.gender, u.seeking, u.birth_year, u.district, u.job_type, u.interview_done, JSON.stringify(u.keywords),
      JSON.stringify(u.traits), JSON.stringify(u.vals), JSON.stringify(u.lifestyle), JSON.stringify(u.pref), JSON.stringify(u.availability),
      u.demo_day_offset, u.is_demo ? 1 : 0, FIXED_NOW);
  return Number(r.lastInsertRowid);
}

/** 테스트용: 연결 요금을 켜고 (connection_fee_enabled: true) overrides 의 설정도 함께 쓴다 (예: { connection_free_count: 0 }). */
export function enableFee(db, overrides = {}) {
  setSetting(db, 'connection_fee_enabled', true);
  for (const [k, v] of Object.entries(overrides)) setSetting(db, k, v);
}

/** 테스트용 서버를 임시 폴더·메모리 DB로 띄웁니다. */
export async function startApp(opts = {}) {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createApp } = await import('../server/index.js');
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-test-'));
  const made = await createApp({
    dbPath: ':memory:', uploadsDir: join(dir, 'uploads'), backupsDir: join(dir, 'backups'), delayMs: 0, apiKey: '', autoBackup: false, demoPhoneOnly: false, adminPasswords: TEST_ADMIN_PASSWORDS, ...opts,
  });
  const server = await new Promise((resolve) => { const s = made.app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = () => {
    const jar = new Map();
    let csrf = null;
    const c = {
      base,
      setCsrf(v) { csrf = v; },
      /** 쿠키·보안 토큰 머리글 (fetch 로 직접 보내는 시험용: 천천히 올리는 요청 등). */
      authHeaders() { return { ...(jar.size ? { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}) }; },
      async raw(method, path, { body, headers = {}, form } = {}) {
        const h = { ...headers };
        if (jar.size) h.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
        if (csrf) h['x-csrf-token'] = csrf;
        let payload;
        if (form) payload = form;
        else if (body !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(body); }
        const res = await fetch(base + path, { method, headers: h, body: payload, redirect: 'manual' });
        for (const sc of res.headers.getSetCookie?.() || []) {
          const [pair] = sc.split(';');
          const i = pair.indexOf('=');
          const k = pair.slice(0, i).trim();
          const v = pair.slice(i + 1).trim();
          if (!v || /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(sc)) jar.delete(k); else jar.set(k, v);
        }
        return res;
      },
      async json(method, path, body) {
        const res = await c.raw(method, path, { body });
        const text = await res.text();
        let parsed = null;
        try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
        return { status: res.status, body: parsed, headers: res.headers };
      },
    };
    return c;
  };
  return { base, app: made.app, db: made.db, client, close: async () => { await new Promise((r) => server.close(r)); made.close(); } };
}

export const INTERVIEW_ANSWERS = ['외향', '계획형', '감성', '활동파', ['러닝', '카페', '전시'], '광안리에서 러닝해요', '적당히 연락', '활동적인 데이트', '가끔', '비흡연', '±3살', ['거리'], '웃음이 많은 사람'];

/** HTTP로 가입하고 인터뷰까지 마칩니다. */
export async function signupViaHttp(c, { phone = '01055554444', nickname = '해운대러너', gender = 'M', seeking = 'F', district = '해운대구', finishInterview = true } = {}) {
  const code = (await c.json('POST', '/api/auth/request-code', { target: phone, purpose: 'phone' })).body.demoCode;
  const tok = (await c.json('POST', '/api/auth/verify-code', { target: phone, purpose: 'phone', code })).body.token;
  const s = await c.json('POST', '/api/auth/signup', { phoneToken: tok, realName: '테스터', nickname, gender, seeking, birthYear: 2000, district, jobType: 'student', password: 'pass1234!', busanConfirm: true });
  if (finishInterview) {
    await c.json('GET', '/api/app/interview');
    let last;
    for (const a of INTERVIEW_ANSWERS) last = await c.json('POST', '/api/app/interview', { answer: a });
    await c.json('POST', '/api/app/interview/accept', { intro: last.body.draft.intro, idealType: last.body.draft.idealType });
  }
  return s;
}

/** 관리자 로그인 → 첫 비밀번호 변경 → csrf 보관 */
export async function adminLogin(c, username) {
  const login = await c.json('POST', '/api/admin/auth/login', { username, password: TEST_ADMIN_PASSWORDS[username] });
  if (login.status !== 200) throw new Error(`admin login failed: ${login.status} ${JSON.stringify(login.body)}`);
  c.setCsrf(login.body.csrf);
  if (login.body.mustChangePassword) {
    const r = await c.json('POST', '/api/admin/auth/change-password', { current: TEST_ADMIN_PASSWORDS[username], next: CHANGED_ADMIN_PASSWORDS[username] });
    if (r.status !== 200) throw new Error(`change password failed: ${JSON.stringify(r.body)}`);
  }
  return c;
}

/**
 * 테스트 전용: db.prepare 가 sql 이 re 와 맞는 첫 문장을 만들 때 한 번만 가로채고, 그 문장을 쓰는 동기 구간이 끝난 직후(비밀번호 검사 같은 await 중)에 fn 을 실행한다.
 * 요청 처리 도중에 다른 요청이 DB 를 바꾸는 경우를 흉내 낸다. 실행된 뒤에는 원래대로 돌려 놓는다.
 */
export function onceAfterQuery(db, re, fn) {
  const original = db.prepare;
  db.prepare = function prepare(sql) {
    const st = original.call(this, sql);
    if (re.test(sql)) {
      delete db.prepare; // 원래 메서드로 복구 (한 번만 가로챔)
      queueMicrotask(fn);
    }
    return st;
  };
}

/**
 * 테스트 전용: sql 이 re 와 맞는 첫 문장을 만들려는 순간 오류를 한 번 던진다 (그 뒤에는 원래대로 돌려 놓는다).
 * 여러 문장을 이어서 실행하는 처리의 중간이 실패하는 경우를 흉내 낸다 — 앞 문장의 결과가 남는지(확정됐는지) 확인할 때 쓴다.
 */
export function failOnceOnQuery(db, re, message = 'injected failure') {
  const original = db.prepare;
  db.prepare = function prepare(sql) {
    if (re.test(sql)) {
      delete db.prepare;
      throw new Error(message);
    }
    return original.call(this, sql);
  };
}

/** 관리자 화면이 하는 대로: 지금 초안을 읽어 그 updatedAt 을 함께 보내 저장한다 (값 없이 덮어쓰는 저장은 400). */
export async function saveDraftHttp(c, doc) {
  const d = (await c.json('GET', '/api/admin/content')).body.draft;
  return c.json('PUT', '/api/admin/content/draft', { doc, baseUpdatedAt: d.updatedAt });
}

/** 관리자 화면이 하는 대로: 승인 대기 정보에서 요청의 확인값(requestHash)을 읽어 그 값과 함께 승인·반려한다. */
export async function decideContentHttp(c, action, extra = {}) {
  const d = (await c.json('GET', '/api/admin/content')).body.draft;
  return c.json('POST', `/api/admin/content/${action}`, { requestHash: d.requestHash, ...extra });
}

/** 게시판 글도 같다: 대기 중인 글의 requestHash 를 읽어 그 값과 함께 승인·반려한다. */
export async function decidePostHttp(c, id, action, extra = {}) {
  const p = (await c.json('GET', `/api/admin/posts/${id}`)).body.post;
  return c.json('POST', `/api/admin/posts/${id}/${action}`, { requestHash: p.requestHash, ...extra });
}

/** 승인 화면이 하는 대로: 지금 초안을 읽어 그 updatedAt 을 baseUpdatedAt 으로 함께 보내 승인을 요청한다 (값 없는 요청은 400). */
export async function requestContentHttp(c, memo = '') {
  const d = (await c.json('GET', '/api/admin/content')).body.draft;
  return c.json('POST', '/api/admin/content/request', { memo, baseUpdatedAt: d.updatedAt });
}

/** 게시글도 같다: 지금 글의 확인값(contentHash)을 baseHash 로 보내 승인을 요청한다. */
export async function requestPostHttp(c, id) {
  const p = (await c.json('GET', `/api/admin/posts/${id}`)).body.post;
  return c.json('POST', `/api/admin/posts/${id}/request`, { baseHash: p.contentHash });
}

/** 게시글 수정: 지금 글의 확인값을 baseHash 로 함께 보낸다. */
export async function updatePostHttp(c, id, body) {
  const p = (await c.json('GET', `/api/admin/posts/${id}`)).body.post;
  return c.json('PUT', `/api/admin/posts/${id}`, { ...body, baseHash: p.contentHash });
}

/** 설정 화면이 하는 대로: 지금 설정을 읽어, 보내는 키들의 값을 base 로 함께 보내 저장한다 (base 없는 저장은 400, 그 사이 바뀌었으면 409). */
export async function saveSettingsHttp(c, patch) {
  const current = (await c.json('GET', '/api/admin/settings')).body.settings;
  const base = Object.fromEntries(Object.keys(patch).map((k) => [k, current[k]]));
  return c.json('PUT', '/api/admin/settings', { ...patch, base });
}

/** 마이페이지가 하는 대로: 지금 내 정보를 읽어, 보내는 칸마다 읽은 값을 base 로 함께 보내 저장한다 (base 없는 칸은 400, 그 사이 바뀌었으면 409 profile_changed). */
export async function saveProfileHttp(c, patch) {
  const cur = (await c.json('GET', '/api/app/me')).body.user;
  const base = Object.fromEntries(Object.keys(patch).map((k) => [k, cur[k]]));
  return c.json('PUT', '/api/app/me', { ...patch, base });
}

/** 시간표도 같다: 지금 내 시간표를 읽어 base 로 함께 보내 저장한다 (base 없으면 400, 그 사이 바뀌었으면 409 availability_changed). */
export async function saveAvailabilityHttp(c, pattern) {
  const cur = (await c.json('GET', '/api/app/me')).body.user.availability;
  return c.json('PUT', '/api/app/me/availability', { pattern, base: cur });
}
