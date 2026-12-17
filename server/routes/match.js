// 매칭·대화·약속·피드백·신고·차단 API
import { Router } from 'express';
import { ah, HttpError, int } from '../lib/http.js';
import { requireUser, recheckUserOf } from '../auth/middleware.js';
import { dbEpoch, assertDbEpoch } from '../db.js';
import { tick } from './app.js';
import { listMatchIds, getMatchFor, partnerOf } from '../services/matching.js';
import { sendMessage, listMessages, unreadCount, lastMessage } from '../services/chat.js';
import { getAppointmentForMatch, proposeAppointment, confirmAppointment, markMet } from '../services/appointments.js';
import { submitFeedback } from '../services/feedback.js';
import { block, unblock, isBlocked, report } from '../services/safety.js';
import { publicView } from '../services/users.js';
import { hydrateUser } from '../services/features.js';
import { connectionView, pressConnect, cancelConnect, assertConnected, assertAppointmentConnected, listPayments } from '../services/connections.js';

const userRow = (db, id) => db.prepare('select * from users where id=?').get(id);

function openMatch(db, matchId, userId) {
  const m = getMatchFor(db, int(matchId, { min: 1, field: 'matchId' }), userId);
  if (!m) throw new HttpError(404, 'match_not_found', '대화방을 찾을 수 없어요.');
  const partnerId = partnerOf(m, userId);
  if (isBlocked(db, userId, partnerId)) throw new HttpError(403, 'blocked', '차단된 상대와는 대화할 수 없어요.');
  return { m, partnerId };
}

/** 대화방 안의 것(메시지 읽기·쓰기, 조율)을 여는 길: openMatch (없음 404, 차단 403) + 연결 관문 (연결 줄이 있고 연결 전이면 403 connection_required). */
function openRoom(db, matchId, userId, now) {
  const opened = openMatch(db, matchId, userId);
  assertConnected(db, opened.m.id, now);
  return opened;
}

/** 연결 줄이 있고 아직 연결되지 않았으면 (요금을 내기 전) 대화방 안의 것(메시지·약속)을 응답에 싣지 않는다. */
const isLocked = (connection) => connection !== null && connection.status !== 'connected';

/** 누르기·취소: 409 connection_changed 는 지금 상태(connection)를 본문에 실어 직접 응답한다 (화면이 서버의 지금 상태로 다시 그린다). 그 밖의 오류는 그대로 넘긴다. */
function replyConnection(res, run) {
  let connection;
  try {
    connection = run();
  } catch (err) {
    if (err instanceof HttpError && err.code === 'connection_changed') return res.status(409).json({ error: err.code, message: err.message, connection: err.connection ?? null });
    throw err;
  }
  return res.json({ connection });
}

