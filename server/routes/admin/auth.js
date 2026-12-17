// 관리자 로그인·로그아웃·비밀번호 변경 (5회 실패 시 10분 잠금)
import { Router } from 'express';
import { ah, HttpError, str } from '../../lib/http.js';
import { tx } from '../../db.js';
import { hashPassword, verifyPassword } from '../../auth/password.js';
import { isRejectedAdminPassword, REJECTED_ADMIN_PASSWORD_HASHES } from '../../auth/admin-password-policy.js';
import { createSession, destroySession, destroyOtherAdminSessions, setSessionCookie, clearSessionCookie, readCookie, COOKIE } from '../../auth/sessions.js';
import { requireAdmin, recheckAdminOf } from '../../auth/middleware.js';
import { permsOf, ROLE_LABELS } from '../../auth/roles.js';
import { logAudit } from '../../services/audit.js';
import { actorTag } from '../../services/data-marker.js';
import { audit } from './index.js';

const LOCK_AFTER = 5;
const LOCK_MS = 10 * 60 * 1000;

export const adminView = (a) => ({ id: a.id, username: a.username, displayName: a.display_name, role: a.role, roleLabel: ROLE_LABELS[a.role] });

export function adminAuthRouter() {
  const r = Router();

  r.post('/login', ah(async (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const username = String(req.body?.username || '').trim();
    const admin = db.prepare('select * from admins where username=?').get(username);
    const fail = () => new HttpError(401, 'invalid_credentials', '아이디 또는 비밀번호가 맞지 않아요.');
    if (!admin) throw fail();
    const lockedError = (row) => new HttpError(423, 'locked', `로그인 실패가 많아 잠겼어요. ${Math.ceil((row.locked_until - now()) / 60000)}분 뒤에 다시 시도해 주세요.`);
    if (admin.locked_until && admin.locked_until > now()) throw lockedError(admin);
    if (!(await verifyPassword(String(req.body?.password ?? ''), admin.password_hash))) {
      // 실패 횟수는 DB 에서 바로 1을 더한다 (동시에 실패한 요청끼리 덮어쓰지 않도록). 더한 뒤의 값으로 잠금을 정한다.
      db.prepare('update admins set failed_count = failed_count + 1 where id=?').run(admin.id);
      const count = db.prepare('select failed_count from admins where id=?').get(admin.id).failed_count;
      const lock = count >= LOCK_AFTER ? now() + LOCK_MS : null;
      if (lock) db.prepare('update admins set failed_count=0, locked_until=? where id=?').run(lock, admin.id);
      logAudit(db, { actorType: 'admin', actorId: admin.id, actorName: admin.username, action: 'auth.login_failed', detail: { locked: Boolean(lock) }, ip: req.ip }, now());
      throw fail();
    }
    // 비밀번호를 검사하는 동안 다른 요청이 잠금을 걸었을 수 있으니 다시 확인한다.
    const fresh = db.prepare('select * from admins where id=?').get(admin.id);
    if (!fresh) throw fail();
    // 검사에 쓴 비밀번호가 그 사이 바뀌었으면 옛 비밀번호로 들어오지 못하게 한다.
    if (fresh.password_hash !== admin.password_hash) throw fail();
    if (fresh.locked_until && fresh.locked_until > now()) throw lockedError(fresh);
    db.prepare('update admins set failed_count=0, locked_until=null, last_login_at=? where id=?').run(now(), admin.id);
    const { token, csrf } = createSession(db, 'admin', admin.id, now());
    setSessionCookie(res, 'admin', token);
    logAudit(db, { actorType: 'admin', actorId: admin.id, actorName: admin.username, action: 'auth.login', ip: req.ip }, now());
    res.json({ admin: adminView(fresh), csrf, mustChangePassword: Boolean(fresh.must_change_pw), perms: permsOf(fresh.role), actor: actorTag(db, 'a', fresh.id) });
  }));

  r.post('/logout', requireAdmin(), (req, res) => {
    destroySession(req.app.locals.ctx.db, 'admin', readCookie(req, COOKIE.admin));
    clearSessionCookie(res, 'admin');
    res.json({ ok: true });
  });

  r.get('/me', requireAdmin(), (req, res) => {
    res.json({ admin: adminView(req.admin), csrf: req.admin.csrf, mustChangePassword: Boolean(req.admin.must_change_pw), perms: permsOf(req.admin.role), actor: actorTag(req.app.locals.ctx.db, 'a', req.admin.id) });
  });

  r.post('/change-password', requireAdmin(), ah(async (req, res) => {
    const { db, rejectedPasswordHashes } = req.app.locals.ctx;
    const current = String(req.body?.current ?? '');
    const verifiedHash = req.admin.password_hash; // 검사에 쓴 옛 해시: 아래 갱신은 이 해시일 때만 (기다린 뒤 다시 읽은 req.admin 의 해시가 아니다)
    if (!(await verifyPassword(current, verifiedHash))) throw new HttpError(400, 'wrong_password', '지금 비밀번호가 맞지 않아요.');
    const next = str(req.body?.next, { min: 10, max: 64, field: 'next' });
    if (next === current) throw new HttpError(400, 'same_password', '지금과 다른 비밀번호를 써 주세요.');
    if (!/[A-Za-z]/.test(next) || !/\d/.test(next)) throw new HttpError(400, 'weak_password', '영문과 숫자를 함께 넣어 주세요.');
    if (isRejectedAdminPassword(next, rejectedPasswordHashes ?? REJECTED_ADMIN_PASSWORD_HASHES)) throw new HttpError(400, 'rejected_password', '공개된 적 있는 비밀번호라 쓸 수 없어요. 다른 값을 정해 주세요.');
    const nextHash = await hashPassword(next);
    recheckAdminOf(req); // 비밀번호 확인·해시를 기다린 뒤, 쓰기 바로 앞: 세션이 끊겼거나 계정이 없어졌으면 바꾸지 않는다 (이 뒤 tx 까지 기다림 없음)
    // 아래는 await 없이 한 트랜잭션으로 이어서 실행한다. 검사에 쓴 옛 해시일 때만 바꾸고(그 사이 다른 곳에서 바뀌었으면 0줄 → 취소하고 409),
    // 바꿨으면 이 세션 말고는 모두 끊는다. 비밀번호 변경과 세션 끊기는 함께 확정되거나 함께 취소된다.
    tx(db, () => {
      const changed = db.prepare('update admins set password_hash=?, must_change_pw=0 where id=? and password_hash=?').run(nextHash, req.admin.id, verifiedHash).changes;
      if (!changed) throw new HttpError(409, 'password_changed', '그 사이 비밀번호가 바뀌었어요. 다시 로그인해 주세요.');
      destroyOtherAdminSessions(db, req.admin.id, readCookie(req, COOKIE.admin));
    });
    audit(req, 'auth.password_change', 'admin', req.admin.id);
    res.json({ ok: true });
  }));

  return r;
}
