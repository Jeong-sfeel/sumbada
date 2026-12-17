// 약속: 제안 → 양쪽 확정 → (시각 경과 또는 [만났어요]) 완료
import { HttpError } from '../lib/http.js';
import { tx } from '../db.js';
import { slotStart, dayKey } from '../lib/time.js';
import { getMatchFor, partnerOf } from './matching.js';
import { isBlocked } from './safety.js';
import { enqueue, registerHandler } from './counterpart.js';
import { getSetting } from './settings.js';
import { SLOT_KEY_RE, compareSchedules } from './schedule.js';
import { VENUE_SAME_KEYS } from './places.js';
import { hydrateUser } from './features.js';

function apptRow(db, id) {
  return db.prepare('select * from appointments where id=?').get(id);
}

export function toAppointment(db, row) {
  if (!row) return null;
  const venue = row.venue_id ? db.prepare('select id, name, district, kind, description from venues where id=?').get(row.venue_id) : null;
  return {
    id: row.id, match_id: row.match_id, slot_key: row.slot_key, starts_at: row.starts_at, status: row.status,
    proposed_by: row.proposed_by, confirmed_a: Boolean(row.confirmed_a), confirmed_b: Boolean(row.confirmed_b),
    reason: row.reason, venue,
  };
}

function participantAppt(db, apptId, userId) {
  const row = apptRow(db, apptId);
  if (!row) throw new HttpError(404, 'not_found', '약속을 찾을 수 없어요.');
  const m = getMatchFor(db, row.match_id, userId);
  if (!m) throw new HttpError(403, 'not_participant', '이 약속의 참여자가 아니에요.');
  return { row, m };
}

// 차단이 있으면 약속을 만들거나 확정하거나 완료할 수 없다 (대화방을 여는 openMatch 와 같은 403 blocked).
export function assertNoBlock(db, userId, partnerId) {
  if (isBlocked(db, userId, partnerId)) throw new HttpError(403, 'blocked', '차단된 상대와는 약속을 진행할 수 없어요.');
}

// 약속은 두 회원이 모두 이용 중(active)일 때만 만든다 (조율을 기다리는 동안 정지됐을 수 있다).
export function assertBothActive(db, m) {
  const n = db.prepare("select count(*) c from users where id in (?,?) and status='active'").get(m.user_a, m.user_b).c;
  if (n !== 2) throw new HttpError(403, 'member_inactive', '이용이 정지된 회원이 있어 약속을 진행할 수 없어요.');
}

export const COORDINATE_CHANGED = '그 사이 가능 시간이나 장소가 바뀌었어요. 다시 요청해 주세요.';

function assertCoordinationStillValid(db, m, slotKey, venueId, recheck, now) {
  const a = hydrateUser(db.prepare('select * from users where id=?').get(m.user_a));
  const b = hydrateUser(db.prepare('select * from users where id=?').get(m.user_b));
  if (!a || !b || !compareSchedules(a.availability, b.availability, dayKey(now)).includes(slotKey)) {
    throw new HttpError(409, 'coordinate_changed', COORDINATE_CHANGED);
  }
  // 조율이 본 장소 값이 없으면 같은 곳인지 가를 수 없으므로 저장하지 않는다.
  const current = recheck.venue ? db.prepare('select * from venues where id=?').get(Number(venueId)) : null;
  if (!current || Number(recheck.venue.id) !== Number(venueId) || VENUE_SAME_KEYS.some((k) => current[k] !== recheck.venue[k])) {
    throw new HttpError(409, 'coordinate_changed', COORDINATE_CHANGED);
  }
}

export function getAppointmentForMatch(db, matchId) {
  return toAppointment(db, db.prepare("select * from appointments where match_id=? and status!='cancelled' order by id desc limit 1").get(matchId));
}

/**
 * recheck: 조율(AI)이 고른 제안을 저장하기 직전에 다시 확인할 때 쓴다 (회원이 직접 고르는 길에는 쓰지 않는다).
 *   - 고른 시간이 지금도 두 사람의 가능 시간에 모두 들어 있어야 한다 (일정 서비스의 겹침 계산을 다시 쓴다).
 *   - recheck.venue(조율이 본 장소의 이름·구·종류·좌표)가 지금의 장소 줄과 같아야 한다 (값이 없어도 저장하지 않는다).
 *   다르면 아무것도 저장하지 않고(옛 제안도 취소하지 않고) 409 coordinate_changed.
 */
