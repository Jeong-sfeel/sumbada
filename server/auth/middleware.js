// 로그인·권한 확인 미들웨어. 권한은 항상 서버에서 검사합니다.
import { getSession, readCookie, COOKIE } from './sessions.js';
import { can } from './roles.js';
import { HttpError } from '../lib/http.js';
import { getDataMarker } from '../services/data-marker.js';
import { restoreEpoch, assertRestoreEpoch } from '../db.js';

export const MUST_CHANGE_PASSWORD_MESSAGE = '처음 로그인했습니다. 비밀번호를 먼저 바꿔 주세요.';

export const ACCOUNT_CHANGED_MESSAGE = '이 화면을 연 뒤 다른 계정으로 로그인됐어요. 화면을 새로 고쳐 주세요.';
export const DATA_RESTORED_MESSAGE = '이 화면을 연 뒤 데이터가 백업으로 되돌려졌어요. 화면을 새로 고쳐 주세요.';

const ctx = (req) => req.app.locals.ctx;

/**
 * 화면을 연 계정과 지금 로그인한 계정이 같은지 본다 (같은 브라우저의 다른 탭에서 다른 계정으로 로그인하면 쿠키가 바뀌어, 옛 탭의 요청이 새 계정에게 간다).
 * 화면은 계정 표시를 받은 뒤의 요청에 X-Sumbada-Actor 머리글을 싣는다 (첫 me 요청에는 없다): 회원 u<회원 번호>.<데이터 표시>, 관리자 a<관리자 번호>.<데이터 표시>. tag 는 지금 로그인한 계정의 값(u<번호> / a<번호>)이다.
 * 화면이 보내는 값은 <계정>.<데이터 표시> 모양이다 (me 응답의 actor 를 그대로 쓴다). 계정(점 앞)이 tag 와 다르거나 점이 없으면 409 account_changed,
 * 점 앞이 같으면 점 뒤가 무엇이든 (모양이 틀린 값도) 지금 데이터 표시와 다르면 (그 사이 백업을 되돌렸다) 409 data_restored (둘 다 읽기도 거절). 머리글이 없으면 주소의 _actor 를 같은 값으로 본다 (내려받기 링크). 둘 다 없으면 통과 (화면이 아닌 호출). 쓰기보다 앞에서 부른다.
 */
export function assertActor(req, tag) {
  // 내려받기 링크(<a href download>)는 머리글을 실을 수 없어 주소의 _actor 로 같은 값을 보낸다. 머리글이 있으면 머리글만 본다 (주소의 값은 보지 않는다).
  const header = req.get('X-Sumbada-Actor');
  const seen = header !== undefined ? header : (req.query?._actor === undefined ? undefined : (typeof req.query._actor === 'string' ? req.query._actor : ''));
  if (seen === undefined) return;
  // tag = 지금 로그인한 계정 (u<번호> / a<번호>). 화면이 보내는 값은 <계정>.<데이터 표시> 이다.
  const dot = seen.indexOf('.');
  if (dot < 0 || seen.slice(0, dot) !== tag) throw new HttpError(409, 'account_changed', ACCOUNT_CHANGED_MESSAGE); // 다른 계정이거나 점이 없다
  if (seen.slice(dot + 1) !== getDataMarker(ctx(req).db)) throw new HttpError(409, 'data_restored', DATA_RESTORED_MESSAGE); // 점 앞(계정)은 같은데 점 뒤가 지금 데이터 표시와 다르다 (그 사이 백업으로 되돌려졌거나 모양이 틀린 값)
}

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

/**
 * 회원 로그인 확인 전체 (고침 12차: 한 함수). 세션에서 회원을 다시 읽음 → 계정 표시 → 정지 여부. 통과하면 지금 읽은 회원 줄을 돌려준다.
 * 요청이 들어올 때(requireUser)와 기다림 뒤(recheckUserOf)가 같은 함수를 부른다. DB 를 쓰지 않는다 (세션 읽기뿐).
 */
export function checkUser(req) {
  const user = loadUser(req);
  if (!user) throw new HttpError(401, 'login_required', '로그인이 필요합니다.');
  assertActor(req, `u${user.id}`); // 쓰기(last_active_at)와 tick 보다 앞: 거절된 요청은 DB 를 바꾸지 않는다
  if (user.status !== 'active') throw new HttpError(403, 'suspended', '이용이 정지된 계정입니다. 고객센터로 문의해 주세요.');
  return user;
}

export function requireUser(req, res, next) {
  let user;
  try { user = checkUser(req); } catch (err) { return next(err); }
  const { db, now } = ctx(req);
  db.prepare('update users set last_active_at=? where id=?').run(now(), user.id);
  req.user = user;
  next();
}

