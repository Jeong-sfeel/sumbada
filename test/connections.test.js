// 연결 요금 (모의 결제): 연결 줄의 상태·견적·누르기·취소·마감·관문·요금 끄기·내역·설정 값 검사 (DB 를 직접 다루는 시험)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, makeUser, enableFee, FIXED_NOW } from './helpers.js';
import { createMatch, findMatch } from '../server/services/matching.js';
import { sendInterest } from '../server/services/recommend.js';
import { getSetting, setSetting, validateSettingsPatch } from '../server/services/settings.js';
import {
  connectionView, quoteFor, pressConnect, cancelConnect, assertConnected, assertAppointmentConnected, openAllOnFeeOff, listPayments,
} from '../server/services/connections.js';

const DAY = 86400000;
const T0 = FIXED_NOW;
const BASE_REQUIRED = '화면을 새로 고친 뒤 다시 눌러 주세요.';
const CHANGED = '그 사이 연결 상태나 요금이 바뀌었어요. 다시 확인해 주세요.';
const REQUIRED = '아직 연결되지 않은 대화방이에요.';
const F = { gender: 'F', seeking: 'M' };

const matchOf = (db, a, b) => findMatch(db, a, b);
const rowOf = (db, matchId) => ({ ...db.prepare('select * from connections where match_id=?').get(matchId) });
const sideOf = (db, matchId, userId) => (db.prepare('select user_a from matches where id=?').get(matchId).user_a === userId ? 'a' : 'b');
const pressTimeOf = (db, matchId, userId) => rowOf(db, matchId)[`${sideOf(db, matchId, userId)}_pressed_at`];
const seqOf = (db, matchId, userId) => rowOf(db, matchId)[`${sideOf(db, matchId, userId)}_press_seq`];
const payments = (db) => db.prepare('select match_id, user_id, kind, amount, trial, mock from connection_payments order by user_id, id').all().map((r) => ({ ...r }));
const baseOf = (v) => ({ status: v.status, pressed: v.pressed, quote: v.quote });
/** 취소의 기준값: 화면이 읽어 온 상태의 status·pressed·pressSeq. */
const cancelBaseOf = (v) => ({ status: v.status, pressed: v.pressed, pressSeq: v.pressSeq });
/** 화면이 하는 대로: 지금 보이는 상태를 읽어 그 값을 base 로 함께 보내 누른다. */
const press = (db, m, userId, now) => pressConnect(db, m, userId, baseOf(connectionView(db, m, userId, now)), now);
const errIs = (status, code, message) => (e) => e.status === status && e.code === code && (message === undefined || e.message === message);
const suspend = (db, id) => db.prepare("update users set status='suspended' where id=?").run(id);

test('fee off: a new match has no connection row, its view is null and the gate lets it through', () => {
  const db = makeDb();
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  assert.equal(db.prepare('select count(*) c from connections').get().c, 0);
  assert.equal(connectionView(db, matchOf(db, a, b), a, T0), null);
  assert.doesNotThrow(() => assertConnected(db, id, T0));
});

test('fee on: waiting until both press; one press writes no payment; the second press connects with one payment row per member', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  const m = matchOf(db, a, b);
  assert.deepEqual(connectionView(db, m, a, T0), { status: 'waiting', deadlineAt: T0 + 3 * DAY, pressed: false, pressSeq: null, quote: { kind: 'free', amount: 0 }, payment: null, trial: false });
  assert.equal(rowOf(db, id).round, 1);
  const afterA = press(db, m, a, T0 + 1);
  assert.equal(afterA.status, 'waiting');
  assert.equal(afterA.pressed, true);
  assert.deepEqual(payments(db), []);
  assert.throws(() => assertConnected(db, id, T0 + 1), errIs(403, 'connection_required', REQUIRED));
  const afterB = press(db, m, b, T0 + 2);
  assert.equal(afterB.status, 'connected');
  assert.deepEqual(afterB.payment, { kind: 'free', amount: 0 });
  assert.equal(afterB.quote, null);
  assert.deepEqual(payments(db), [
    { match_id: id, user_id: a, kind: 'free', amount: 0, trial: 0, mock: 1 },
    { match_id: id, user_id: b, kind: 'free', amount: 0, trial: 0, mock: 1 },
  ]);
  assert.equal(rowOf(db, id).status, 'connected');
  assert.equal(rowOf(db, id).connected_at, T0 + 2);
  assert.doesNotThrow(() => assertConnected(db, id, T0 + 2));
  assert.deepEqual(connectionView(db, m, a, T0 + 3).payment, { kind: 'free', amount: 0 });
});

