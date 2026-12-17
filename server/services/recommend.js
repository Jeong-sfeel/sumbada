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

const blockedEitherWay = (db, a, b) => Boolean(db.prepare(
  'select 1 from blocks where (user_id=? and target_id=?) or (user_id=? and target_id=?)').get(a, b, b, a));

// 상대가 이용 중(active)이 아니면(정지·없음) 차단과 같은 방식으로 다룬다.
const notActive = (db, id) => db.prepare('select status from users where id=?').get(id)?.status !== 'active';
const unavailable = (db, userId, candidateId) => blockedEitherWay(db, userId, candidateId) || notActive(db, candidateId);

// mutual: 상대도 실제 회원이고 상대의 '오늘' 줄(그 사람의 날짜 기준)이 나이면 참 ('둘에게 서로 소개하기'). 옛 날짜 줄은 세지 않는다. 상대가 어떻게 했는지는 알리지 않는다.
const mutualOf = (db, userId, candidateId, now) => Boolean(db.prepare(
  'select 1 from daily_picks p join users c on c.id = p.user_id where p.user_id=? and p.day_key=? and p.candidate_id=? and c.is_demo=0')
  .get(candidateId, currentDayKey(db, candidateId, now), userId));

function pickRowToResult(db, userId, row, now) {
  return {
    candidateId: row.candidate_id, score: row.score, reason: pj(row.reason, { top: [], sentence: '' }),
    action: row.action, source: row.source, mutual: mutualOf(db, userId, row.candidate_id, now),
  };
}

/**
 * 후보(번호 목록) 가운데 userId 가 먼저 만나야 하는 사람: 먼저 긍정 신호(수락·관심)를 보낸 사람(보낸 순서대로),
 * 그다음 userId 를 먼저 소개받은 실제 회원(소개 줄이 만들어진 순서대로). 이미 userId 를 패스한 사람은 뺀다.
 */
function priorityPick(db, userId, candidateIds) {
  const ok = new Set(candidateIds);
  for (const r of db.prepare("select from_id from decisions where to_id=? and kind='pass'").all(userId)) ok.delete(r.from_id);
  const incoming = db.prepare(`select d.from_id id from decisions d where d.to_id=? and d.kind in ('accept','interest')
    order by d.created_at, d.id`).all(userId);
  for (const r of incoming) if (ok.has(r.id)) return { id: r.id, source: 'incoming' };
  const intro = db.prepare(`select p.user_id id from daily_picks p join users x on x.id = p.user_id
    where p.candidate_id=? and x.is_demo=0 order by p.created_at, p.rowid`).all(userId);
  for (const r of intro) if (ok.has(r.id)) return { id: r.id, source: 'intro' };
  return null;
}

/** 실제 회원 c 가 기다리는 사람: c 의 규칙(패스한 사람 제외 → 먼저 신호를 보낸 사람 → 먼저 소개받은 사람)으로 나오는 첫 사람. 없으면 null. */
function waitingFor(db, cId, cEligibleIds) {
  return priorityPick(db, cId, cEligibleIds)?.id ?? null;
}

/**
 * 오늘의 추천(하루 1명). 오늘 줄이 없으면 고르고, 고른 사람이 실제 회원이면 그 사람의 오늘 줄도 함께 쓴다 (둘에게 서로 소개하기).
 * 짝 줄은 실제 날짜로 하루에 한 번만 쓴다 (데모 모드의 [하루 넘기기]로 여러 번 쓰지 못하게 writePairRow 에서 막는다).
 * 고르는 순서: 0 나를 패스한 사람 제외 → 1 나에게 먼저 신호를 보낸 사람 → 2 나를 먼저 소개받은 사람
 * → 3 오늘 비어 있는 실제 회원 중 함께 본 점수 1위 → 4 비어 있지 않은 실제 회원 중 함께 본 점수 1위
 * → 5 실제 회원 후보가 하나도 없을 때만 가상 프로필 중 함께 본 점수 순(10% 탐색).
 * 함께 본 점수 = sqrt(내 쪽 점수 × 상대 쪽 점수) 는 고를 때만 쓰고 저장하지 않는다. 읽고-고르고-쓰는 일은 한 트랜잭션이다.
 */
