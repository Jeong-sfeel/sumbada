// 로그인·권한 확인 미들웨어. 권한은 항상 서버에서 검사합니다.
import { getSession, readCookie, COOKIE } from './sessions.js';
import { can } from './roles.js';
import { HttpError } from '../lib/http.js';

const ctx = (req) => req.app.locals.ctx;

export function loadUser(req) {
  const { db, now } = ctx(req);
  const s = getSession(db, 'user', readCookie(req, COOKIE.user), now());
  if (!s) return null;
  return db.prepare('select * from users where id=?').get(s.subjectId) || null;
}

export function loadAdmin(req) {
  const { db, now } = ctx(req);
  const s = getSession(db, 'admin', readCookie(req, COOKIE.admin), now());
  if (!s) return null;
  const admin = db.prepare('select * from admins where id=?').get(s.subjectId);
  return admin ? { ...admin, csrf: s.csrf } : null;
}

export function requireUser(req, res, next) {
  const user = loadUser(req);
  if (!user) return next(new HttpError(401, 'login_required', '로그인이 필요합니다.'));
  if (user.status !== 'active') return next(new HttpError(403, 'suspended', '이용이 정지된 계정입니다. 고객센터로 문의해 주세요.'));
  const { db, now } = ctx(req);
  db.prepare('update users set last_active_at=? where id=?').run(now(), user.id);
  req.user = user;
  next();
}

export function requireAdmin(perm) {
  return (req, res, next) => {
    const admin = loadAdmin(req);
    if (!admin) return next(new HttpError(401, 'admin_login_required', '관리자 로그인이 필요합니다.'));
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (req.get('X-CSRF-Token') !== admin.csrf) return next(new HttpError(403, 'csrf', '보안 토큰이 맞지 않습니다. 새로고침 후 다시 시도해 주세요.'));
    }
    const isAuthPath = req.originalUrl.startsWith('/api/admin/auth/');
    if (admin.must_change_pw && !isAuthPath) {
      return next(new HttpError(403, 'must_change_password', '처음 로그인했습니다. 비밀번호를 먼저 바꿔 주세요.'));
    }
    if (perm && !can(admin.role, perm)) return next(new HttpError(403, 'forbidden', '이 작업을 할 권한이 없습니다.'));
    req.admin = admin;
    next();
  };
}
