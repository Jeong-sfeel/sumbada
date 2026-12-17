// 연결 요금 (모의 결제): 매칭 뒤 두 사람이 각자 [연결하기]를 눌러야 대화방이 열리고, 그 순간 각자에게 모의 결제 한 줄이 남는다.
// 규칙은 이 파일에 모은다. 줄의 상태: waiting ─(둘 다 누름)→ connected (끝. 되돌아가지 않는다)
//                               waiting ─(마감 지남)→ expired (두 사람의 누름·견적을 지운다)
//                               expired ─(어느 한쪽이 다시 누름)→ waiting (회차 +1, 새 마감, 누른 사람의 누름만 기록)
// 연결 줄이 없는 매칭은 열린 대화방이다 (요금이 꺼져 있을 때 생긴 매칭, 이 기능 이전의 매칭).
// 상대의 누름·누름 수·견적, 회차 번호, 내가 누르지 않은 회차의 마감은 어떤 응답에도 싣지 않는다 (connectionView 가 내보내는 값이 전부다).
import { HttpError } from '../lib/http.js';
import { tx } from '../db.js';
import { getSetting } from './settings.js';
import { partnerOf } from './matching.js';

const DAY = 86400000;
export const BASE_REQUIRED_MESSAGE = '화면을 새로 고친 뒤 다시 눌러 주세요.';
export const CONNECTION_CHANGED_MESSAGE = '그 사이 연결 상태나 요금이 바뀌었어요. 다시 확인해 주세요.';
// 가상 상대와의 매칭은 회원 혼자 누르면 연결되므로 '두 분 모두' 를 말하지 않는다.
export const CONNECTION_REQUIRED_MESSAGE = '아직 연결되지 않은 대화방이에요.';
// 누르기에서 상대(또는 나)가 이용 중이 아닐 때. 약속 길의 member_inactive 와 같은 코드이고 문장만 이 동작에 맞춘다.
export const MEMBER_INACTIVE_MESSAGE = '이용이 정지된 회원이 있어 연결할 수 없어요.';

const rowOf = (db, matchId) => db.prepare('select * from connections where match_id=?').get(matchId) || null;
const sideOf = (match, userId) => (match.user_a === userId ? 'a' : 'b');
const isDemo = (db, userId) => Boolean(db.prepare('select is_demo from users where id=?').get(userId)?.is_demo);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * 마감 적용: waiting 이고 now >= deadline_at 인 줄을 모두 expired 로 바꾸고 두 사람의 누름·견적을 지운다.
 * 따로 도는 작업이 없으므로 줄을 읽는 모든 함수가 먼저 부른다 (트랜잭션 안에서). 한 줄만이 아니라 지난 줄 전체를 닫는다:
 * 견적(quoteFor)은 '다른 waiting 줄에 무료로 눌러 둔 수'를 세므로, 아무도 읽지 않은 다른 매칭의 지난 줄이 무료를 계속 잡고 있으면 안 된다.
 * 이 파일 밖에서 줄 상태를 세는 곳(통계 등)도 먼저 이것을 부른다.
 */
export function expireDue(db, now) {
  db.prepare(`update connections set status='expired', a_pressed_at=null, a_quote_kind=null, a_quote_amount=null,
    b_pressed_at=null, b_quote_kind=null, b_quote_amount=null where status='waiting' and deadline_at <= ?`).run(now);
}

/** 요금 설정이 켜져 있을 때만 waiting 줄을 만든다 (회차 1, 마감 = now + 기다리는 기간). 꺼져 있으면 아무것도 하지 않는다. 매칭을 만드는 트랜잭션 안에서 부른다. */
export function openConnectionFor(db, matchId, now) {
  if (getSetting(db, 'connection_fee_enabled') !== true) return;
  const deadline = now + getSetting(db, 'connection_wait_days') * DAY;
  db.prepare("insert into connections(match_id, status, round, deadline_at, created_at) values (?, 'waiting', 1, ?, ?)").run(matchId, deadline, now);
}

/**
 * 회원 U 가 이 매칭에서 지금 누르면 낼 금액. 쓴 무료 = U 의 장부에서 free 줄 수 + U 가 다른 waiting 줄에 free 로 눌러 둔 수.
 * 그 수가 connection_free_count 보다 작으면 { free, 0 }, 아니면 { paid, connection_fee_amount }.
 * 마감은 적용하지 않는다: 이 파일의 다른 함수들은 마감을 적용한 뒤에 부른다.
 */
