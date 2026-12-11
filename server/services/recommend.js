// 추천: 후보 선별 · 점수 순위 · 오늘의 추천(하루 1명) · 수락/패스/관심
import { HttpError, oneOf } from '../lib/http.js';
import { dayKey } from '../lib/time.js';
import { mulberry32, hashSeed } from '../lib/rng.js';
import { j, pj, tx } from '../db.js';
import { hydrateUser, featureVector, ageOf } from './features.js';
import { getModel, score, recordSignal, SIGNALS } from './learning.js';
import { explain } from './explain.js';
import { registerPositive } from './matching.js';
import { getSetting } from './settings.js';
import { PASS_REASONS } from '../../public/shared/labels.js';
import './counterpart.js'; // 데모 상대 응답 처리기 등록

const EXPLORE_RATE = 0.1;
const yearOf = (now) => Number(dayKey(now).slice(0, 4));

function userRow(db, userId) {
  const row = db.prepare('select * from users where id=?').get(userId);
  if (!row) throw new HttpError(404, 'not_found', '회원을 찾을 수 없어요.');
  return row;
}

export function currentDayKey(db, userId, now = Date.now()) {
  return dayKey(now, userRow(db, userId).demo_day_offset);
}

export function eligibleCandidates(db, userId) {
  const u = userRow(db, userId);
  const rows = db.prepare(`
    select c.* from users c
    where c.id != ? and c.status = 'active' and c.interview_done = 1
      and not exists (select 1 from blocks b where (b.user_id = ? and b.target_id = c.id) or (b.user_id = c.id and b.target_id = ?))
      and not exists (select 1 from matches m where (m.user_a = ? and m.user_b = c.id) or (m.user_a = c.id and m.user_b = ?))
      and not exists (select 1 from decisions d where d.from_id = ? and d.to_id = c.id and d.kind in ('accept','pass'))
    order by c.id`).all(userId, userId, userId, userId, userId, userId);
  const wants = (a, b) => a.seeking === 'ANY' || a.seeking === b.gender;
  return rows.filter((c) => wants(u, c) && wants(c, u)).map(hydrateUser);
}

export function rankCandidates(db, userId, filters = {}, now = Date.now()) {
  const u = hydrateUser(userRow(db, userId));
  const model = getModel(db, userId);
  const year = yearOf(now);
  const q = String(filters.q || '').trim().toLowerCase();
  const ageMin = filters.ageMin ? Number(filters.ageMin) : null;
  const ageMax = filters.ageMax ? Number(filters.ageMax) : null;
  return eligibleCandidates(db, userId)
    .filter((c) => !q || c.nickname.toLowerCase().includes(q) || c.intro.toLowerCase().includes(q) || c.keywords.some((k) => k.toLowerCase().includes(q)))
    .filter((c) => !filters.district || c.district === filters.district)
    .filter((c) => ageMin === null || ageOf(c.birth_year, year) >= ageMin)
    .filter((c) => ageMax === null || ageOf(c.birth_year, year) <= ageMax)
    .filter((c) => !(filters.badge === '1' || filters.badge === true) || c.badge_verified === 1)
    .map((c) => {
      const phi = featureVector(u, c, year);
      return { candidate: c, phi, score: score(model, phi), reason: explain(model, phi, u, c) };
    })
    .sort((a, b) => b.score - a.score || a.candidate.id - b.candidate.id);
}

function pickRowToResult(row) {
  return {
    candidateId: row.candidate_id, score: row.score, reason: pj(row.reason, { top: [], sentence: '' }),
    action: row.action, source: row.source,
  };
}

export function getTodayPick(db, userId, now = Date.now()) {
  const day = currentDayKey(db, userId, now);
  const existing = db.prepare('select * from daily_picks where user_id=? and day_key=?').get(userId, day);
  if (existing) return { day, pick: pickRowToResult(existing) };

  const ranked = rankCandidates(db, userId, {}, now);
  if (!ranked.length) return { day, pick: null, reasonCode: 'no_candidates' };

  // ① 나에게 먼저 긍정 신호를 보낸 사람 (보낸 순서대로)
  const incoming = db.prepare(`select d.from_id from decisions d where d.to_id=? and d.kind in ('accept','interest')
    order by d.created_at, d.id`).all(userId).map((r) => r.from_id);
  let chosen = null;
  let source = 'top';
  for (const id of incoming) {
    chosen = ranked.find((r) => r.candidate.id === id);
    if (chosen) { source = 'incoming'; break; }
  }
  // ② 10% 탐색, 아니면 1위
  if (!chosen) {
    const rng = mulberry32(hashSeed(`${userId}:${day}`));
    if (rng() < EXPLORE_RATE && ranked.length > 1) {
      const upper = Math.min(10, ranked.length);
      chosen = ranked[1 + Math.floor(rng() * (upper - 1))];
      source = 'explore';
    } else {
      chosen = ranked[0];
    }
  }
  db.prepare(`insert into daily_picks(user_id, day_key, candidate_id, score, reason, source, created_at) values (?,?,?,?,?,?,?)`)
    .run(userId, day, chosen.candidate.id, chosen.score, j(chosen.reason), source, now);
  return { day, pick: pickRowToResult(db.prepare('select * from daily_picks where user_id=? and day_key=?').get(userId, day)) };
}

