// 회원 앱 API — 인터뷰, 오늘의 추천, 후보, 마이페이지
import { Router } from 'express';
import { unlinkSync } from 'node:fs';
import { join, basename } from 'node:path';
import { ah, HttpError, int } from '../lib/http.js';
import { j, pj } from '../db.js';
import { requireUser } from '../auth/middleware.js';
import { interviewState, answerInterview, acceptDraft } from '../services/interview.js';
import { getTodayPick, decide, rankCandidates, sendInterest, interestLeft, advanceDemoDay } from '../services/recommend.js';
import { processDue } from '../services/counterpart.js';
import { autoComplete, listAppointmentsFor } from '../services/appointments.js';
import { publicView, updateProfile, setPhoto } from '../services/users.js';
import { getModel } from '../services/learning.js';
import { hydrateUser } from '../services/features.js';
import { listBlocks, listReportsBy } from '../services/safety.js';
import { listMatchIds, partnerOf } from '../services/matching.js';
import { unreadCount } from '../services/chat.js';
import { getSetting } from '../services/settings.js';
import { imageUploader } from '../lib/upload.js';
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
  r.get('/interview', (req, res) => {
    const { db, agent } = req.app.locals.ctx;
    res.json({ ...interviewState(db, req.user.id), aiMode: agent.mode });
  });
  r.post('/interview', ah(async (req, res) => {
    const { db, agent, now } = req.app.locals.ctx;
    res.json(await answerInterview(db, req.user.id, req.body?.answer, { agent, now: now() }));
  }));
  r.post('/interview/accept', (req, res) => {
    acceptDraft(req.app.locals.ctx.db, req.user.id, req.body || {});
    res.json({ ok: true });
  });

  // ----- 오늘의 추천 -----
  r.get('/today', ah(async (req, res) => {
    const { db, agent, now } = req.app.locals.ctx;
    const t = getTodayPick(db, req.user.id, now());
    let pick = null;
    if (t.pick) {
      const c = userRow(db, t.pick.candidateId);
      const reason = t.pick.reason;
      if (agent.mode === 'claude' && !reason.polished && reason.top?.length) {
        reason.polished = await agent.polishReason(reason, hydrateUser(req.user), hydrateUser(c));
        db.prepare('update daily_picks set reason=? where user_id=? and day_key=?').run(j(reason), req.user.id, t.day);
      }
      pick = { candidate: publicView(c), score: t.pick.score, reason, action: t.pick.action, source: t.pick.source };
    }
    res.json({
      day: t.day, pick, reasonCode: t.reasonCode || null,
      demo: { enabled: getSetting(db, 'demo_mode'), dayOffset: userRow(db, req.user.id).demo_day_offset },
      interestLeft: interestLeft(db, req.user.id, now()),
    });
  }));
  r.post('/today/decide', (req, res) => {
    const { db, now, delayMs } = req.app.locals.ctx;
    const pick = getTodayPick(db, req.user.id, now()).pick;
    if (!pick) throw new HttpError(409, 'no_pick', '오늘의 추천이 없어요.');
    res.json(decide(db, req.user.id, pick.candidateId, req.body?.decision, req.body?.reason || null, now(), { delayMs }));
  });
  r.post('/demo/advance-day', (req, res) => {
    res.json({ dayOffset: advanceDemoDay(req.app.locals.ctx.db, req.user.id) });
  });

  // ----- 후보 리스트 -----
  r.get('/candidates', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const q = req.query;
    const list = rankCandidates(db, req.user.id, {
      q: String(q.q || '').slice(0, 30), district: q.district || '', ageMin: q.ageMin || null, ageMax: q.ageMax || null, badge: q.badge || '',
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
      user: publicView(userRow(db, uid), { self: true }), model, labels: FEATURE_LABELS, events, history,
      blocks: listBlocks(db, uid), reports: listReportsBy(db, uid), appointments, matchedCount: matchedIds.size,
    });
  });
  r.put('/me', (req, res) => {
    const { db } = req.app.locals.ctx;
    const b = req.body || {};
    updateProfile(db, req.user.id, { nickname: b.nickname, intro: b.intro, idealType: b.idealType, keywords: b.keywords, district: b.district });
    res.json({ user: publicView(userRow(db, req.user.id), { self: true }) });
  });
  r.put('/me/availability', (req, res) => {
    const { db } = req.app.locals.ctx;
    updateProfile(db, req.user.id, { availability: req.body?.pattern || {} });
    res.json({ availability: hydrateUser(userRow(db, req.user.id)).availability });
  });
  r.post('/me/photo', (req, res, next) => {
    const { db, uploadsDir } = req.app.locals.ctx;
    const dir = join(uploadsDir, 'profile');
    imageUploader(dir).single('photo')(req, res, (err) => {
      if (err) return next(err.code === 'LIMIT_FILE_SIZE' ? new HttpError(400, 'invalid_file', '5MB 이하 이미지만 올릴 수 있어요.') : err);
      if (!req.file) return next(new HttpError(400, 'invalid_file', '사진 파일을 골라 주세요.'));
      const old = req.user.photo_path;
      if (old && old.startsWith('/uploads/profile/')) {
        try { unlinkSync(join(dir, basename(old))); } catch { /* 이미 없음 */ }
      }
      const url = `/uploads/profile/${req.file.filename}`;
      setPhoto(db, req.user.id, url);
      res.json({ photoUrl: url });
    });
  });

  return r;
}