test('the deadline is real time: a member who moved the demo day forward and matches through sendInterest still gets now + 3 days', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db, { demo_day_offset: 5 }); const b = makeUser(db, F);
  db.prepare("insert into decisions(from_id, to_id, kind, day_key, created_at) values (?,?,'accept','2026-11-20',?)").run(b, a, T0);
  const { matchId } = sendInterest(db, a, b, T0, { delayMs: 0 });
  assert.equal(matchId, matchOf(db, a, b).id);
  assert.equal(rowOf(db, matchId).deadline_at, T0 + 3 * DAY);
});

test('second connection is paid at the configured amount', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F); const c = makeUser(db, F);
  createMatch(db, a, b, T0);
  press(db, matchOf(db, a, b), a, T0); press(db, matchOf(db, a, b), b, T0);
  const id2 = createMatch(db, a, c, T0 + 1);
  const m2 = matchOf(db, a, c);
  assert.deepEqual(connectionView(db, m2, a, T0 + 1).quote, { kind: 'paid', amount: 4900 });
  assert.deepEqual(quoteFor(db, a, id2), { kind: 'paid', amount: 4900 });
  press(db, m2, a, T0 + 2); press(db, m2, c, T0 + 3);
  assert.deepEqual(payments(db).filter((p) => p.match_id === id2), [
    { match_id: id2, user_id: a, kind: 'paid', amount: 4900, trial: 0, mock: 1 },
    { match_id: id2, user_id: c, kind: 'free', amount: 0, trial: 0, mock: 1 },
  ]);
});

test('free is reserved at press: two waiting matches cannot both be free; cancelling the press releases it', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F); const c = makeUser(db, F);
  createMatch(db, a, b, T0); createMatch(db, a, c, T0);
  const m1 = matchOf(db, a, b); const m2 = matchOf(db, a, c);
  assert.deepEqual(press(db, m1, a, T0).quote, { kind: 'free', amount: 0 });
  assert.deepEqual(connectionView(db, m2, a, T0).quote, { kind: 'paid', amount: 4900 });
  assert.equal(cancelConnect(db, m1, a, { status: 'waiting', pressed: true, pressSeq: 1 }, T0 + 1).pressed, false);
  assert.deepEqual(connectionView(db, m2, a, T0 + 1).quote, { kind: 'free', amount: 0 });
});

test('a free press on a match whose deadline passed (and that nobody read since) no longer holds the free quote for another match', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F); const c = makeUser(db, F);
  const id1 = createMatch(db, a, b, T0);
  createMatch(db, a, c, T0 + 2 * DAY); // 이 줄의 마감은 T0 + 5일
  press(db, matchOf(db, a, b), a, T0);
  assert.deepEqual(connectionView(db, matchOf(db, a, c), a, T0 + 2 * DAY).quote, { kind: 'paid', amount: 4900 }, 'still held before the deadline');
  // 매칭 1 은 읽지 않은 채 마감이 지난다
  assert.deepEqual(connectionView(db, matchOf(db, a, c), a, T0 + 3 * DAY).quote, { kind: 'free', amount: 0 });
  assert.equal(rowOf(db, id1).status, 'expired');
});

test('the recorded quote is charged even if the admin changes the amount later', () => {
  const db = makeDb(); enableFee(db, { connection_free_count: 0 });
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  const m = matchOf(db, a, b);
  assert.deepEqual(press(db, m, a, T0).quote, { kind: 'paid', amount: 4900 });
  setSetting(db, 'connection_fee_amount', 9900);
  assert.deepEqual(connectionView(db, m, a, T0 + 1).quote, { kind: 'paid', amount: 4900 }, 'my recorded quote stays');
  assert.deepEqual(connectionView(db, m, b, T0 + 1).quote, { kind: 'paid', amount: 9900 }, 'the partner who has not pressed sees the new amount');
  press(db, m, b, T0 + 2);
  assert.deepEqual(payments(db), [
    { match_id: id, user_id: a, kind: 'paid', amount: 4900, trial: 0, mock: 1 },
    { match_id: id, user_id: b, kind: 'paid', amount: 9900, trial: 0, mock: 1 },
  ]);
});