export function quoteFor(db, userId, matchId) {
  const ledger = db.prepare("select count(*) c from connection_payments where user_id=? and kind='free'").get(userId).c;
  const reserved = db.prepare(`select count(*) c from connections c join matches m on m.id = c.match_id
    where c.status='waiting' and c.match_id != ? and (
      (m.user_a = ? and c.a_pressed_at is not null and c.a_quote_kind='free') or
      (m.user_b = ? and c.b_pressed_at is not null and c.b_quote_kind='free'))`).get(matchId, userId, userId).c;
  if (ledger + reserved < getSetting(db, 'connection_free_count')) return { kind: 'free', amount: 0 };
  return { kind: 'paid', amount: getSetting(db, 'connection_fee_amount') };
}

/**
 * 줄 하나를 회원 U 에게 보이는 모양으로. 줄이 connected 면 connected, waiting 이고 회차 1 이면 waiting,
 * waiting 이고 회차 2 이상이면 U 가 이번 회차에 눌렀을 때만 waiting (아니면 expired: 상대가 다시 열었어도 U 에게는 계속 닫힘), expired 면 expired.
 * pressSeq 는 보이는 상태가 waiting 이고 U 가 눌렀을 때만 U 쪽 누름 수(<쪽>_press_seq)이고, 그 밖에는 null 이다 (취소의 기준값. 상대의 누름 수는 싣지 않는다).
 */
function viewOf(db, match, row, userId) {
  const me = sideOf(match, userId);
  const pressed = row[`${me}_pressed_at`] !== null && row[`${me}_pressed_at`] !== undefined;
  const trial = isDemo(db, partnerOf(match, userId));
  if (row.status === 'connected') {
    const p = db.prepare('select kind, amount from connection_payments where match_id=? and user_id=?').get(match.id, userId);
    return { status: 'connected', deadlineAt: null, pressed, pressSeq: null, quote: null, payment: p ? { kind: p.kind, amount: p.amount } : null, trial };
  }
  if (row.status === 'waiting' && (row.round === 1 || pressed)) {
    const quote = pressed ? { kind: row[`${me}_quote_kind`], amount: row[`${me}_quote_amount`] } : quoteFor(db, userId, match.id);
    return { status: 'waiting', deadlineAt: row.deadline_at, pressed, pressSeq: pressed ? row[`${me}_press_seq`] : null, quote, payment: null, trial };
  }
  return { status: 'expired', deadlineAt: null, pressed: false, pressSeq: null, quote: quoteFor(db, userId, match.id), payment: null, trial };
}

/** 회원 U 에게 보이는 연결 상태. 줄이 없으면 null (열린 대화방). 마감을 적용하는 쓰기를 하므로 트랜잭션 안에서 돈다. */
export function connectionView(db, match, userId, now) {
  return tx(db, () => {
    expireDue(db, now);
    const row = rowOf(db, match.id);
    return row ? viewOf(db, match, row, userId) : null;
  });
}

function changed(view) {
  const err = new HttpError(409, 'connection_changed', CONNECTION_CHANGED_MESSAGE);
  err.connection = view;
  return err;
}

/**
 * 누르기. base = 화면이 읽어 온 '나에게 보이는 상태' { status, pressed, quote: { kind, amount } } (다른 열쇠는 보지 않는다).
 * 한 트랜잭션에서 마감 적용 → 지금 보이는 상태 계산 → base 와 비교 (하나라도 다르거나, 이미 눌렀거나, 이미 연결됐거나, 줄이 없으면 409) →
 * 두 사람이 이용 중인지 (아니면 403 member_inactive) → 누름과 견적 기록. 상대의 살아 있는 누름이 있으면 같은 트랜잭션에서 connected + 장부.
 * 거절은 트랜잭션을 확정한 뒤에 던진다: 그 사이 적용한 마감(expired)은 거절돼도 남는다.
 */
