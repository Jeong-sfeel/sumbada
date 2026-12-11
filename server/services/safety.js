// 차단·신고
import { HttpError, str, oneOf } from '../lib/http.js';
import { REPORT_REASONS } from '../../public/shared/labels.js';

export function block(db, userId, targetId, now = Date.now()) {
  if (userId === targetId) throw new HttpError(400, 'invalid_target', '자기 자신은 차단할 수 없어요.');
  db.prepare('insert or ignore into blocks(user_id, target_id, created_at) values (?,?,?)').run(userId, targetId, now);
}

export function unblock(db, userId, targetId) {
  db.prepare('delete from blocks where user_id=? and target_id=?').run(userId, targetId);
}

export function isBlocked(db, a, b) {
  return Boolean(db.prepare('select 1 from blocks where (user_id=? and target_id=?) or (user_id=? and target_id=?)').get(a, b, b, a));
}

export function listBlocks(db, userId) {
  return db.prepare(`select b.target_id as id, u.nickname, b.created_at from blocks b join users u on u.id=b.target_id
    where b.user_id=? order by b.created_at desc`).all(userId);
}

export function report(db, { reporterId, targetId, matchId = null, reason, detail = '' }, now = Date.now()) {
  oneOf(reason, Object.keys(REPORT_REASONS), 'reason');
  const d = str(detail, { max: 500, field: 'detail', optional: true });
  if (!db.prepare('select 1 from users where id=?').get(targetId)) throw new HttpError(404, 'not_found', '대상을 찾을 수 없어요.');
  const r = db.prepare(`insert into reports(reporter_id, target_id, match_id, reason, detail, created_at, updated_at)
    values (?,?,?,?,?,?,?)`).run(reporterId, targetId, matchId, reason, d, now, now);
  return Number(r.lastInsertRowid);
}

export function listReportsBy(db, userId) {
  return db.prepare(`select r.id, r.reason, r.status, r.created_at, u.nickname as target from reports r
    join users u on u.id=r.target_id where r.reporter_id=? order by r.id desc`).all(userId);
}