test('stale base is refused: the amount changed before pressing → 409 connection_changed with the current view attached, and no press is recorded', () => {
  const db = makeDb(); enableFee(db, { connection_free_count: 0 });
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  const m = matchOf(db, a, b);
  const base = baseOf(connectionView(db, m, a, T0));
  assert.deepEqual(base.quote, { kind: 'paid', amount: 4900 });
  setSetting(db, 'connection_fee_amount', 3900);
  assert.throws(() => pressConnect(db, m, a, base, T0 + 1), (e) => errIs(409, 'connection_changed', CHANGED)(e)
    && e.connection.quote.amount === 3900 && e.connection.pressed === false && e.connection.status === 'waiting');
  assert.equal(pressTimeOf(db, id, a), null);
});

test('base is required: a press base without status, pressed, quote.kind or quote.amount, or a cancel base without status, pressed or pressSeq, is 400 base_required and writes nothing; extra keys are ignored', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  const m = matchOf(db, a, b);
  const full = baseOf(connectionView(db, m, a, T0));
  for (const bad of [undefined, null, [], 'x', {}, { status: 'waiting', pressed: false }, { ...full, quote: null }, { ...full, quote: { kind: 'free' } }, { pressed: false, quote: full.quote }, { status: 'waiting', quote: full.quote }]) {
    assert.throws(() => pressConnect(db, m, a, bad, T0), errIs(400, 'base_required', BASE_REQUIRED), JSON.stringify(bad));
  }
  for (const bad of [undefined, {}, { status: 'waiting' }, { pressed: true }, { status: 'waiting', pressed: true }, { status: 'waiting', pressSeq: null }]) {
    assert.throws(() => cancelConnect(db, m, a, bad, T0), errIs(400, 'base_required', BASE_REQUIRED), JSON.stringify(bad));
  }
  assert.equal(pressTimeOf(db, id, a), null);
  assert.equal(pressConnect(db, m, a, { ...full, extra: 1, quote: { ...full.quote, note: 'x' } }, T0).pressed, true);
});

test('pressing twice is refused with 409 (with the old base pressed=false, and with a base that says pressed=true) and writes no payment', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  const m = matchOf(db, a, b);
  const base = baseOf(connectionView(db, m, a, T0));
  pressConnect(db, m, a, base, T0);
  assert.throws(() => pressConnect(db, m, a, base, T0 + 1), errIs(409, 'connection_changed', CHANGED));
  assert.throws(() => press(db, m, a, T0 + 1), errIs(409, 'connection_changed', CHANGED));
  assert.equal(pressTimeOf(db, id, a), T0, 'the first press time is kept');
  assert.equal(seqOf(db, id, a), 1, 'the refused presses do not count');
  assert.deepEqual(payments(db), []);
});

test('cancel: only while waiting with my press; otherwise 409, and after connecting it is refused and the payments stay', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  const m = matchOf(db, a, b);
  assert.throws(() => cancelConnect(db, m, a, { status: 'waiting', pressed: false, pressSeq: null }, T0), errIs(409, 'connection_changed', CHANGED), 'not pressed yet');
  press(db, m, a, T0);
  assert.equal(cancelConnect(db, m, a, { status: 'waiting', pressed: true, pressSeq: 1 }, T0 + 1).pressed, false);
  assert.equal(pressTimeOf(db, id, a), null);
  assert.equal(rowOf(db, id).a_quote_kind, null);
  assert.throws(() => cancelConnect(db, m, a, { status: 'waiting', pressed: true, pressSeq: 1 }, T0 + 2), errIs(409, 'connection_changed', CHANGED), 'already cancelled');
  press(db, m, a, T0 + 3); press(db, m, b, T0 + 4);
  assert.throws(() => cancelConnect(db, m, a, { status: 'connected', pressed: true, pressSeq: null }, T0 + 5), (e) => errIs(409, 'connection_changed', CHANGED)(e) && e.connection.status === 'connected');
  assert.equal(rowOf(db, id).status, 'connected');
  assert.equal(payments(db).length, 2);
});

