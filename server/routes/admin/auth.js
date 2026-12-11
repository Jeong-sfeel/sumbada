// 관리자 로그인·로그아웃·비밀번호 변경 (5회 실패 시 10분 잠금)
import { Router } from 'express';
import { ah, HttpError, str } from '../../lib/http.js';
import { hashPassword, verifyPassword } from '../../auth/password.js';
import { isRejectedAdminPassword, REJECTED_ADMIN_PASSWORD_HASHES } from '../../auth/admin-password-policy.js';
import { createSession, destroySession, setSessionCookie, clearSessionCookie, readCookie, COOKIE } from '../../auth/sessions.js';
import { requireAdmin } from '../../auth/middleware.js';
import { permsOf, ROLE_LABELS } from '../../auth/roles.js';
import { logAudit } from '../../services/audit.js';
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
    if (admin.locked_until && admin.locked_until > now()) {
      throw new HttpError(423, 'locked', `로그인 실패가 많아 잠겼어요. ${Math.ceil((admin.locked_until - now()) / 60000)}분 뒤에 다시 시도해 주세요.`);
    }
    if (!(await verifyPassword(String(req.body?.password ?? ''), admin.password_hash))) {
      const count = admin.failed_count + 1;
      const lock = count >= LOCK_AFTER ? now() + LOCK_MS : null;
      db.prepare('update admins set failed_count=?, locked_until=? where id=?').run(lock ? 0 : count, lock, admin.id);
      logAudit(db, { actorType: 'admin', actorId: admin.id, actorName: admin.username, action: 'auth.login_failed', detail: { locked: Boolean(lock) }, ip: req.ip }, now());
      throw fail();
    }
    db.prepare('update admins set failed_count=0, locked_until=null, last_login_at=? where id=?').run(now(), admin.id);
    const { token, csrf } = createSession(db, 'admin', admin.id, now());
    setSessionCookie(res, 'admin', token);
    logAudit(db, { actorType: 'admin', actorId: admin.id, actorName: admin.username, action: 'auth.login', ip: req.ip }, now());
    res.json({ admin: adminView(admin), csrf, mustChangePassword: Boolean(admin.must_change_pw), perms: permsOf(admin.role) });
  }));

  r.post('/logout', requireAdmin(), (req, res) => {
    destroySession(req.app.locals.ctx.db, 'admin', readCookie(req, COOKIE.admin));
    clearSessionCookie(res, 'admin');
    res.json({ ok: true });
  });

  r.get('/me', requireAdmin(), (req, res) => {
    res.json({ admin: adminView(req.admin), csrf: req.admin.csrf, mustChangePassword: Boolean(req.admin.must_change_pw), perms: permsOf(req.admin.role) });
  });

  r.post('/change-password', requireAdmin(), ah(async (req, res) => {
    const { db, rejectedPasswordHashes } = req.app.locals.ctx;
    const current = String(req.body?.current ?? '');
    if (!(await verifyPassword(current, req.admin.password_hash))) throw new HttpError(400, 'wrong_password', '지금 비밀번호가 맞지 않아요.');
    const next = str(req.body?.next, { min: 10, max: 64, field: 'next' });
    if (next === current) throw new HttpError(400, 'same_password', '지금과 다른 비밀번호를 써 주세요.');
    if (!/[A-Za-z]/.test(next) || !/\d/.test(next)) throw new HttpError(400, 'weak_password', '영문과 숫자를 함께 넣어 주세요.');
    if (isRejectedAdminPassword(next, rejectedPasswordHashes ?? REJECTED_ADMIN_PASSWORD_HASHES)) throw new HttpError(400, 'rejected_password', '공개된 적 있는 비밀번호라 쓸 수 없어요. 다른 값을 정해 주세요.');
    db.prepare('update admins set password_hash=?, must_change_pw=0 where id=?').run(await hashPassword(next), req.admin.id);
    audit(req, 'auth.password_change', 'admin', req.admin.id);
    res.json({ ok: true });
  }));

  return r;
}
