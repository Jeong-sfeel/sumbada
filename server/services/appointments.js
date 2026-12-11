// 약속: 제안 → 양쪽 확정 → (시각 경과 또는 [만났어요]) 완료
import { HttpError } from '../lib/http.js';
import { slotStart } from '../lib/time.js';
import { getMatchFor } from './matching.js';
import { enqueue, registerHandler } from './counterpart.js';
import { getSetting } from './settings.js';
import { SLOT_KEY_RE } from './schedule.js';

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

export function getAppointmentForMatch(db, matchId) {
  return toAppointment(db, db.prepare("select * from appointments where match_id=? and status!='cancelled' order by id desc limit 1").get(matchId));
}

export function proposeAppointment(db, matchId, userId, { slotKey, venueId, reason = null }, now = Date.now(), { delayMs = 3000 } = {}) {
  const m = getMatchFor(db, matchId, userId);
  if (!m) throw new HttpError(403, 'not_participant', '이 대화방의 참여자가 아니에요.');
  const mm = SLOT_KEY_RE.exec(String(slotKey || ''));
  if (!mm) throw new HttpError(400, 'invalid_slot', '약속 시간이 올바르지 않아요.');
  const starts = slotStart(mm[1], mm[2]);
  if (starts <= now) throw new HttpError(400, 'invalid_slot', '이미 지난 시간은 고를 수 없어요.');
  const venue = db.prepare('select id from venues where id=? and visible=1 and is_public=1').get(Number(venueId));
  if (!venue) throw new HttpError(400, 'invalid_venue', '추천할 수 없는 장소예요.');
  const confirmed = db.prepare("select 1 from appointments where match_id=? and status='confirmed'").get(matchId);
  if (confirmed) throw new HttpError(409, 'already_confirmed', '이미 확정된 약속이 있어요.');
  db.prepare("update appointments set status='cancelled', updated_at=? where match_id=? and status='proposed'").run(now, matchId);
  const isA = m.user_a === userId;
  const r = db.prepare(`insert into appointments(match_id, slot_key, starts_at, venue_id, reason, status, proposed_by, confirmed_a, confirmed_b, created_at, updated_at)
    values (?,?,?,?,?,'proposed',?,?,?,?,?)`).run(matchId, slotKey, starts, venue.id, reason, userId, isA ? 1 : 0, isA ? 0 : 1, now, now);
  const partnerId = isA ? m.user_b : m.user_a;
  if (db.prepare('select is_demo from users where id=?').get(partnerId)?.is_demo) {
    enqueue(db, 'confirm', partnerId, userId, Number(r.lastInsertRowid), now + delayMs);
  }
  return toAppointment(db, apptRow(db, r.lastInsertRowid));
}

export function confirmAppointment(db, apptId, userId, now = Date.now()) {
  const { row, m } = participantAppt(db, apptId, userId);
  if (row.status === 'confirmed') return toAppointment(db, row);
  if (row.status !== 'proposed') throw new HttpError(409, 'not_proposed', '확정할 수 있는 약속이 아니에요.');
  const col = m.user_a === userId ? 'confirmed_a' : 'confirmed_b';
  db.prepare(`update appointments set ${col}=1, updated_at=? where id=?`).run(now, apptId);
  const after = apptRow(db, apptId);
  if (after.confirmed_a && after.confirmed_b) db.prepare("update appointments set status='confirmed', updated_at=? where id=?").run(now, apptId);
  return toAppointment(db, apptRow(db, apptId));
}

export function markMet(db, apptId, userId, now = Date.now()) {
  const { row } = participantAppt(db, apptId, userId);
  if (row.status === 'done') return toAppointment(db, row);
  if (row.status !== 'confirmed') throw new HttpError(409, 'not_confirmed', '확정된 약속만 완료할 수 있어요.');
  if (row.starts_at > now && !getSetting(db, 'demo_mode')) throw new HttpError(409, 'too_early', '약속 시간이 지난 뒤에 눌러 주세요.');
  db.prepare("update appointments set status='done', met_by=?, updated_at=? where id=?").run(userId, now, apptId);
  return toAppointment(db, apptRow(db, apptId));
}

export function autoComplete(db, now = Date.now()) {
  return Number(db.prepare("update appointments set status='done', updated_at=? where status='confirmed' and starts_at < ?").run(now, now).changes);
}

export function listAppointmentsFor(db, userId) {
  return db.prepare(`select a.* from appointments a join matches m on m.id=a.match_id
    where (m.user_a=? or m.user_b=?) and a.status!='cancelled' order by a.starts_at desc`).all(userId, userId).map((r) => toAppointment(db, r));
}

// 데모 상대는 약속 제안을 자동으로 확정합니다.
registerHandler('confirm', (db, row, now) => {
  const appt = apptRow(db, row.ref_id);
  if (appt && appt.status === 'proposed') confirmAppointment(db, appt.id, row.demo_id, now);
});
