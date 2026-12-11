// 매칭·대화·약속·피드백·신고·차단 API
import { Router } from 'express';
import { ah, HttpError, int } from '../lib/http.js';
import { requireUser } from '../auth/middleware.js';
import { tick } from './app.js';
import { listMatchIds, getMatchFor, partnerOf } from '../services/matching.js';
import { sendMessage, listMessages, unreadCount, lastMessage } from '../services/chat.js';
import { getAppointmentForMatch, proposeAppointment, confirmAppointment, markMet } from '../services/appointments.js';
import { submitFeedback } from '../services/feedback.js';
import { block, unblock, isBlocked, report } from '../services/safety.js';
import { publicView } from '../services/users.js';
import { hydrateUser } from '../services/features.js';

const userRow = (db, id) => db.prepare('select * from users where id=?').get(id);

function openMatch(db, matchId, userId) {
  const m = getMatchFor(db, int(matchId, { min: 1, field: 'matchId' }), userId);
  if (!m) throw new HttpError(404, 'match_not_found', '대화방을 찾을 수 없어요.');
  const partnerId = partnerOf(m, userId);
  if (isBlocked(db, userId, partnerId)) throw new HttpError(403, 'blocked', '차단된 상대와는 대화할 수 없어요.');
  return { m, partnerId };
}

export function matchRouter() {
  const r = Router();
  r.use(requireUser, tick);

  r.get('/matches', (req, res) => {
    const { db } = req.app.locals.ctx;
    const uid = req.user.id;
    const items = listMatchIds(db, uid)
      .filter((m) => !isBlocked(db, uid, partnerOf(m, uid)))
      .map((m) => ({
        id: m.id, createdAt: m.created_at, partner: publicView(userRow(db, partnerOf(m, uid)), { matched: true }),
        lastMessage: lastMessage(db, m.id), unread: unreadCount(db, m.id, uid), appointment: getAppointmentForMatch(db, m.id),
      }));
    res.json({ items });
  });

  r.get('/matches/:id', (req, res) => {
    const { db } = req.app.locals.ctx;
    const { m, partnerId } = openMatch(db, req.params.id, req.user.id);
    const partner = hydrateUser(userRow(db, partnerId));
    res.json({
      match: { id: m.id, createdAt: m.created_at }, partner: publicView(partner, { matched: true }),
      messages: listMessages(db, m.id, req.user.id), appointment: getAppointmentForMatch(db, m.id),
      myPattern: hydrateUser(userRow(db, req.user.id)).availability, partnerHasPattern: Object.keys(partner.availability).length > 0,
    });
  });

  r.get('/matches/:id/messages', (req, res) => {
    const { db } = req.app.locals.ctx;
    const { m } = openMatch(db, req.params.id, req.user.id);
    res.json({ items: listMessages(db, m.id, req.user.id, Number(req.query.after) || 0), appointment: getAppointmentForMatch(db, m.id) });
  });

  r.post('/matches/:id/messages', (req, res) => {
    const { db, now, delayMs } = req.app.locals.ctx;
    const { m } = openMatch(db, req.params.id, req.user.id);
    res.json(sendMessage(db, m.id, req.user.id, req.body?.body, now(), { delayMs }));
  });

  r.post('/matches/:id/coordinate', ah(async (req, res) => {
    const { db, agent, now, delayMs } = req.app.locals.ctx;
    const { m } = openMatch(db, req.params.id, req.user.id);
    const result = await agent.coordinate(m.id, req.user.id, now());
    let appointment = getAppointmentForMatch(db, m.id);
    if (result.proposal) {
      appointment = proposeAppointment(db, m.id, req.user.id, { ...result.proposal, reason: result.message }, now(), { delayMs });
    }
    res.json({ proposal: result.proposal, message: result.message, appointment, slots: result.slots, mode: result.mode });
  }));

  r.post('/appointments/:id/confirm', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    res.json({ appointment: confirmAppointment(db, int(req.params.id, { min: 1, field: 'id' }), req.user.id, now()) });
  });
  r.post('/appointments/:id/met', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    res.json({ appointment: markMet(db, int(req.params.id, { min: 1, field: 'id' }), req.user.id, now()) });
  });
  r.post('/appointments/:id/feedback', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const { before, after } = submitFeedback(db, int(req.params.id, { min: 1, field: 'id' }), req.user.id, req.body || {}, now());
    res.json({ ok: true, before, after });
  });

  r.post('/reports', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const b = req.body || {};
    const id = report(db, { reporterId: req.user.id, targetId: int(b.targetId, { min: 1, field: 'targetId' }), matchId: b.matchId || null, reason: b.reason, detail: b.detail || '' }, now());
    res.status(201).json({ id });
  });
  r.post('/blocks', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    block(db, req.user.id, int(req.body?.targetId, { min: 1, field: 'targetId' }), now());
    res.json({ ok: true });
  });
  r.delete('/blocks/:targetId', (req, res) => {
    unblock(req.app.locals.ctx.db, req.user.id, int(req.params.targetId, { min: 1, field: 'targetId' }));
    res.json({ ok: true });
  });

  return r;
}
