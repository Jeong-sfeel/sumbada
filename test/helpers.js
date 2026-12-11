// 테스트 공용 도우미 (테스트 전용 코드 — 서버 코드에서 import 하지 않음)
import { randomBytes } from 'node:crypto';
import { openDb } from '../server/db.js';

export const FIXED_NOW = Date.parse('2026-11-20T03:00:00Z'); // KST 2026-11-20 12:00

// 관리자 비밀번호는 프로세스마다 새로 만든다 (저장소에 고정 값을 두지 않는다).
const ADMIN_USERNAMES = ['owner', 'publisher', 'editor', 'moderator'];
export const TEST_ADMIN_PASSWORDS = Object.fromEntries(ADMIN_USERNAMES.map((u) => [u, `Tp-${randomBytes(12).toString('hex')}`]));
export const SEED_ENV = { adminPasswords: TEST_ADMIN_PASSWORDS };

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
/** 테스트용 실제 회원(데모 아님)을 만들고 id 를 돌려줍니다. */
export function makeUser(db, overrides = {}) {
  userSeq += 1;
  const u = {
    nickname: `테스터${userSeq}`, gender: 'M', seeking: 'F', birth_year: 1999, district: '수영구', job_type: 'student',
    interview_done: 1, keywords: ['러닝', '카페', '영화'], traits: { ei: 'E', jp: 'J', ft: 'F', hs: 'S' },
    vals: { contact: 'sometimes', date: 'mixed' }, lifestyle: { drink: 'sometimes', smoke: 'no' }, pref: { ageMin: 21, ageMax: 29 },
    availability: { sat: ['afternoon', 'evening'], sun: ['lunch'] }, demo_day_offset: 0, ...overrides,
  };
  const r = db.prepare(`insert into users(nickname, gender, seeking, birth_year, district, job_type, interview_done, keywords, traits, vals,
    lifestyle, pref, availability, demo_day_offset, is_demo, created_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)`)
    .run(u.nickname, u.gender, u.seeking, u.birth_year, u.district, u.job_type, u.interview_done, JSON.stringify(u.keywords),
      JSON.stringify(u.traits), JSON.stringify(u.vals), JSON.stringify(u.lifestyle), JSON.stringify(u.pref), JSON.stringify(u.availability),
      u.demo_day_offset, FIXED_NOW);
  return Number(r.lastInsertRowid);
}

/** 테스트용 서버를 임시 폴더·메모리 DB로 띄웁니다. */
export async function startApp(opts = {}) {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createApp } = await import('../server/index.js');
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-test-'));
  const made = await createApp({
    dbPath: ':memory:', uploadsDir: join(dir, 'uploads'), backupsDir: join(dir, 'backups'), delayMs: 0, apiKey: '', autoBackup: false, adminPasswords: TEST_ADMIN_PASSWORDS, ...opts,
  });
  const server = await new Promise((resolve) => { const s = made.app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = () => {
    const jar = new Map();
    let csrf = null;
    const c = {
      base,
      setCsrf(v) { csrf = v; },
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
  return { base, db: made.db, client, close: async () => { await new Promise((r) => server.close(r)); made.close(); } };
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
    const r = await c.json('POST', '/api/admin/auth/change-password', { current: TEST_ADMIN_PASSWORDS[username], next: `${username}-Changed!2026` });
    if (r.status !== 200) throw new Error(`change password failed: ${JSON.stringify(r.body)}`);
  }
  return c;
}