export function pressConnect(db, match, userId, base, now) {
  if (!isObject(base) || !Object.hasOwn(base, 'status') || !Object.hasOwn(base, 'pressed') || !isObject(base.quote)
    || !Object.hasOwn(base.quote, 'kind') || !Object.hasOwn(base.quote, 'amount')) {
    throw new HttpError(400, 'base_required', BASE_REQUIRED_MESSAGE);
  }
  const out = tx(db, () => {
    expireDue(db, now);
    const row = rowOf(db, match.id);
    const view = row ? viewOf(db, match, row, userId) : null;
    if (!view || view.status === 'connected' || view.pressed
      || base.status !== view.status || base.pressed !== view.pressed || base.quote.kind !== view.quote.kind || base.quote.amount !== view.quote.amount) {
      return { refuse: changed(view) };
    }
    const active = db.prepare("select count(*) c from users where id in (?,?) and status='active'").get(match.user_a, match.user_b).c;
    if (active !== 2) return { refuse: new HttpError(403, 'member_inactive', MEMBER_INACTIVE_MESSAGE) };
    const me = sideOf(match, userId);
    const other = me === 'a' ? 'b' : 'a';
    const partnerId = partnerOf(match, userId);
    const partnerLive = row.status === 'waiting' && row[`${other}_pressed_at`] !== null;
    // 나에게 닫힘으로 보이는데 상대의 살아 있는 누름이 없으면 다시 열기다: 회차 +1, 새 마감 (줄이 실제 expired 인 경우와,
    // 다시 연 사람이 취소해 회차 2 이상의 waiting 줄에 아무 누름도 없는 경우. 뒤의 경우 옛 마감을 물려받으면 상대가 다시 열었던 것이 드러난다).
    if (view.status === 'expired' && !partnerLive) {
      db.prepare(`update connections set status='waiting', round=round+1, deadline_at=?, a_pressed_at=null, a_quote_kind=null, a_quote_amount=null,
        b_pressed_at=null, b_quote_kind=null, b_quote_amount=null where match_id=?`).run(now + getSetting(db, 'connection_wait_days') * DAY, match.id);
    }
    // 누름을 기록하면 그쪽 누름 수가 1 오른다 (위의 다시 열기는 누름 수를 건드리지 않는다).
    db.prepare(`update connections set ${me}_pressed_at=?, ${me}_quote_kind=?, ${me}_quote_amount=?, ${me}_press_seq=${me}_press_seq+1 where match_id=?`).run(now, view.quote.kind, view.quote.amount, match.id);
    // 상대가 가상 프로필이면 상대의 누름도 기록해 바로 연결된다 (가상 프로필 쪽 견적은 없다. 누름 수는 같은 규칙으로 오른다).
    const partnerDemo = isDemo(db, partnerId);
    if (partnerDemo) db.prepare(`update connections set ${other}_pressed_at=?, ${other}_press_seq=${other}_press_seq+1 where match_id=?`).run(now, match.id);
    const after = rowOf(db, match.id);
    if (after.a_pressed_at !== null && after.b_pressed_at !== null) {
      db.prepare("update connections set status='connected', connected_at=? where match_id=?").run(now, match.id);
      // 장부: 각자 기록된 견적대로 사람마다 한 줄 (UNIQUE(match_id, user_id)). 가상 프로필 쪽 줄은 쓰지 않고, 실제 회원 줄은 상대가 가상 프로필이면 trial=1.
      const insert = db.prepare('insert into connection_payments(match_id, user_id, kind, amount, trial, mock, created_at) values (?,?,?,?,?,1,?)');
      for (const side of ['a', 'b']) {
        const uid = side === 'a' ? match.user_a : match.user_b;
        if (isDemo(db, uid)) continue;
        const trial = isDemo(db, side === 'a' ? match.user_b : match.user_a) ? 1 : 0;
        insert.run(match.id, uid, after[`${side}_quote_kind`], after[`${side}_quote_amount`], trial, now);
      }
    }
    return { view: viewOf(db, match, rowOf(db, match.id), userId) };
  });
  if (out.refuse) throw out.refuse;
  return out.view;
}

/**
 * 취소. base = 화면이 읽어 온 { status, pressed, pressSeq } (다른 열쇠는 보지 않는다). 보이는 상태가 waiting 이고 내가 눌러 둔 때만 내 누름·견적을 지운다.
 * 셋 가운데 하나라도 지금 보이는 값과 다르면 (=== 비교) 409 (연결된 뒤에는 취소가 없다). 누름 수는 다시 누를 때마다 오르고 취소로 내려가지 않으므로,
 * 다른 탭에서 취소하고 다시 누른 새 신청은 옛 화면의 취소가 지우지 못한다. 누름 수는 지우지 않는다. 백업을 되돌리면 누름 수는 백업에 든 값이 된다.
 */