/** 신호 하나를 학습에 반영합니다 (φ 계산 포함). */
export function learnFrom(db, userId, candidateId, signal, { passReason = null, r, lrMul, now = Date.now() } = {}) {
  const u = hydrateUser(userRow(db, userId));
  const c = hydrateUser(userRow(db, candidateId));
  const phi = featureVector(u, c, yearOf(now));
  const sig = SIGNALS[signal] || {};
  return recordSignal(db, {
    userId, candidateId, signal, r: r ?? sig.r, lrMul: lrMul ?? sig.lr ?? 1, passReason, phi, now,
  });
}

export function decide(db, userId, candidateId, kind, passReason, now = Date.now(), opts = {}) {
  oneOf(kind, ['accept', 'pass'], 'decision');
  const reason = kind === 'pass' && passReason ? oneOf(passReason, Object.keys(PASS_REASONS), 'reason') : null;
  const day = currentDayKey(db, userId, now);
  const pick = db.prepare('select * from daily_picks where user_id=? and day_key=?').get(userId, day);
  if (!pick || pick.candidate_id !== candidateId) throw new HttpError(409, 'not_today_pick', '오늘의 추천 상대가 아니에요.');
  if (pick.action) throw new HttpError(409, 'already_decided', '이미 결정했어요. 내일 새로운 추천이 도착해요.');
  return tx(db, () => {
    db.prepare('insert or ignore into decisions(from_id, to_id, kind, reason, day_key, created_at) values (?,?,?,?,?,?)')
      .run(userId, candidateId, kind, reason, day, now);
    learnFrom(db, userId, candidateId, kind, { passReason: reason, now });
    db.prepare('update daily_picks set action=?, acted_at=? where user_id=? and day_key=?').run(kind, now, userId, day);
    const matchId = kind === 'accept' ? registerPositive(db, userId, candidateId, now, opts) : null;
    return { matchId };
  });
}

export function interestLeft(db, userId, now = Date.now()) {
  const day = currentDayKey(db, userId, now);
  const used = db.prepare("select count(*) c from decisions where from_id=? and kind='interest' and day_key=?").get(userId, day).c;
  return Math.max(0, getSetting(db, 'interest_daily_limit') - used);
}

export function sendInterest(db, userId, candidateId, now = Date.now(), opts = {}) {
  if (db.prepare("select 1 from decisions where from_id=? and to_id=? and kind='interest'").get(userId, candidateId)) {
    throw new HttpError(409, 'already_interested', '이미 관심을 보냈어요.');
  }
  if (!eligibleCandidates(db, userId).some((c) => c.id === candidateId)) {
    throw new HttpError(404, 'candidate_not_found', '후보를 찾을 수 없어요.');
  }
  const left = interestLeft(db, userId, now);
  if (left <= 0) throw new HttpError(409, 'interest_limit', '오늘 보낼 수 있는 관심 표시를 모두 썼어요.');
  const day = currentDayKey(db, userId, now);
  return tx(db, () => {
    db.prepare("insert into decisions(from_id, to_id, kind, day_key, created_at) values (?,?,'interest',?,?)").run(userId, candidateId, day, now);
    learnFrom(db, userId, candidateId, 'interest', { now });
    const matchId = registerPositive(db, userId, candidateId, now, opts);
    return { matchId, interestLeft: left - 1 };
  });
}

export function advanceDemoDay(db, userId) {
  if (!getSetting(db, 'demo_mode')) throw new HttpError(403, 'demo_off', '데모 모드가 꺼져 있어요.');
  db.prepare('update users set demo_day_offset = demo_day_offset + 1 where id=?').run(userId);
  return userRow(db, userId).demo_day_offset;
}