export function getTodayPick(db, userId, now = Date.now()) {
  const day = currentDayKey(db, userId, now);
  return tx(db, () => {
    const existing = db.prepare('select * from daily_picks where user_id=? and day_key=?').get(userId, day);
    if (existing) {
      // 이미 저장된 추천이라도 어느 쪽이든 차단했거나 상대가 정지됐으면 보여 주지 않는다. 저장된 줄은 지우지 않고, 새로 뽑지도 않는다
      // (새로 뽑으면 '오늘의 결정' 요청이 사용자가 본 적 없는 사람에게 적용된다). 짝 줄로 만들어진 줄도 같은 길을 탄다.
      if (unavailable(db, userId, existing.candidate_id)) return { day, pick: null, reasonCode: 'no_candidates' };
      return { day, pick: pickRowToResult(db, userId, existing, now) };
    }

    const year = yearOf(now);
    const me = hydrateUser(userRow(db, userId));
    const ranked = rankCandidates(db, userId, {}, now);
    const passedMe = new Set(db.prepare("select from_id from decisions where to_id=? and kind='pass'").all(userId).map((r) => r.from_id));
    const pool = ranked.filter((r) => !passedMe.has(r.candidate.id));
    if (!pool.length) return { day, pick: null, reasonCode: 'no_candidates' };

    let chosen = null;
    let source = 'top';
    const first = priorityPick(db, userId, pool.map((r) => r.candidate.id));
    if (first) {
      chosen = pool.find((r) => r.candidate.id === first.id);
      source = first.source;
    } else {
      const withJoint = pool.map((r) => ({
        ...r, joint: Math.sqrt(r.score * score(getModel(db, r.candidate.id), featureVector(r.candidate, me, year))),
      }));
      const order = (x, y) => y.joint - x.joint || y.score - x.score || x.candidate.id - y.candidate.id;
      const isFree = (c) => {
        const row = db.prepare('select candidate_id from daily_picks where user_id=? and day_key=?').get(c.id, currentDayKey(db, c.id, now));
        if (row && row.candidate_id !== userId) return false;
        const waiting = waitingFor(db, c.id, eligibleCandidates(db, c.id).map((x) => x.id));
        return waiting === null || waiting === userId;
      };
      const real = withJoint.filter((r) => !r.candidate.is_demo);
      const freeReal = real.filter((r) => isFree(r.candidate)).sort(order);
      if (freeReal.length) {
        chosen = freeReal[0];
      } else if (real.length) {
        // 오늘 다른 추천을 받고 있는 실제 회원. 가상 프로필보다 먼저 소개한다 (짝 줄은 조건에 걸려 쓰이지 않는다. 그 사람은 나중에 '먼저 소개받은 사람'으로 나를 만날 수 있다. 그 사이 내가 그 회원을 패스하면 만나지 않는다).
        chosen = real.sort(order)[0];
      } else {
        const demos = withJoint.sort(order);
        const rng = mulberry32(hashSeed(`${userId}:${day}`));
        if (rng() < EXPLORE_RATE && demos.length > 1) {
          chosen = demos[1 + Math.floor(rng() * (Math.min(10, demos.length) - 1))];
          source = 'explore';
        } else {
          chosen = demos[0];
        }
      }
    }

    // 내 줄: score 와 reason 은 내 쪽 점수와 내 쪽 설명 (후보 목록의 일치도와 같다)
    db.prepare(`insert into daily_picks(user_id, day_key, candidate_id, score, reason, source, created_at) values (?,?,?,?,?,?,?)`)
      .run(userId, day, chosen.candidate.id, chosen.score, j(chosen.reason), source, now);
    writePairRow(db, me, chosen.candidate, now, year, day);
    return { day, pick: pickRowToResult(db, userId, db.prepare('select * from daily_picks where user_id=? and day_key=?').get(userId, day), now) };
  });
}

/**
 * 짝 줄: 고른 사람 c 의 오늘 줄도 나(me)로 쓴다. 조건이 하나라도 안 맞으면 쓰지 않는다.
 * 실제 날짜(데모 날짜 넘김을 뺀, currentDayKey 와 같은 dayKey·시간대) 기준으로 하루에 한 번만 쓴다: 내 줄 가운데 방금 쓴 줄(myDay) 말고도 오늘 만들어진 줄이 있으면 쓰지 않는다
 * (데모 모드에서 '결정 → 하루 넘기기 → 추천 열기'를 되풀이해 실제 하루에 여러 회원의 오늘 줄을 내 것으로 채우는 길을 없앤다).
 */
function writePairRow(db, me, c, now, year, myDay) {
  if (c.is_demo || c.status !== 'active') return;
  const realToday = dayKey(now);
  if (db.prepare('select created_at from daily_picks where user_id=? and day_key != ?').all(me.id, myDay).some((r) => dayKey(r.created_at) === realToday)) return;
  const cDay = currentDayKey(db, c.id, now);
  if (db.prepare('select 1 from daily_picks where user_id=? and day_key=?').get(c.id, cDay)) return;
  const cEligible = eligibleCandidates(db, c.id).map((x) => x.id);
  if (!cEligible.includes(me.id)) return; // 차단·이미 한 결정·매칭이 여기서 걸러진다
  if (db.prepare("select 1 from decisions where from_id=? and to_id=? and kind in ('accept','interest')").get(c.id, me.id)) return;
  const waiting = waitingFor(db, c.id, cEligible);
  if (waiting !== null && waiting !== me.id) return; // c 를 기다리는 다른 사람을 앞지르지 않는다
  const model = getModel(db, c.id);
  const phi = featureVector(c, me, year);
  db.prepare(`insert or ignore into daily_picks(user_id, day_key, candidate_id, score, reason, source, created_at) values (?,?,?,?,?,'intro',?)`)
    .run(c.id, cDay, me.id, score(model, phi), j(explain(model, phi, c, me)), now);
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
  if (!pick || pick.candidate_id !== candidateId || unavailable(db, userId, candidateId)) throw new HttpError(409, 'not_today_pick', '오늘의 추천 상대가 아니에요.');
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