test('cancel compares my press count, not the time: with the clock fixed, press → cancel → press again (same quote, same time) → a cancel with the old pressSeq is 409 with the current view and the new press stays; the current pressSeq cancels', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  const m = matchOf(db, a, b);
  const first = press(db, m, a, T0);
  assert.equal(first.pressSeq, 1);
  const oldTab = cancelBaseOf(connectionView(db, m, a, T0)); // 한 탭이 취소 확인창을 띄운 때 읽은 값
  assert.equal(cancelConnect(db, m, a, oldTab, T0).pressed, false); // 다른 탭이 취소하고
  const again = press(db, m, a, T0); // 같은 시각에 다시 신청한다
  assert.deepEqual(again.quote, first.quote, 'the same quote');
  assert.equal(pressTimeOf(db, id, a), T0, 'the same press time');
  assert.equal(again.pressSeq, 2);
  assert.throws(() => cancelConnect(db, m, a, oldTab, T0), (e) => errIs(409, 'connection_changed', CHANGED)(e)
    && e.connection.status === 'waiting' && e.connection.pressed === true && e.connection.pressSeq === 2);
  assert.throws(() => cancelConnect(db, m, a, { ...oldTab, pressSeq: '2' }, T0), errIs(409, 'connection_changed', CHANGED), 'a count sent as text is not the same value');
  assert.equal(pressTimeOf(db, id, a), T0, 'the new press stays');
  assert.equal(seqOf(db, id, a), 2);
  const done = cancelConnect(db, m, a, cancelBaseOf(connectionView(db, m, a, T0)), T0);
  assert.equal(done.pressed, false);
  assert.equal(done.pressSeq, null);
  assert.equal(pressTimeOf(db, id, a), null);
  assert.equal(seqOf(db, id, a), 2, 'cancelling does not lower the count');
});

test('pressSeq is my own press count only while I see waiting with my press; it is null before I press, when connected and when closed; the partner\'s count is not in my view or my 409 body', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  const m = matchOf(db, a, b);
  for (let n = 0; n < 3; n += 1) { // 상대가 세 번 누르고 세 번 취소한다 (상대의 수 3)
    press(db, m, b, T0);
    cancelConnect(db, m, b, cancelBaseOf(connectionView(db, m, b, T0)), T0);
  }
  assert.equal(seqOf(db, id, b), 3);
  assert.equal(connectionView(db, m, a, T0).pressSeq, null, 'not pressed yet');
  press(db, m, a, T0 + 1);
  const mine = connectionView(db, m, a, T0 + 2);
  assert.equal(mine.pressSeq, 1, 'my count, not the partner\'s');
  assert.deepEqual(Object.keys(mine), ['status', 'deadlineAt', 'pressed', 'pressSeq', 'quote', 'payment', 'trial']);
  assert.equal(connectionView(db, m, b, T0 + 2).pressSeq, null, 'the partner does not see my count');
  assert.throws(() => cancelConnect(db, m, b, { status: 'waiting', pressed: true, pressSeq: 1 }, T0 + 3),
    (e) => errIs(409, 'connection_changed', CHANGED)(e) && e.connection.pressSeq === null && e.connection.pressed === false, 'the 409 body for the partner carries no count');
  const connected = press(db, m, b, T0 + 4);
  assert.equal(connected.status, 'connected');
  assert.equal(connected.pressSeq, null);
  assert.equal(connectionView(db, m, a, T0 + 5).pressSeq, null);
  assert.deepEqual([seqOf(db, id, a), seqOf(db, id, b)], [1, 4], 'connecting does not lower the counts');
  // 닫힘: 누른 채 마감이 지난 줄
  const c = makeUser(db, F);
  createMatch(db, a, c, T0);
  const mc = matchOf(db, a, c);
  press(db, mc, a, T0 + 1);
  const closed = connectionView(db, mc, a, T0 + 3 * DAY);
  assert.equal(closed.status, 'expired');
  assert.equal(closed.pressSeq, null);
});

