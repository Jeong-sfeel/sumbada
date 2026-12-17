// 세션: 쿠키에는 무작위 토큰, DB에는 그 sha256 만 저장합니다.
import { randomBytes, createHash } from 'node:crypto';

const TTL = { user: 7 * 86400000, admin: 12 * 3600000 };
export const COOKIE = { user: 'sb_user', admin: 'sb_admin' };

const sha = (s) => createHash('sha256').update(String(s)).digest('hex');

export function createSession(db, kind, subjectId, now = Date.now()) {
  const token = randomBytes(32).toString('hex');
  const expires = now + TTL[kind];
  if (kind === 'admin') {
    const csrf = randomBytes(24).toString('hex');
    db.prepare('insert into admin_sessions(token_hash, admin_id, csrf, expires_at, created_at) values (?,?,?,?,?)')
      .run(sha(token), subjectId, csrf, expires, now);
    return { token, csrf };
  }
  db.prepare('insert into user_sessions(token_hash, user_id, expires_at, created_at) values (?,?,?,?)')
    .run(sha(token), subjectId, expires, now);
  return { token, csrf: null };
}

export function getSession(db, kind, token, now = Date.now()) {
  if (!token) return null;
  const row = kind === 'admin'
    ? db.prepare('select admin_id as subjectId, csrf, expires_at from admin_sessions where token_hash=?').get(sha(token))
    : db.prepare('select user_id as subjectId, expires_at from user_sessions where token_hash=?').get(sha(token));
  if (!row || row.expires_at <= now) return null;
  return { subjectId: row.subjectId, csrf: row.csrf ?? null };
}

export function destroySession(db, kind, token) {
  if (!token) return;
  db.prepare(`delete from ${kind === 'admin' ? 'admin_sessions' : 'user_sessions'} where token_hash=?`).run(sha(token));
}

/** 그 관리자의 세션 중 keepToken 하나만 남기고 모두 지웁니다 (비밀번호를 바꿀 때 다른 곳에 열려 있던 로그인을 끊습니다). */
export function destroyOtherAdminSessions(db, adminId, keepToken) {
  db.prepare('delete from admin_sessions where admin_id=? and token_hash != ?').run(adminId, sha(keepToken ?? ''));
}

// HTTPS 로 배포할 때 COOKIE_SECURE=1 을 주면 쿠키가 HTTPS 에서만 오가요.
const secure = () => process.env.COOKIE_SECURE === '1';

export function setSessionCookie(res, kind, token) {
  res.cookie(COOKIE[kind], token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: TTL[kind], secure: secure() });
}

export function clearSessionCookie(res, kind) {
  res.clearCookie(COOKIE[kind], { path: '/' });
}

export function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