export function proposeAppointment(db, matchId, userId, { slotKey, venueId, reason = null }, now = Date.now(), { delayMs = 3000, recheck = null } = {}) {
  const m = getMatchFor(db, matchId, userId);
  if (!m) throw new HttpError(403, 'not_participant', '이 대화방의 참여자가 아니에요.');
  assertNoBlock(db, userId, partnerOf(m, userId));
  assertBothActive(db, m);
  const mm = SLOT_KEY_RE.exec(String(slotKey || ''));
  if (!mm) throw new HttpError(400, 'invalid_slot', '약속 시간이 올바르지 않아요.');
  const starts = slotStart(mm[1], mm[2]);
  if (starts <= now) throw new HttpError(400, 'invalid_slot', '이미 지난 시간은 고를 수 없어요.');
  if (recheck) assertCoordinationStillValid(db, m, slotKey, venueId, recheck, now);
  const venue = db.prepare('select id from venues where id=? and visible=1 and is_public=1').get(Number(venueId));
  if (!venue) throw new HttpError(400, 'invalid_venue', '추천할 수 없는 장소예요.');
  const confirmed = db.prepare("select 1 from appointments where match_id=? and status='confirmed'").get(matchId);
  if (confirmed) throw new HttpError(409, 'already_confirmed', '이미 확정된 약속이 있어요.');
  // 옛 제안 취소 + 새 제안 저장 + (데모 상대면) 상대 확정 예약은 한 묶음이다. 중간에 실패하면 옛 제안이 취소된 채 남지 않는다.
  const id = tx(db, () => {
    db.prepare("update appointments set status='cancelled', updated_at=? where match_id=? and status='proposed'").run(now, matchId);
    const isA = m.user_a === userId;
    const r = db.prepare(`insert into appointments(match_id, slot_key, starts_at, venue_id, reason, status, proposed_by, confirmed_a, confirmed_b, created_at, updated_at)
      values (?,?,?,?,?,'proposed',?,?,?,?,?)`).run(matchId, slotKey, starts, venue.id, reason, userId, isA ? 1 : 0, isA ? 0 : 1, now, now);
    const partnerId = isA ? m.user_b : m.user_a;
    if (db.prepare('select is_demo from users where id=?').get(partnerId)?.is_demo) {
      enqueue(db, 'confirm', partnerId, userId, Number(r.lastInsertRowid), now + delayMs);
    }
    return r.lastInsertRowid;
  });
  return toAppointment(db, apptRow(db, id));
}

export function confirmAppointment(db, apptId, userId, now = Date.now()) {
  const { row, m } = participantAppt(db, apptId, userId);
  assertNoBlock(db, userId, partnerOf(m, userId));
  assertBothActive(db, m); // 제안 뒤 한쪽이 정지됐으면 확정할 수 없다 (이미 확정된 약속에 다시 눌러도 같다)
  if (row.status === 'confirmed') return toAppointment(db, row);
  if (row.status !== 'proposed') throw new HttpError(409, 'not_proposed', '확정할 수 있는 약속이 아니에요.');
  const col = m.user_a === userId ? 'confirmed_a' : 'confirmed_b';
  // 내 확정 표시와 (양쪽이 확정했으면) 약속 확정은 한 묶음이다.
  tx(db, () => {
    db.prepare(`update appointments set ${col}=1, updated_at=? where id=?`).run(now, apptId);
    const after = apptRow(db, apptId);
    if (after.confirmed_a && after.confirmed_b) db.prepare("update appointments set status='confirmed', updated_at=? where id=?").run(now, apptId);
  });
  return toAppointment(db, apptRow(db, apptId));
}

export function markMet(db, apptId, userId, now = Date.now()) {
  const { row, m } = participantAppt(db, apptId, userId);
  assertNoBlock(db, userId, partnerOf(m, userId));
  assertBothActive(db, m);
  if (row.status === 'done') return toAppointment(db, row);
  if (row.status !== 'confirmed') throw new HttpError(409, 'not_confirmed', '확정된 약속만 완료할 수 있어요.');
  if (row.starts_at > now && !getSetting(db, 'demo_mode')) throw new HttpError(409, 'too_early', '약속 시간이 지난 뒤에 눌러 주세요.');
  db.prepare("update appointments set status='done', met_by=?, updated_at=? where id=?").run(userId, now, apptId);
  return toAppointment(db, apptRow(db, apptId));
}

// 두 회원 중 정지된 사람이 있는 약속은 건너뛴다 (정지된 사람의 약속을 조용히 '완료'로 바꾸지 않는다).
export function autoComplete(db, now = Date.now()) {
  return Number(db.prepare(`update appointments set status='done', updated_at=? where status='confirmed' and starts_at < ?
    and (select count(*) from users u join matches m on u.id in (m.user_a, m.user_b) where m.id = appointments.match_id and u.status='active') = 2`).run(now, now).changes);
}

export function listAppointmentsFor(db, userId) {
  return db.prepare(`select a.* from appointments a join matches m on m.id=a.match_id
    where (m.user_a=? or m.user_b=?) and a.status!='cancelled' order by a.starts_at desc`).all(userId, userId).map((r) => toAppointment(db, r));
}

// 데모 상대는 약속 제안을 자동으로 확정합니다.
registerHandler('confirm', (db, row, now) => {
  const appt = apptRow(db, row.ref_id);
  // 약속이 취소됐거나 두 사람 사이에 차단이 있거나 둘 중 정지된 사람이 있으면 아무것도 하지 않는다 (오류도 내지 않는다).
  if (!appt || appt.status !== 'proposed' || isBlocked(db, row.demo_id, row.target_id)) return;
  if (db.prepare("select count(*) c from users where id in (?,?) and status='active'").get(row.demo_id, row.target_id).c !== 2) return;
  confirmAppointment(db, appt.id, row.demo_id, now);
});
