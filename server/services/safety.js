// 차단·신고
import { HttpError, str, oneOf } from '../lib/http.js';
import { tx } from '../db.js';
import { REPORT_REASONS } from '../../public/shared/labels.js';

export function block(db, userId, targetId, now = Date.now()) {
  if (userId === targetId) throw new HttpError(400, 'invalid_target', '자기 자신은 차단할 수 없어요.');
  if (!db.prepare('select 1 from users where id=?').get(targetId)) throw new HttpError(404, 'not_found', '대상을 찾을 수 없어요.'); // 없는 회원의 차단 줄을 만들지 않는다 (신고와 같다)
  // 차단 기록과, 두 사람 사이의 진행 중인 약속(제안·확정) 취소는 한 번에 확정한다. 이미 끝난(done) 약속과 그 후기는 그대로 둔다.
  tx(db, () => {
    db.prepare('insert or ignore into blocks(user_id, target_id, created_at) values (?,?,?)').run(userId, targetId, now);
    db.prepare(`update appointments set status='cancelled', updated_at=? where status in ('proposed','confirmed')
      and match_id in (select id from matches where (user_a=? and user_b=?) or (user_a=? and user_b=?))`).run(now, userId, targetId, targetId, userId);
  });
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

/** 신고에 붙는 대화방 번호: 없으면 null. 있으면 1 이상의 정수(숫자 또는 숫자만 든 글자)여야 한다. 그 밖의 값(객체·배열·소수·0·음수)은 400. */
function matchIdOf(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : (typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : NaN);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'invalid_matchId', '대화방 번호가 올바르지 않아요.');
  return n;
}

export function report(db, { reporterId, targetId, matchId = null, reason, detail = '' }, now = Date.now()) {
  oneOf(reason, Object.keys(REPORT_REASONS), 'reason');
  const d = str(detail, { max: 500, field: 'detail', optional: true });
  if (reporterId === targetId) throw new HttpError(400, 'invalid_target', '자기 자신은 신고할 수 없어요.');
  const mid = matchIdOf(matchId);
  // 읽기·확인·쓰기는 한 번에: 대상 회원, 대화방(신고한 사람이 참여한 것이어야 하고 신고 대상이 그 상대여야 한다)을 확인하고 저장한다.
  return tx(db, () => {
    if (!db.prepare('select 1 from users where id=?').get(targetId)) throw new HttpError(404, 'not_found', '대상을 찾을 수 없어요.');
    if (mid !== null) {
      const m = db.prepare('select * from matches where id=?').get(mid);
      if (!m || (m.user_a !== reporterId && m.user_b !== reporterId)) throw new HttpError(404, 'match_not_found', '대화방을 찾을 수 없어요.');
      if ((m.user_a === reporterId ? m.user_b : m.user_a) !== targetId) throw new HttpError(400, 'invalid_target', '그 대화방의 상대가 아니에요.');
    }
    const r = db.prepare(`insert into reports(reporter_id, target_id, match_id, reason, detail, created_at, updated_at)
      values (?,?,?,?,?,?,?)`).run(reporterId, targetId, mid, reason, d, now, now);
    return Number(r.lastInsertRowid);
  });
}

export function listReportsBy(db, userId) {
  return db.prepare(`select r.id, r.reason, r.status, r.created_at, u.nickname as target from reports r
    join users u on u.id=r.target_id where r.reporter_id=? order by r.id desc`).all(userId);
}
