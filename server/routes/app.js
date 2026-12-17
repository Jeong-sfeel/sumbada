// 회원 앱 API — 인터뷰, 오늘의 추천, 후보, 마이페이지
import { Router } from 'express';
import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { ah, HttpError, int, cutChars } from '../lib/http.js';
import { j, pj, dbEpoch, assertDbEpoch } from '../db.js';
import { requireUser, recheckUserOf } from '../auth/middleware.js';
import { interviewState, answerInterview, resumeInterview, acceptDraft } from '../services/interview.js';
import { getTodayPick, decide, rankCandidates, sendInterest, interestLeft, advanceDemoDay } from '../services/recommend.js';
import { processDue } from '../services/counterpart.js';
import { autoComplete, listAppointmentsFor } from '../services/appointments.js';
import { publicView, updateProfile, setPhoto, prefAgeRange } from '../services/users.js';
import { getModel } from '../services/learning.js';
import { hydrateUser } from '../services/features.js';
import { listBlocks, listReportsBy, isBlocked } from '../services/safety.js';
import { listMatchIds, partnerOf, findMatch } from '../services/matching.js';
import { unreadCount } from '../services/chat.js';
import { getSetting } from '../services/settings.js';
import { imageUploader, discardFile } from '../lib/upload.js';
import { FEATURE_LABELS } from '../../public/shared/labels.js';
import '../services/chat.js';          // 데모 답장 처리기 등록
import '../services/appointments.js';  // 데모 약속 확정 처리기 등록

/** 회원 요청마다 기한이 된 데모 응답과 지난 약속 완료를 처리합니다. */
export function tick(req, res, next) {
  const { db, agent, now } = req.app.locals.ctx;
  processDue(db, now(), { agent });
  autoComplete(db, now());
  next();
}

const userRow = (db, id) => db.prepare('select * from users where id=?').get(id);

