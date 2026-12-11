// 만남 후 피드백 — 가장 강한 학습 신호(학습률 ×2)
import { HttpError, int, str } from '../lib/http.js';
import { j } from '../db.js';
import { getMatchFor, partnerOf } from './matching.js';
import { feedbackReward, FEEDBACK_LR } from './learning.js';
import { learnFrom } from './recommend.js';
import { FEEDBACK_TAGS } from '../../public/shared/labels.js';

export function submitFeedback(db, apptId, fromId, { rating, again, tags = [], comment = '' }, now = Date.now()) {
  const r = int(rating, { min: 1, max: 5, field: 'rating' });
  const c = str(comment, { max: 200, field: 'comment', optional: true });
  const appt = db.prepare('select * from appointments where id=?').get(apptId);
  if (!appt) throw new HttpError(404, 'not_found', '약속을 찾을 수 없어요.');
  const m = getMatchFor(db, appt.match_id, fromId);
  if (!m) throw new HttpError(403, 'not_participant', '이 약속의 참여자가 아니에요.');
  if (appt.status !== 'done') throw new HttpError(409, 'not_done', '만남이 끝난 약속에만 피드백을 남길 수 있어요.');
  if (db.prepare('select 1 from feedback where appointment_id=? and from_id=?').get(apptId, fromId)) {
    throw new HttpError(409, 'already_submitted', '이미 피드백을 남겼어요.');
  }
  const cleanTags = (Array.isArray(tags) ? tags : []).filter((t) => FEEDBACK_TAGS.includes(t));
  const toId = partnerOf(m, fromId);
  db.prepare('insert into feedback(appointment_id, from_id, to_id, rating, again, tags, comment, created_at) values (?,?,?,?,?,?,?,?)')
    .run(apptId, fromId, toId, r, again ? 1 : 0, j(cleanTags), c, now);
  const { before, after } = learnFrom(db, fromId, toId, 'feedback', { r: feedbackReward(r, Boolean(again)), lrMul: FEEDBACK_LR, now });
  return { before, after };
}