test('press counts only go up: expiry, cancelling, reopening and turning the fee off keep them; a reopened round goes on from the old count, so a cancel from round 1 is 409', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  const m = matchOf(db, a, b);
  const T1 = T0 + 3 * DAY;
  const oldTab = cancelBaseOf(press(db, m, a, T0));
  assert.equal(oldTab.pressSeq, 1);
  assert.equal(connectionView(db, m, a, T1).status, 'expired');
  assert.equal(pressTimeOf(db, id, a), null, 'the expiry cleared the press');
  assert.deepEqual([seqOf(db, id, a), seqOf(db, id, b)], [1, 0], 'the expiry keeps the counts');
  const reopened = press(db, m, a, T1);
  assert.equal(rowOf(db, id).round, 2);
  assert.equal(reopened.pressSeq, 2, 'the reopened round goes on from the old count');
  assert.throws(() => cancelConnect(db, m, a, oldTab, T1), (e) => errIs(409, 'connection_changed', CHANGED)(e) && e.connection.pressSeq === 2);
  assert.equal(cancelConnect(db, m, a, cancelBaseOf(reopened), T1).status, 'expired');
  assert.equal(seqOf(db, id, a), 2, 'cancelling keeps the count');
  const bView = press(db, m, b, T1 + 1); // 상대가 다시 연다 (회차 3)
  assert.equal(rowOf(db, id).round, 3);
  assert.equal(bView.pressSeq, 1);
  assert.deepEqual([seqOf(db, id, a), seqOf(db, id, b)], [2, 1], 'reopening keeps the other side\'s count');
  setSetting(db, 'connection_fee_enabled', false);
  openAllOnFeeOff(db, T1 + 2);
  assert.equal(rowOf(db, id).status, 'connected');
  assert.deepEqual([seqOf(db, id, a), seqOf(db, id, b)], [2, 1], 'turning the fee off keeps the counts');
});

test('deadline: at now == deadline_at the row is expired and both presses are cleared; a press with the old waiting base is 409 and the expiry is kept', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  const m = matchOf(db, a, b);
  press(db, m, a, T0);
  const bBase = baseOf(connectionView(db, m, b, T0));
  assert.equal(connectionView(db, m, a, T0 + 3 * DAY - 1).status, 'waiting', 'one millisecond before the deadline it is still open');
  assert.throws(() => pressConnect(db, m, b, bBase, T0 + 3 * DAY), errIs(409, 'connection_changed', CHANGED));
  const row = rowOf(db, id);
  assert.equal(row.status, 'expired');
  for (const k of ['a_pressed_at', 'a_quote_kind', 'a_quote_amount', 'b_pressed_at', 'b_quote_kind', 'b_quote_amount']) assert.equal(row[k], null, k);
  assert.deepEqual(connectionView(db, m, a, T0 + 3 * DAY), { status: 'expired', deadlineAt: null, pressed: false, pressSeq: null, quote: { kind: 'free', amount: 0 }, payment: null, trial: false });
  assert.deepEqual(payments(db), []);
});

test('deadline: the gate refuses at now == deadline_at and the expiry it applied is kept', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  press(db, matchOf(db, a, b), a, T0);
  assert.throws(() => assertConnected(db, id, T0 + 3 * DAY), errIs(403, 'connection_required', REQUIRED));
  assert.equal(rowOf(db, id).status, 'expired');
  assert.equal(pressTimeOf(db, id, a), null);
});