export function appRouter() {
  const r = Router();
  r.use(requireUser, tick);

  // ----- 인터뷰 -----
  r.get('/interview', ah(async (req, res) => {
    const { db, agent, now } = req.app.locals.ctx;
    // 마지막 답은 저장됐는데 초안이 없으면 (초안 만들기가 실패했거나 되돌리기가 끼어들었다) 화면을 여는 김에 초안을 다시 만든다.
    // 실패해도 화면은 열린다 (초안 없이) — 다음에 열거나 마지막 답을 다시 보내면 또 시도한다.
    const epoch = dbEpoch(db);
    // 초안 만들기의 어떤 오류도 여기서는 로그만 남기고 삼킨다 (guard 가 던진 것도 포함: 아래 recheckUserOf 가 어차피 같은 검사로 다시 던진다).
    try { await resumeInterview(db, req.user.id, { agent, now: now(), guard: () => recheckUserOf(req) }); } catch (err) { console.error('[인터뷰 초안 다시 만들기 실패]', err.message); }
    // 기다린 뒤에는 늘 (초안 만들기가 성공했든 실패했든, 기다림이 있었든 없었든) 확인하고 그 오류는 그대로 내보낸다. 읽기는 이 확인을 모두 통과한 뒤에만 한다.
    // ① 기다리는 사이 회원 포함 백업 되돌리기가 확정됐으면 req.user 의 번호로 읽지 않는다 (다른 회원의 인터뷰 답이 나가지 않게 409 data_changed).
    //    (되돌리기가 세션 표도 바꾸므로 ② 보다 먼저 본다: 로그인이 풀린 까닭을 알려 준다.)
    assertDbEpoch(db, epoch);
    // ② 로그인 검사 전체를 다시: 로그아웃 401, 정지 403, 계정 표시를 실은 요청이 (회원 없는) 되돌리기와 겹쳤으면 409 data_restored.
    recheckUserOf(req);
    res.json({ ...interviewState(db, req.user.id), aiMode: agent.mode });
  }));
  r.post('/interview', ah(async (req, res) => {
    const { db, agent, now } = req.app.locals.ctx;
    res.json(await answerInterview(db, req.user.id, req.body?.answer, { agent, now: now(), step: req.body?.step, guard: () => recheckUserOf(req) }));
  }));
  r.post('/interview/accept', (req, res) => {
    acceptDraft(req.app.locals.ctx.db, req.user.id, req.body || {});
    res.json({ ok: true });
  });

  // ----- 오늘의 추천 -----
  r.get('/today', ah(async (req, res) => {
    const { db, agent, now } = req.app.locals.ctx;
    let t = getTodayPick(db, req.user.id, now());
    if (t.pick && agent.mode === 'claude' && !t.pick.reason.polished && t.pick.reason.top?.length) {
      const before = t;
      const epoch = dbEpoch(db);
      const polished = await agent.polishReason(t.pick.reason, hydrateUser(req.user), hydrateUser(userRow(db, t.pick.candidateId)));
      // 기다리는 사이 백업 되돌리기가 확정됐으면 req.user 의 번호도 믿을 수 없다. 읽지도 쓰지도 않고 409.
      assertDbEpoch(db, epoch);
      recheckUserOf(req); // 기다리는 사이 로그아웃·정지됐으면 이 회원의 추천 줄을 고치지 않는다
      // 기다리는 동안 상대가 나를 차단했거나 추천이 바뀌었을 수 있다. 기다리기 전에 읽은 값은 믿지 않고 다시 읽는다.
      t = getTodayPick(db, req.user.id, now());
      if (t.pick && t.day === before.day && t.pick.candidateId === before.pick.candidateId && !t.pick.reason.polished) {
        t.pick.reason.polished = polished;
        db.prepare('update daily_picks set reason=? where user_id=? and day_key=? and candidate_id=?').run(j(t.pick.reason), req.user.id, t.day, t.pick.candidateId);
      }
      // 달라졌으면 다듬은 이유는 저장하지 않고, 새 결과를 (다듬지 않은 이유 그대로) 내보낸다.
    }
    let pick = null;
    const c = t.pick ? db.prepare('select * from users where id=?').get(t.pick.candidateId) : null; // 응답에 넣는 상대 프로필도 마지막에 읽는다
    if (t.pick && c) {
      // 내가 수락했고 그 상대와의 매칭이 있으면 대화 번호를 함께 준다 (이미 매칭된 뒤 이 화면을 다시 열어도 [대화하러 가기]가 보이게). 차단된 상대는 대화 목록과 같게 제외한다.
      const match = t.pick.action === 'accept' && !isBlocked(db, req.user.id, c.id) ? findMatch(db, req.user.id, c.id) : null;
      pick = { candidate: publicView(c), score: t.pick.score, reason: t.pick.reason, action: t.pick.action, source: t.pick.source, mutual: t.pick.mutual, matchId: match ? match.id : null };
    }
    res.json({
      day: t.day, pick, reasonCode: t.reasonCode || (t.pick && !c ? 'no_candidates' : null),
      demo: { enabled: getSetting(db, 'demo_mode'), dayOffset: userRow(db, req.user.id).demo_day_offset },
      interestLeft: interestLeft(db, req.user.id, now()),
    });
  }));
  r.post('/today/decide', (req, res) => {
    const { db, now, delayMs } = req.app.locals.ctx;
    // 화면이 보여 준 상대의 id 를 받는다. 서버의 지금 추천에 결정을 붙이지 않는다 (그 사이 날짜가 넘어갔거나 추천이 바뀌었을 수 있다).
    const candidateId = req.body?.candidateId;
    if (typeof candidateId !== 'number' || !Number.isInteger(candidateId) || candidateId < 1) {
      throw new HttpError(400, 'invalid_candidate_id', '추천 상대를 확인하지 못했어요. 화면을 새로 고쳐 주세요.');
    }
    if (!getTodayPick(db, req.user.id, now()).pick) throw new HttpError(409, 'no_pick', '오늘의 추천이 없어요.');
    res.json(decide(db, req.user.id, candidateId, req.body?.decision, req.body?.reason || null, now(), { delayMs }));
  });
  r.post('/demo/advance-day', (req, res) => {
    res.json({ dayOffset: advanceDemoDay(req.app.locals.ctx.db, req.user.id) });
  });

  // ----- 후보 리스트 -----
  r.get('/candidates', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const q = req.query;
    const list = rankCandidates(db, req.user.id, {
      q: cutChars(q.q || '', 30), district: q.district || '', ageMin: q.ageMin || null, ageMax: q.ageMax || null, badge: q.badge || '',
    }, now());
    const interested = new Set(db.prepare("select to_id from decisions where from_id=? and kind='interest'").all(req.user.id).map((x) => x.to_id));
    res.json({
      items: list.map((x) => ({
        candidate: publicView(x.candidate), score: x.score, reasonShort: x.reason.top[0]?.text || x.reason.sentence, interested: interested.has(x.candidate.id),
      })),
      interestLeft: interestLeft(db, req.user.id, now()),
    });
  });
  r.post('/candidates/:id/interest', (req, res) => {
    const { db, now, delayMs } = req.app.locals.ctx;
    res.json(sendInterest(db, req.user.id, int(req.params.id, { min: 1, field: 'id' }), now(), { delayMs }));
  });

  // ----- 새 소식 (5초마다 호출) -----
  r.get('/pulse', (req, res) => {
    const { db } = req.app.locals.ctx;
    const since = Number(req.query.since) || 0;
    const matches = listMatchIds(db, req.user.id).map((m) => ({ id: m.id, unread: unreadCount(db, m.id, req.user.id), createdAt: m.created_at }));
    res.json({ matches, newMatchIds: matches.filter((m) => m.createdAt > since).map((m) => m.id), serverTime: Date.now() });
  });

  // ----- 마이페이지 -----
  r.get('/me', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const uid = req.user.id;
    const model = getModel(db, uid);
    const rows = db.prepare(`select le.*, u.nickname from learning_events le left join users u on u.id = le.candidate_id
      where le.user_id=? order by le.id`).all(uid);
    const history = rows.length
      ? [{ at: rows[0].created_at, w: pj(rows[0].weights_before, {}) }, ...rows.map((e) => ({ at: e.created_at, w: pj(e.weights_after, {}) }))]
      : [{ at: now(), w: model.w }];
    const events = rows.slice(-50).reverse().map((e) => ({
      id: e.id, at: e.created_at, candidate: e.nickname, signal: e.signal, reward: e.reward, passReason: e.pass_reason, predicted: e.predicted,
    }));
    const matchedIds = new Set(listMatchIds(db, uid).map((m) => partnerOf(m, uid)));
    const appointments = listAppointmentsFor(db, uid).map((a) => {
      const m = db.prepare('select * from matches where id=?').get(a.match_id);
      const partner = userRow(db, partnerOf(m, uid));
      const fb = db.prepare('select rating from feedback where appointment_id=? and from_id=?').get(a.id, uid);
      return { ...a, partner: { id: partner.id, nickname: partner.nickname }, feedbackGiven: Boolean(fb), myRating: fb?.rating ?? null };
    });
    res.json({
      user: publicView(userRow(db, uid), { self: true }), prefAgeRange: prefAgeRange(db, now()), model, labels: FEATURE_LABELS, events, history,
      blocks: listBlocks(db, uid), reports: listReportsBy(db, uid), appointments, matchedCount: matchedIds.size,
    });
  });
  r.put('/me', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const b = req.body || {};
    // traits·values·lifestyle·pref 는 추천 조건이다 (선택): 묶음을 보내면 칸이 모두 있어야 하고, 인터뷰를 마친 회원만 고칠 수 있다.
    // base: 화면이 읽어 온 값 (보내는 칸마다 같은 이름으로). 없으면 400 base_required, 저장된 값과 다르면 409 profile_changed — 고치지 않은 칸은 보내지 않는다.
    updateProfile(db, req.user.id, { nickname: b.nickname, intro: b.intro, idealType: b.idealType, keywords: b.keywords, district: b.district, traits: b.traits, values: b.values, lifestyle: b.lifestyle, pref: b.pref }, { now: now(), base: b.base ?? {} });
    res.json({ user: publicView(userRow(db, req.user.id), { self: true }) });
  });
  r.put('/me/availability', (req, res) => {
    const { db } = req.app.locals.ctx;
    // pattern: 새 시간표, base: 화면이 읽어 온 시간표 ({} 도 기준값이다). 없으면 400, 저장된 시간표와 다르면 409 availability_changed.
    const pattern = req.body?.pattern;
    const base = req.body?.base;
    if (base === null || typeof base !== 'object' || Array.isArray(base)) throw new HttpError(400, 'base_required', '화면을 새로 고친 뒤 다시 저장해 주세요.');
    if (pattern === null || typeof pattern !== 'object' || Array.isArray(pattern)) throw new HttpError(400, 'invalid_pattern', '가능한 시간을 보내 주세요.');
    updateProfile(db, req.user.id, { availability: pattern }, { base: { availability: base } });
    res.json({ availability: hydrateUser(userRow(db, req.user.id)).availability });
  });
  r.post('/me/photo', (req, res, next) => {
    const { db, uploadsDir } = req.app.locals.ctx;
    const dir = join(uploadsDir, 'profile');
    const epoch = dbEpoch(db);
    imageUploader(dir).single('photo')(req, res, (err) => {
      if (err) return next(err.code === 'LIMIT_FILE_SIZE' ? new HttpError(400, 'invalid_file', '5MB 이하 이미지만 올릴 수 있어요.') : err);
      if (!req.file) return next(new HttpError(400, 'invalid_file', '사진 파일을 골라 주세요.'));
      // 새 경로를 먼저 저장하고, 성공한 뒤에 옛 파일을 지운다. 저장이 실패하면 방금 올린 새 파일을 지우고 오류를 넘긴다 (옛 사진은 그대로).
      // 지울 옛 사진은 요청을 시작할 때 읽은 req.user 의 값이 아니라 저장하는 순간의 DB 값이다 (사진을 동시에 올린 요청이 있으면 마지막 하나만 남는다).
      const url = `/uploads/profile/${req.file.filename}`;
      let oldName = null;
      try {
        assertDbEpoch(db, epoch); // 올리는 사이 백업 되돌리기가 확정됐으면 req.user.id 는 다른 회원일 수 있다 → 쓰지 않고 새 파일도 지운다
        recheckUserOf(req); // 올리는 사이 로그아웃·정지됐으면 쓰지 않고 새 파일도 지운다 (requireUser 와 같은 검사 전체)
        oldName = setPhoto(db, req.user.id, url);
      } catch (e) {
        discardFile(join(dir, req.file.filename), '사진 올리기 거절');
        return next(e);
      }
      if (oldName) {
        try { unlinkSync(join(dir, oldName)); } catch (e) {
          if (e.code !== 'ENOENT') console.error(`[사진 교체] 옛 사진 파일을 지우지 못했어요: ${oldName} (${e.code || e.message})`);
        }
      }
      res.json({ photoUrl: url });
    });
  });

  return r;
}
