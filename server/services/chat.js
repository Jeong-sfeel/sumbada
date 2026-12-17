// 매칭 대화
import { HttpError } from '../lib/http.js';
import { j, pj, dbEpoch } from '../db.js';
import { filterMessage } from './filter.js';
import { getMatchFor, partnerOf } from './matching.js';
import { enqueue, registerHandler } from './counterpart.js';
import { hydrateUser } from './features.js';
import { demoReply as fallbackReply } from '../ai/fallback.js';

const MAX = 500;

function requireMatch(db, matchId, userId) {
  const m = getMatchFor(db, matchId, userId);
  if (!m) throw new HttpError(403, 'not_participant', '이 대화방의 참여자가 아니에요.');
  return m;
}

export function toMessage(row) {
  return { id: row.id, match_id: row.match_id, sender_id: row.sender_id, body: row.body, filtered: Boolean(row.filtered), reasons: pj(row.reasons, []), read_at: row.read_at, created_at: row.created_at };
}

function insertMessage(db, matchId, senderId, body, filtered, now) {
  const r = db.prepare('insert into messages(match_id, sender_id, body, filtered, reasons, created_at) values (?,?,?,?,?,?)')
    .run(matchId, senderId, filtered.text, filtered.flagged ? 1 : 0, j(filtered.reasons), now);
  return toMessage(db.prepare('select * from messages where id=?').get(r.lastInsertRowid));
}

export function sendMessage(db, matchId, senderId, body, now = Date.now(), { delayMs = 3000 } = {}) {
  const m = requireMatch(db, matchId, senderId);
  const text = String(body ?? '').trim();
  const len = [...text].length;
  if (len < 1 || len > MAX) throw new HttpError(400, 'invalid_body', `메시지는 1~${MAX}자로 보내 주세요.`);
  const filtered = filterMessage(text);
  const message = insertMessage(db, matchId, senderId, text, filtered, now);
  const partnerId = partnerOf(m, senderId);
  if (db.prepare('select is_demo from users where id=?').get(partnerId)?.is_demo) {
    enqueue(db, 'reply', partnerId, senderId, matchId, now + delayMs);
  }
  return { message, filtered };
}

export function listMessages(db, matchId, userId, afterId = 0) {
  requireMatch(db, matchId, userId);
  const rows = db.prepare('select * from messages where match_id=? and id>? order by id').all(matchId, Number(afterId) || 0);
  db.prepare('update messages set read_at=? where match_id=? and sender_id!=? and read_at is null').run(Date.now(), matchId, userId);
  return rows.map(toMessage);
}

export function unreadCount(db, matchId, userId) {
  return db.prepare('select count(*) c from messages where match_id=? and sender_id!=? and read_at is null').get(matchId, userId).c;
}

export function lastMessage(db, matchId) {
  const row = db.prepare('select * from messages where match_id=? order by id desc limit 1').get(matchId);
  return row ? toMessage(row) : null;
}

// 데모 상대 답장: Claude 모드면 비동기로, 아니면 바로 기본 문장으로 답합니다.
registerHandler('reply', (db, row, now, ctx = {}) => {
  const persona = hydrateUser(db.prepare('select * from users where id=?').get(row.demo_id));
  if (!persona) return;
  const last = db.prepare('select body from messages where match_id=? and sender_id=? order by id desc limit 1').get(row.ref_id, row.target_id);
  const write = (text) => insertMessage(db, row.ref_id, row.demo_id, text, filterMessage(text), Date.now() > now ? Date.now() : now);
  const epoch = dbEpoch(db); // 답장을 기다리는 사이 백업 되돌리기가 확정되면 옛 대화방 번호로 쓰지 않는다 (조용히 버린다)
  const out = ctx.agent?.demoReply ? ctx.agent.demoReply(persona, last?.body || '') : fallbackReply(persona, last?.body || '');
  if (out && typeof out.then === 'function') {
    out.then((text) => { if (dbEpoch(db) === epoch) write(text); })
      .catch(() => {
        // 이 안의 쓰기는 기다리는 곳이 없으니, 실패해도 프로세스가 죽지 않게 감싼다.
        try {
          if (dbEpoch(db) === epoch) write(fallbackReply(persona, last?.body || ''));
        } catch (err) {
          console.error('[데모 상대] 답장 저장 실패:', err.message);
        }
      });
  } else {
    write(out || fallbackReply(persona, last?.body || ''));
  }
});