export function matchRouter() {
  const r = Router();
  r.use(requireUser, tick);

  r.get('/matches', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const uid = req.user.id;
    const at = now();
    const items = listMatchIds(db, uid)
      .filter((m) => !isBlocked(db, uid, partnerOf(m, uid)))
      .map((m) => {
        const connection = connectionView(db, m, uid, at);
        const locked = isLocked(connection);
        return {
          id: m.id, createdAt: m.created_at, partner: publicView(userRow(db, partnerOf(m, uid)), { matched: true }), connection,
          lastMessage: locked ? null : lastMessage(db, m.id), unread: locked ? 0 : unreadCount(db, m.id, uid), appointment: locked ? null : getAppointmentForMatch(db, m.id),
        };
      });
    res.json({ items });
  });

  r.get('/matches/:id', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const { m, partnerId } = openMatch(db, req.params.id, req.user.id);
    const partner = hydrateUser(userRow(db, partnerId));
    const connection = connectionView(db, m, req.user.id, now());
    const locked = isLocked(connection);
    res.json({
      match: { id: m.id, createdAt: m.created_at }, partner: publicView(partner, { matched: true }), connection,
      messages: locked ? [] : listMessages(db, m.id, req.user.id), appointment: locked ? null : getAppointmentForMatch(db, m.id),
      myPattern: hydrateUser(userRow(db, req.user.id)).availability, partnerHasPattern: Object.keys(partner.availability).length > 0,
    });
  });

  // 연결하기·연결 취소 (기다림 없는 동기 코드: openMatch 와 서비스의 거래 사이에 다른 요청이 끼어들지 않는다)
  r.post('/matches/:id/connect', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const { m } = openMatch(db, req.params.id, req.user.id);
    replyConnection(res, () => pressConnect(db, m, req.user.id, req.body?.base, now()));
  });
  r.delete('/matches/:id/connect', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const { m } = openMatch(db, req.params.id, req.user.id);
    replyConnection(res, () => cancelConnect(db, m, req.user.id, req.body?.base, now()));
  });
  r.get('/me/payments', (req, res) => {
    res.json({ items: listPayments(req.app.locals.ctx.db, req.user.id) });
  });

  r.get('/matches/:id/messages', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const { m } = openRoom(db, req.params.id, req.user.id, now());
    res.json({ items: listMessages(db, m.id, req.user.id, Number(req.query.after) || 0), appointment: getAppointmentForMatch(db, m.id) });
  });

  r.post('/matches/:id/messages', (req, res) => {
    const { db, now, delayMs } = req.app.locals.ctx;
    const { m } = openRoom(db, req.params.id, req.user.id, now());
    res.json(sendMessage(db, m.id, req.user.id, req.body?.body, now(), { delayMs }));
  });

  r.post('/matches/:id/coordinate', ah(async (req, res) => {
    const { db, agent, now, delayMs } = req.app.locals.ctx;
    // 연결 관문은 기다림 앞에서 본다. 기다림 뒤에 다시 보지 않는 까닭: connected 가 된 줄을 되돌리는 쓰기가 없고 (connected 는 끝 상태),
    // 줄이 없던 매칭에 줄이 새로 생기는 길도 없다 (줄은 매칭을 처음 만들 때만 생긴다). 회원 포함 백업 되돌리기는 아래 assertDbEpoch 가 막는다.
    const { m } = openRoom(db, req.params.id, req.user.id, now());
    const epoch = dbEpoch(db);
    const result = await agent.coordinate(m.id, req.user.id, now(), { epoch }); // 도구가 DB 를 읽기 직전마다 이 번호를 확인한다
    assertDbEpoch(db, epoch); // 기다리는 사이 백업 되돌리기가 확정됐으면 대화방·회원 번호를 믿을 수 없다
    recheckUserOf(req); // 기다리는 사이 로그아웃·정지됐으면 약속을 제안하지 않는다 (아래 읽기·쓰기까지 기다림 없음)
    let appointment = getAppointmentForMatch(db, m.id);
    if (result.proposal) {
      // 조율이 끝난 뒤 저장하기 직전에 시간·장소가 그대로인지 다시 확인한다 (그 사이 가능 시간이나 장소가 바뀌었으면 409 coordinate_changed, 저장 안 함).
      appointment = proposeAppointment(db, m.id, req.user.id, { ...result.proposal, reason: result.message }, now(), { delayMs, recheck: { venue: result.venueCheck ?? null } });
    }
    res.json({ proposal: result.proposal, message: result.message, appointment, slots: result.slots, mode: result.mode });
  }));

  // 약속 길은 서비스를 부르기 전에 그 약속의 매칭으로 연결 관문을 본다 (약속이 없으면 서비스가 404 를 낸다).
  r.post('/appointments/:id/confirm', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    assertAppointmentConnected(db, id, now());
    res.json({ appointment: confirmAppointment(db, id, req.user.id, now()) });
  });
  r.post('/appointments/:id/met', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    assertAppointmentConnected(db, id, now());
    res.json({ appointment: markMet(db, id, req.user.id, now()) });
  });
  r.post('/appointments/:id/feedback', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    assertAppointmentConnected(db, id, now());
    const { before, after } = submitFeedback(db, id, req.user.id, req.body || {}, now());
    res.json({ ok: true, before, after });
  });

  r.post('/reports', (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const b = req.body || {};
    // 8차-b R3: 신고는 대화방에서만 한다 (회원 화면이 신고를 보내는 곳은 대화방 화면 하나). 대화방 없이 아무 회원이나 신고하는 길은 없다.
    if (b.matchId === undefined || b.matchId === null || b.matchId === '') throw new HttpError(400, 'match_required', '신고는 대화방에서만 할 수 있어요.');
    const id = report(db, { reporterId: req.user.id, targetId: int(b.targetId, { min: 1, field: 'targetId' }), matchId: b.matchId, reason: b.reason, detail: b.detail || '' }, now());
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