export function cancelConnect(db, match, userId, base, now) {
  if (!isObject(base) || !Object.hasOwn(base, 'status') || !Object.hasOwn(base, 'pressed') || !Object.hasOwn(base, 'pressSeq')) {
    throw new HttpError(400, 'base_required', BASE_REQUIRED_MESSAGE);
  }
  const out = tx(db, () => {
    expireDue(db, now);
    const row = rowOf(db, match.id);
    const view = row ? viewOf(db, match, row, userId) : null;
    if (!view || view.status !== 'waiting' || !view.pressed || base.status !== view.status || base.pressed !== view.pressed || base.pressSeq !== view.pressSeq) {
      return { refuse: changed(view) };
    }
    const me = sideOf(match, userId);
    db.prepare(`update connections set ${me}_pressed_at=null, ${me}_quote_kind=null, ${me}_quote_amount=null where match_id=?`).run(match.id);
    return { view: viewOf(db, match, rowOf(db, match.id), userId) };
  });
  if (out.refuse) throw out.refuse;
  return out.view;
}

/** 관문: 연결 줄이 있고 (마감 적용 뒤) connected 가 아니면 403 connection_required. 줄이 없으면 통과 (열린 대화방). 마감 적용은 거절돼도 남는다. */
export function assertConnected(db, matchId, now) {
  const status = tx(db, () => {
    expireDue(db, now);
    return rowOf(db, matchId)?.status ?? null;
  });
  if (status !== null && status !== 'connected') throw new HttpError(403, 'connection_required', CONNECTION_REQUIRED_MESSAGE);
}

/** 약속의 매칭으로 같은 관문 검사. 약속이 없으면 아무것도 하지 않는다 (뒤의 서비스가 자기 404 를 낸다). */
export function assertAppointmentConnected(db, apptId, now) {
  const appt = db.prepare('select match_id from appointments where id=?').get(apptId);
  if (!appt) return;
  assertConnected(db, appt.match_id, now);
}

/** 요금을 끌 때 (설정 저장과 같은 트랜잭션에서): connected 가 아닌 모든 줄을 connected 로 (장부 줄 없음 = 요금 없이 열림). 바꾼 줄 수를 돌려준다. */
export function openAllOnFeeOff(db, now) {
  return Number(db.prepare("update connections set status='connected', connected_at=? where status != 'connected'").run(now).changes);
}

/**
 * 규칙 "요금이 꺼져 있으면 연결 전인 줄이 없다": 지금 설정에서 요금이 켜져 있지 않으면 openAllOnFeeOff 로 줄을 열고 연 줄 수를, 켜져 있으면 0 을 돌려준다.
 * 설정을 바꾸는 길 (관리자 설정 저장, 백업 되돌리기) 이 설정을 쓴 뒤 같은 트랜잭션 안에서 부른다.
 */
export function enforceFeeOffRule(db, now) {
  return getSetting(db, 'connection_fee_enabled') === true ? 0 : openAllOnFeeOff(db, now);
}

/**
 * 홈페이지의 요금 안내에 쓰는 값: 연결 요금이 꺼져 있으면 null, 켜져 있으면 { amount, freeCount, waitDays, demoMode } (설정값).
 * GET /api/site 의 응답 (게시본·미리보기) 과 서버가 미리 그리는 첫 화면 (pages.js) 이 함께 쓴다.
 */
export function pricingOf(db) {
  if (getSetting(db, 'connection_fee_enabled') !== true) return null;
  return { amount: getSetting(db, 'connection_fee_amount'), freeCount: getSetting(db, 'connection_free_count'), waitDays: getSetting(db, 'connection_wait_days'), demoMode: getSetting(db, 'demo_mode') };
}

/** 내 연결 내역 (모의 결제 장부의 내 줄), 최신순. */
export function listPayments(db, userId) {
  return db.prepare(`select p.id, p.match_id, p.kind, p.amount, p.trial, p.created_at, u.nickname
    from connection_payments p join matches m on m.id = p.match_id
    join users u on u.id = (case when m.user_a = p.user_id then m.user_b else m.user_a end)
    where p.user_id = ? order by p.created_at desc, p.id desc`).all(userId)
    .map((r) => ({ id: r.id, matchId: r.match_id, partnerNickname: r.nickname, kind: r.kind, amount: r.amount, trial: Boolean(r.trial), createdAt: r.created_at }));
}
