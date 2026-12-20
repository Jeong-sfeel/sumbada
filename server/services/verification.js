// 인증번호 (휴대폰·이메일). 실제 문자·메일은 보내지 않습니다 — 설정의 '인증 방식'을 따릅니다.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { HttpError } from '../lib/http.js';
import { getSetting } from './settings.js';

const CODE_TTL = 5 * 60 * 1000;
const TOKEN_TTL = 30 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const pendingPlain = new Map(); // '관리자 확인' 방식에서만 쓰는 메모리 보관(5분)

const sha = (s) => createHash('sha256').update(s).digest('hex');

// 학교·회사 인증 배지에 쓸 수 없는 무료 메일
const FREEMAIL = new Set(['gmail.com', 'naver.com', 'daum.net', 'hanmail.net', 'kakao.com', 'nate.com', 'yahoo.com', 'yahoo.co.kr', 'hotmail.com', 'outlook.com', 'live.com', 'icloud.com', 'me.com', 'msn.com', 'proton.me', 'protonmail.com', 'gmx.com', 'zoho.com']);

/** 실제로 적용되는 인증 방식: 데모 모드를 끄면 '데모'는 '관리자 확인'으로 바뀝니다 (코드가 화면에 나가지 않게). */
export function effectiveVerifyMode(db) {
  const mode = getSetting(db, 'verify_mode');
  return mode === 'demo' && !getSetting(db, 'demo_mode') ? 'admin' : mode;
}

/**
 * 쓰지 않은 인증 기록(받은 코드, 확인만 하고 아직 가입에 쓰지 않은 토큰)을 DB 에서 지웁니다.
 * 인증 방식이 바뀔 때 부르면, 이전 방식에서 받은 코드·토큰이 새 방식에서 통하지 않습니다.
 * 설정을 바꾸는 쪽의 트랜잭션 안에서 부르세요 (설정과 함께 확정되거나 함께 취소되도록).
 */
export function deletePendingVerifications(db) {
  db.prepare('delete from verifications where used_at is null').run();
}

/** 메모리에 둔 평문 코드('관리자 확인' 방식)를 비웁니다. 트랜잭션이 확정된 뒤에 부르세요 (취소됐는데 비우지 않도록). */
export function clearPendingPlainCodes() {
  pendingPlain.clear();
}

export function normalizeTarget(target, purpose) {
  if (purpose === 'phone') {
    const digits = String(target ?? '').replace(/\D/g, '');
    if (!/^01[016789]\d{7,8}$/.test(digits)) throw new HttpError(400, 'invalid_phone', '휴대폰 번호 형식이 올바르지 않아요.');
    return digits;
  }
  if (purpose === 'email') {
    const email = String(target ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) throw new HttpError(400, 'invalid_email', '이메일 형식이 올바르지 않아요.');
    return email;
  }
  throw new HttpError(400, 'invalid_purpose', '인증 종류가 올바르지 않아요.');
}

/** 로그용: @ 앞은 첫 2글자 + ***(2글자 이하면 첫 글자 + ***), 도메인은 그대로. */
export function maskEmail(email) {
  const [name, ...rest] = String(email || '').split('@');
  const domain = rest.join('@');
  return `${[...name].slice(0, [...name].length <= 2 ? 1 : 2).join('')}***${domain ? `@${domain}` : ''}`;
}

export function maskPhone(digits) {
  const d = String(digits || '');
  if (d.length < 10) return d;
  return `${d.slice(0, 3)}-****-${d.slice(-4)}`;
}

/**
 * 공개 시연판(DEMO_PHONE_ONLY=1)에서 실제로 쓰이는 인증 방식이 데모이면, 010-0000 으로 시작하는 11자리 번호만 통과시킵니다
 * (인증번호 요청과 가입에서 부릅니다). 그 밖의 번호는 400 demo_phone_only. digits 는 숫자만 남긴 번호.
 */
export function assertDemoPhoneAllowed(db, digits, demoPhoneOnly) {
  if (!demoPhoneOnly || effectiveVerifyMode(db) !== 'demo') return;
  if (!/^0100000\d{4}$/.test(String(digits ?? ''))) {
    throw new HttpError(400, 'demo_phone_only', '시연판에서는 010-0000 으로 시작하는 번호만 받아요. 010-0000 뒤에 숫자 네 자리를 아무거나 넣어 주세요.');
  }
}