test('reopen is private: only the reopener sees waiting; the partner pressing within the new deadline connects', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  const m = matchOf(db, a, b);
  const T1 = T0 + 3 * DAY;
  const bBefore = connectionView(db, m, b, T1);
  assert.equal(bBefore.status, 'expired');
  assert.equal(bBefore.deadlineAt, null);
  const aBase = baseOf(connectionView(db, m, a, T1));
  assert.deepEqual(aBase, { status: 'expired', pressed: false, quote: { kind: 'free', amount: 0 } });
  const aView = pressConnect(db, m, a, aBase, T1);
  assert.equal(aView.status, 'waiting');
  assert.equal(aView.pressed, true);
  assert.equal(aView.deadlineAt, T1 + 3 * DAY);
  assert.equal(rowOf(db, id).round, 2);
  assert.deepEqual(connectionView(db, m, b, T1 + 1), bBefore, 'the partner still sees the closed state, with no deadline');
  const bView = pressConnect(db, m, b, aBase, T1 + 2); // 화면이 보낸 base 는 다시 연 사람과 같다
  assert.equal(bView.status, 'connected');
  assert.equal(connectionView(db, m, a, T1 + 2).status, 'connected');
  assert.equal(payments(db).length, 2);
});

test('reopen: if the partner does not press by the new deadline, the row closes again with no payment', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  const m = matchOf(db, a, b);
  const T1 = T0 + 3 * DAY;
  press(db, m, a, T1);
  assert.equal(connectionView(db, m, a, T1 + 3 * DAY - 1).status, 'waiting');
  assert.equal(connectionView(db, m, a, T1 + 3 * DAY).status, 'expired');
  assert.equal(rowOf(db, id).status, 'expired');
  assert.deepEqual(payments(db), []);
});

test('reopen then cancel: the partner pressing later starts a new round with its own new deadline (the cancelled reopen deadline is not shown)', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  const m = matchOf(db, a, b);
  const T1 = T0 + 3 * DAY;
  const bBefore = connectionView(db, m, b, T1);
  press(db, m, a, T1);
  assert.equal(cancelConnect(db, m, a, { status: 'waiting', pressed: true, pressSeq: 1 }, T1 + 1).status, 'expired', 'after cancelling a reopen the reopener sees closed again');
  assert.deepEqual(connectionView(db, m, b, T1 + 1), bBefore);
  const T2 = T1 + DAY;
  const bView = press(db, m, b, T2);
  assert.equal(bView.status, 'waiting');
  assert.equal(bView.deadlineAt, T2 + 3 * DAY);
  assert.equal(rowOf(db, id).round, 3);
  assert.equal(connectionView(db, m, a, T2).status, 'expired', 'the first reopener does not see the partner reopen');
});

test('privacy: my view is identical whether or not the partner pressed (round 1)', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F);
  createMatch(db, a, b, T0);
  const m = matchOf(db, a, b);
  const before = connectionView(db, m, a, T0 + 1);
  press(db, m, b, T0 + 1);
  assert.deepEqual(connectionView(db, m, a, T0 + 1), before);
});

test('demo partner: one press connects at once; one payment row (the real member\'s) with trial=1', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const d = makeUser(db, { ...F, is_demo: 1 });
  const id = createMatch(db, a, d, T0);
  const m = matchOf(db, a, d);
  assert.equal(connectionView(db, m, a, T0).trial, true);
  const v = press(db, m, a, T0);
  assert.deepEqual([rowOf(db, id).a_press_seq, rowOf(db, id).b_press_seq], [1, 1], 'recording the demo profile\'s press counts it too');
  assert.equal(v.status, 'connected');
  assert.deepEqual(v.payment, { kind: 'free', amount: 0 });
  assert.deepEqual(payments(db), [{ match_id: id, user_id: a, kind: 'free', amount: 0, trial: 1, mock: 1 }]);
  assert.doesNotThrow(() => assertConnected(db, id, T0));
});

test('suspended partner: press is refused with 403 member_inactive, nothing is recorded or charged, and the row closes at the deadline', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  const m = matchOf(db, a, b);
  const base = baseOf(connectionView(db, m, a, T0));
  suspend(db, b);
  assert.throws(() => pressConnect(db, m, a, base, T0 + 1), errIs(403, 'member_inactive'));
  assert.equal(pressTimeOf(db, id, a), null);
  assert.equal(seqOf(db, id, a), 0);
  assert.deepEqual(payments(db), []);
  connectionView(db, m, a, T0 + 3 * DAY);
  assert.equal(rowOf(db, id).status, 'expired');
});

