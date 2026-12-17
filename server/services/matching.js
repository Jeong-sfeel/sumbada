// 매칭: 양쪽이 모두 긍정 신호(수락·관심, 어떤 조합이든)를 보내면 매칭됩니다.
import { tx } from '../db.js';
import { enqueue } from './counterpart.js';
import { openConnectionFor } from './connections.js';

export function findMatch(db, a, b) {
  const [x, y] = a < b ? [a, b] : [b, a];
  return db.prepare('select * from matches where user_a=? and user_b=?').get(x, y) || null;
}

/** 매칭 줄을 만든다 (이미 있으면 그 줄). 새로 만들어졌을 때만 같은 트랜잭션에서 연결 줄을 만든다 (요금 설정이 켜져 있을 때만 생긴다). */
export function createMatch(db, a, b, now = Date.now()) {
  const [x, y] = a < b ? [a, b] : [b, a];
  return tx(db, () => {
    const inserted = db.prepare('insert or ignore into matches(user_a, user_b, created_at) values (?,?,?)').run(x, y, now);
    const id = findMatch(db, x, y).id;
    if (Number(inserted.changes) === 1) openConnectionFor(db, id, now);
    return id;
  });
}

/** from → to 긍정 신호 이후 호출. 매칭되면 match id, 아니면 null. */
export function registerPositive(db, fromId, toId, now = Date.now(), { delayMs = 3000 } = {}) {
  // 어느 쪽이든 이용 중(active)이 아니면(정지·없음) 매칭도 데모 응답 예약도 만들지 않는다.
  if (db.prepare("select count(*) c from users where id in (?,?) and status='active'").get(fromId, toId).c !== 2) return null;
  const reciprocal = db.prepare("select 1 from decisions where from_id=? and to_id=? and kind in ('accept','interest')").get(toId, fromId);
  if (reciprocal) return createMatch(db, fromId, toId, now);
  const to = db.prepare('select is_demo from users where id=?').get(toId);
  if (to?.is_demo) {
    const queued = db.prepare("select 1 from demo_queue where kind='respond' and demo_id=? and target_id=?").get(toId, fromId);
    if (!queued) enqueue(db, 'respond', toId, fromId, null, now + delayMs);
  }
  return null;
}

export function partnerOf(match, userId) {
  return match.user_a === userId ? match.user_b : match.user_a;
}

export function getMatchFor(db, matchId, userId) {
  const m = db.prepare('select * from matches where id=?').get(matchId);
  if (!m || (m.user_a !== userId && m.user_b !== userId)) return null;
  return m;
}

export function listMatchIds(db, userId) {
  return db.prepare('select * from matches where user_a=? or user_b=? order by created_at desc, id desc').all(userId, userId);
}