export function requestCode(db, { target, purpose }, now = Date.now(), { demoPhoneOnly = false } = {}) {
  const t = normalizeTarget(target, purpose);
  if (purpose === 'email' && FREEMAIL.has(t.split('@')[1])) {
    throw new HttpError(400, 'freemail_not_allowed', '이 메일 주소로는 인증할 수 없어요. 학교나 회사 이메일을 써 주세요.');
  }
  const mode = effectiveVerifyMode(db);
  // 문자 발송 코드가 없는 방식(외부 SMS)에서는 보낼 수 없는 코드를 만들지 않습니다.
  if (mode !== 'demo' && mode !== 'admin') throw new HttpError(503, 'verify_unavailable', '지금은 인증번호를 보낼 수 없어요. 운영자에게 문의해 주세요.');
  if (purpose === 'phone') assertDemoPhoneAllowed(db, t, demoPhoneOnly);
  const code = String(randomInt(0, 1000000)).padStart(6, '0');
  db.prepare('insert into verifications(target, purpose, code_hash, expires_at, created_at) values (?,?,?,?,?)')
    .run(t, purpose, sha(`${purpose}:${t}:${code}`), now + CODE_TTL, now);
  // 서버 로그에는 인증번호를 남기지 않고(데모 방식은 응답으로만 주고, 관리자 확인 방식은 [인증 코드 조회]로만 본다), 이메일은 가려서 남긴다.
  console.log(`[인증] ${purpose === 'phone' ? '휴대폰' : '이메일'} ${purpose === 'phone' ? maskPhone(t) : maskEmail(t)} 인증번호 요청 (방식: ${mode})`);
  if (mode === 'demo') return { expiresIn: CODE_TTL / 1000, demoCode: code };
  // 평문 코드는 관리자가 전달해야 하는 '관리자 확인' 방식에서만 메모리에 둡니다.
  pendingPlain.set(`${purpose}:${t}`, { target: t, purpose, code, expiresAt: now + CODE_TTL });
  return { expiresIn: CODE_TTL / 1000 };
}

export function checkCode(db, { target, purpose, code }, now = Date.now()) {
  const t = normalizeTarget(target, purpose);
  const row = db.prepare('select * from verifications where target=? and purpose=? and verified_at is null order by id desc limit 1').get(t, purpose);
  if (!row) throw new HttpError(400, 'code_not_requested', '먼저 인증번호를 요청해 주세요.');
  if (row.expires_at <= now) throw new HttpError(400, 'code_expired', '인증번호가 만료됐어요. 다시 요청해 주세요.');
  if (row.attempts >= MAX_ATTEMPTS) throw new HttpError(429, 'too_many_attempts', '시도 횟수를 넘었어요. 인증번호를 다시 요청해 주세요.');
  if (row.code_hash !== sha(`${purpose}:${t}:${String(code ?? '').trim()}`)) {
    db.prepare('update verifications set attempts = attempts + 1 where id=?').run(row.id);
    throw new HttpError(400, 'code_mismatch', '인증번호가 맞지 않아요.');
  }
  const token = randomBytes(24).toString('hex');
  db.prepare('update verifications set verified_at=?, token=?, token_expires_at=? where id=?').run(now, token, now + TOKEN_TTL, row.id);
  pendingPlain.delete(`${purpose}:${t}`);
  return { token };
}

function tokenRow(db, token, purpose, now) {
  const row = token ? db.prepare('select * from verifications where token=? and purpose=?').get(String(token), purpose) : null;
  if (!row || row.used_at || row.token_expires_at <= now) {
    throw new HttpError(400, 'invalid_token', purpose === 'phone' ? '휴대폰 인증을 다시 해 주세요.' : '이메일 인증을 다시 해 주세요.');
  }
  return row;
}

/** 토큰이 유효한지 확인만 하고 대상을 돌려줍니다. */
export function peekToken(db, token, purpose, now = Date.now()) {
  return tokenRow(db, token, purpose, now).target;
}

/** 1회용 토큰을 사용 처리하고 대상(번호·이메일)을 돌려줍니다. */
export function consumeToken(db, token, purpose, now = Date.now()) {
  const row = tokenRow(db, token, purpose, now);
  db.prepare('update verifications set used_at=? where id=?').run(now, row.id);
  return row.target;
}

/** 관리자 화면 '인증 코드 조회' (관리자 확인 방식일 때만 평문 코드가 있음) */
export function listPendingCodes(db, now = Date.now()) {
  if (effectiveVerifyMode(db) !== 'admin') { pendingPlain.clear(); return []; } // 방식을 바꾸면 남은 코드는 버립니다
  const out = [];
  for (const [key, v] of pendingPlain) {
    if (v.expiresAt <= now) { pendingPlain.delete(key); continue; }
    out.push({ ...v });
  }
  return out.sort((a, b) => b.expiresAt - a.expiresAt);
}