test('settings changed while waiting: the recorded quote and deadline stay; wait_days applies to new rows only', () => {
  const db = makeDb(); enableFee(db, { connection_free_count: 0 });
  const a = makeUser(db); const b = makeUser(db, F); const c = makeUser(db, F);
  createMatch(db, a, b, T0);
  const m1 = matchOf(db, a, b);
  press(db, m1, a, T0);
  setSetting(db, 'connection_fee_amount', 5900);
  setSetting(db, 'connection_wait_days', 7);
  const aView = connectionView(db, m1, a, T0 + 1);
  assert.deepEqual(aView.quote, { kind: 'paid', amount: 4900 });
  assert.equal(aView.deadlineAt, T0 + 3 * DAY);
  assert.deepEqual(connectionView(db, m1, b, T0 + 1).quote, { kind: 'paid', amount: 5900 });
  assert.equal(connectionView(db, m1, b, T0 + 1).deadlineAt, T0 + 3 * DAY);
  const id2 = createMatch(db, a, c, T0 + 1);
  assert.equal(rowOf(db, id2).deadline_at, T0 + 1 + 7 * DAY);
});

test('amount 0: the quote is paid/0 and a connection at 0 does not use up the free count', () => {
  const db = makeDb(); enableFee(db, { connection_free_count: 0, connection_fee_amount: 0 });
  const a = makeUser(db); const b = makeUser(db, F); const c = makeUser(db, F);
  const id1 = createMatch(db, a, b, T0);
  const m1 = matchOf(db, a, b);
  assert.deepEqual(connectionView(db, m1, a, T0).quote, { kind: 'paid', amount: 0 });
  press(db, m1, a, T0); press(db, m1, b, T0);
  assert.deepEqual(payments(db).filter((p) => p.user_id === a), [{ match_id: id1, user_id: a, kind: 'paid', amount: 0, trial: 0, mock: 1 }]);
  setSetting(db, 'connection_free_count', 1);
  createMatch(db, a, c, T0 + 1);
  assert.deepEqual(connectionView(db, matchOf(db, a, c), a, T0 + 1).quote, { kind: 'free', amount: 0 });
});

test('free_count lowered below what I used: the next quote is paid', () => {
  const db = makeDb(); enableFee(db, { connection_free_count: 2 });
  const a = makeUser(db); const b = makeUser(db, F); const c = makeUser(db, F); const d = makeUser(db, F);
  for (const p of [b, c]) {
    createMatch(db, a, p, T0);
    const m = matchOf(db, a, p);
    assert.deepEqual(press(db, m, a, T0).quote, { kind: 'free', amount: 0 });
    press(db, m, p, T0);
  }
  setSetting(db, 'connection_free_count', 1);
  createMatch(db, a, d, T0 + 1);
  assert.deepEqual(connectionView(db, matchOf(db, a, d), a, T0 + 1).quote, { kind: 'paid', amount: 4900 });
});

test('openAllOnFeeOff connects every waiting and expired row without payments and returns how many it changed; turning the fee back on leaves them connected', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F); const c = makeUser(db, F); const d = makeUser(db, F);
  const T1 = T0 + 3 * DAY;
  const expiredId = createMatch(db, a, c, T0);
  const waitingId = createMatch(db, a, b, T0 + 2 * DAY);
  const connectedId = createMatch(db, a, d, T0 + 2 * DAY);
  press(db, matchOf(db, a, b), a, T0 + 2 * DAY);
  press(db, matchOf(db, a, d), a, T0 + 2 * DAY); press(db, matchOf(db, a, d), d, T0 + 2 * DAY);
  connectionView(db, matchOf(db, a, c), a, T1);
  assert.deepEqual([rowOf(db, expiredId).status, rowOf(db, waitingId).status, rowOf(db, connectedId).status], ['expired', 'waiting', 'connected']);
  const paidBefore = payments(db);
  assert.equal(paidBefore.length, 2);
  setSetting(db, 'connection_fee_enabled', false);
  assert.equal(openAllOnFeeOff(db, T1 + 1), 2);
  for (const id of [expiredId, waitingId, connectedId]) assert.equal(rowOf(db, id).status, 'connected', String(id));
  assert.equal(rowOf(db, waitingId).connected_at, T1 + 1);
  assert.deepEqual(payments(db), paidBefore, 'no payment row is written');
  setSetting(db, 'connection_fee_enabled', true);
  for (const id of [expiredId, waitingId]) {
    assert.doesNotThrow(() => assertConnected(db, id, T1 + 10 * DAY));
    assert.equal(rowOf(db, id).status, 'connected');
  }
  assert.equal(connectionView(db, matchOf(db, a, b), a, T1 + 2).payment, null);
});