/**
 * 회원 길에서 AI 응답·파일 올리기를 기다린 뒤, 그 회원의 것을 쓰기 바로 앞에서 부른다. 로그인 확인 전체(checkUser)를 다시 하고 (로그아웃·정지·계정 표시),
 * 처음과 같은 회원인지 본 뒤 req.user 를 지금 값으로 바꾼다. 거절은 처음 검사와 같은 코드다. 이 함수와 쓰기 사이에는 기다림이 없어야 한다. last_active_at 은 다시 쓰지 않는다.
 * (백업 되돌리기가 겹친 경우는 이미 있는 dbEpoch 확인이 따로 본다.)
 */
export function recheckUserOf(req) {
  const fresh = checkUser(req);
  if (fresh.id !== req.user.id) throw new HttpError(401, 'login_required', '로그인이 필요합니다.');
  req.user = fresh;
}

/**
 * 관리자 로그인 확인 전체 (고침 12차: 한 함수). 세션에서 관리자를 다시 읽음 → 계정 표시 → CSRF → 비밀번호 변경 강제 → 권한. 통과하면 지금 읽은 관리자를 돌려준다.
 * 요청이 들어올 때(requireAdmin)와 기다림 뒤(recheckAdminOf)가 같은 함수를 부른다 — 한쪽만 고쳐지는 일이 없다. DB 를 쓰지 않는다 (세션 읽기뿐: 마지막 사용 시각 같은 것을 적지 않는다).
 */
export function checkAdmin(req, perm) {
  const admin = loadAdmin(req);
  if (!admin) throw new HttpError(401, 'admin_login_required', '관리자 로그인이 필요합니다.');
  assertActor(req, `a${admin.id}`); // CSRF 검사보다 앞: 옛 탭은 옛 계정의 CSRF 값을 들고 있어 그 검사가 먼저면 403 으로 끝난다
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    if (req.get('X-CSRF-Token') !== admin.csrf) throw new HttpError(403, 'csrf', '보안 토큰이 맞지 않습니다. 새로고침 후 다시 시도해 주세요.');
  }
  const isAuthPath = req.originalUrl.startsWith('/api/admin/auth/');
  if (admin.must_change_pw && !isAuthPath) throw new HttpError(403, 'must_change_password', MUST_CHANGE_PASSWORD_MESSAGE);
  if (perm && !can(admin.role, perm)) throw new HttpError(403, 'forbidden', '이 작업을 할 권한이 없습니다.');
  return admin;
}

export function requireAdmin(perm) {
  return (req, res, next) => {
    let admin;
    try { admin = checkAdmin(req, perm); } catch (err) { return next(err); }
    req.admin = admin;
    req.adminPerm = perm; // 기다림 뒤의 다시 검사가 같은 권한으로 본다 (recheckAdminOf)
    req.restoreEpochAtStart = restoreEpoch(ctx(req).db); // 되돌리기가 겹쳤는지 기다림 뒤에 본다 (recheckAdminOf)
    next();
  };
}

/**
 * 파일을 받거나 비밀번호 해시를 기다린 뒤, 쓰기 바로 앞에서 부르는 다시 검사 (고침 11차·12차). requireAdmin 의 검사는 요청이 들어온 순간의 것이다.
 * 기다리는 사이 ① 백업 되돌리기가 확정되거나 ② 그 관리자의 역할이 낮아지거나 ③ 세션이 끊기거나 (로그아웃·비밀번호 초기화) ④ 계정이 지워질 수 있다.
 * 그래서 requireAdmin 과 같은 함수(checkAdmin)로 검사 전체를 다시 하고 (같은 코드로 거절: 401 admin_login_required, 403 forbidden·csrf·must_change_password, 409 data_restored),
 * 처음과 같은 관리자인지 보고, 되돌리기 번호가 그대로인지 본다 (표시를 싣지 않은 호출은 assertActor 가 통과시키므로 이 번호가 막는다: 409 data_changed).
 * 통과하면 req.admin 을 지금 읽은 값으로 바꿔, 뒤의 쓰기·감사 기록이 지금의 역할·이름을 쓰게 한다. 이 함수와 쓰기 사이에는 기다림이 없어야 한다 (동기 코드로 이어진다).
 * 쓰는 곳이 router 체인(next)과 콜백 안(throw)에 다 있어서 throw 하는 함수 하나와 미들웨어 모양 하나를 둔다.
 */
export function recheckAdminOf(req) {
  if (!req.admin) return;
  const fresh = checkAdmin(req, req.adminPerm);
  if (fresh.id !== req.admin.id) throw new HttpError(401, 'admin_login_required', '관리자 로그인이 필요합니다.');
  if (req.restoreEpochAtStart !== undefined) assertRestoreEpoch(ctx(req).db, req.restoreEpochAtStart);
  req.admin = fresh;
}
export function recheckAdmin(req, res, next) {
  try { recheckAdminOf(req); } catch (err) { return next(err); }
  next();
}