test('assertAppointmentConnected: refuses an appointment whose match is not connected, does nothing for a missing appointment, and passes once connected', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F);
  const id = createMatch(db, a, b, T0);
  const appt = Number(db.prepare(`insert into appointments(match_id, slot_key, starts_at, status, proposed_by, created_at, updated_at)
    values (?, '2026-11-21|evening', ?, 'proposed', ?, ?, ?)`).run(id, T0 + DAY, a, T0, T0).lastInsertRowid);
  assert.throws(() => assertAppointmentConnected(db, appt, T0), errIs(403, 'connection_required', REQUIRED));
  assert.doesNotThrow(() => assertAppointmentConnected(db, appt + 1000, T0));
  const m = matchOf(db, a, b);
  press(db, m, a, T0); press(db, m, b, T0);
  assert.doesNotThrow(() => assertAppointmentConnected(db, appt, T0));
});

test('listPayments: only my rows, newest first, with the partner nickname and trial as a boolean', () => {
  const db = makeDb(); enableFee(db);
  const a = makeUser(db); const b = makeUser(db, F); const c = makeUser(db, F); const d = makeUser(db, { ...F, is_demo: 1 });
  const nick = (id) => db.prepare('select nickname from users where id=?').get(id).nickname;
  const id1 = createMatch(db, a, b, T0);
  press(db, matchOf(db, a, b), a, T0); press(db, matchOf(db, a, b), b, T0);
  const id2 = createMatch(db, a, d, T0 + 10);
  press(db, matchOf(db, a, d), a, T0 + 10);
  const mine = listPayments(db, a);
  assert.equal(mine.length, 2);
  for (const p of mine) assert.equal(typeof p.id, 'number');
  assert.deepEqual(mine.map(({ id, ...rest }) => rest), [
    { matchId: id2, partnerNickname: nick(d), kind: 'paid', amount: 4900, trial: true, createdAt: T0 + 10 },
    { matchId: id1, partnerNickname: nick(b), kind: 'free', amount: 0, trial: false, createdAt: T0 },
  ]);
  assert.deepEqual(listPayments(db, b).map(({ id, ...rest }) => rest), [{ matchId: id1, partnerNickname: nick(a), kind: 'free', amount: 0, trial: false, createdAt: T0 }]);
  assert.deepEqual(listPayments(db, c), []);
});

test('settings: the four keys have the given defaults, accept their range and reject values outside it', () => {
  const db = makeDb();
  assert.equal(getSetting(db, 'connection_fee_enabled'), false);
  assert.equal(getSetting(db, 'connection_fee_amount'), 4900);
  assert.equal(getSetting(db, 'connection_free_count'), 1);
  assert.equal(getSetting(db, 'connection_wait_days'), 3);
  const ok = { connection_fee_enabled: [true, false], connection_fee_amount: [0, 4900, 100000], connection_free_count: [0, 10], connection_wait_days: [1, 14] };
  const bad = { connection_fee_enabled: ['true', 1, null], connection_fee_amount: [-1, 100001, 0.5, '4900'], connection_free_count: [-1, 11, 0.5], connection_wait_days: [0, 15, 0.5] };
  for (const [k, vs] of Object.entries(ok)) for (const v of vs) {
    assert.doesNotThrow(() => validateSettingsPatch({ [k]: v }), `${k}=${v}`);
    setSetting(db, k, v);
    assert.equal(getSetting(db, k), v);
  }
  for (const [k, vs] of Object.entries(bad)) for (const v of vs) {
    assert.throws(() => validateSettingsPatch({ [k]: v }), errIs(400, 'invalid_setting'), `${k}=${JSON.stringify(v)}`);
    assert.throws(() => setSetting(db, k, v), errIs(400, 'invalid_setting'), `${k}=${JSON.stringify(v)}`);
  }
});
