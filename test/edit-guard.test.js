// 화면 코드의 순수 판단 함수 (public/shared/edit-guard.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isStaleResponse, createEditCounter, saveOutcome, canLeave, createViewTracker, createInFlight, unsavedRequestMessage, unsavedRestoreMessage, isBlankAddress, STALE_MESSAGE, createStaleLock, rereadAfterWrite, changedFields, ALT_STOP_MESSAGE, createLatestRead, isConflictError, cancelDoneMessage, SAVE_CONFLICT_MESSAGE, POST_CONFLICT_MESSAGE } from '../public/shared/edit-guard.js';

test('isStaleResponse: a response for another address than the current one is stale', () => {
  assert.equal(isStaleResponse('a@example.com', 'a@example.com'), false);
  assert.equal(isStaleResponse('a@example.com', 'b@example.com'), true);
  assert.equal(isStaleResponse('a@example.com', ''), true);
});

test('createEditCounter + saveOutcome: edits made while a save is pending keep the screen and the unsaved marker', () => {
  const edits = createEditCounter();
  edits.bump();
  const sent = edits.count;
  assert.deepEqual(saveOutcome(sent, edits.count), { editedWhileSaving: false, redraw: true, dirty: false });
  edits.bump();
  assert.deepEqual(saveOutcome(sent, edits.count), { editedWhileSaving: true, redraw: false, dirty: true });
});

test('canLeave: no question without changes; with changes only a confirmed leave goes on', () => {
  let asked = 0;
  assert.equal(canLeave(false, () => { asked += 1; return false; }), true);
  assert.equal(asked, 0);
  assert.equal(canLeave(true, () => { asked += 1; return false; }), false);
  assert.equal(canLeave(true, () => true), true);
  assert.equal(asked, 1);
});

test('[3] createViewTracker: only the screen that is showing now may act; a late call from a screen that was left is ignored', () => {
  const views = createViewTracker();
  const first = views.enter();
  assert.equal(views.isCurrent(first), true);
  const second = views.enter(); // 화면을 바꿨다
  assert.equal(views.isCurrent(first), false);
  assert.equal(views.isCurrent(second), true);
  assert.equal(views.isCurrent(undefined), false);
});

test('[3] createViewTracker.scoped: a function bound to an old screen does nothing after the screen changed (the new screen\'s unsaved marker stays)', () => {
  const views = createViewTracker();
  const calls = [];
  const id1 = views.enter();
  const setDirty1 = views.scoped(id1, (v) => calls.push(['old', v]));
  setDirty1(true);
  const id2 = views.enter();
  const setDirty2 = views.scoped(id2, (v) => calls.push(['new', v]));
  setDirty2(true);
  setDirty1(false); // 떠난 화면의 늦은 저장 응답
  assert.deepEqual(calls, [['old', true], ['new', true]]);
  assert.equal(setDirty1(false), undefined);
});

// ------------------------------------------------------------------ 고침 5차-d [1] 요청 중 잠금
test('[1] createInFlight: a second start is refused while a request is pending, and allowed again once it ended', () => {
  const gate = createInFlight();
  assert.equal(gate.busy, false);
  assert.equal(gate.tryStart(), true);
  assert.equal(gate.busy, true);
  assert.equal(gate.tryStart(), false); // 연달아 누른 두 번째
  gate.end();
  assert.equal(gate.busy, false);
  assert.equal(gate.tryStart(), true);
});

// ------------------------------------------------------------------ 고침 5차-d [2] 저장 안 한 채 요청
test('[2] unsavedRequestMessage: with unsaved changes the request is held back with the fixed message; without them nothing is said', () => {
  assert.equal(unsavedRequestMessage(true), '먼저 [저장] 을 눌러 주세요. 저장한 내용으로 요청돼요.');
  assert.equal(unsavedRequestMessage(false), '');
});

// ------------------------------------------------------------------ 고침 5차-d [3] 떠난 화면의 늦은 정리 함수
test('[3] createViewTracker.scopedCleanup: the showing screen registers its cleanup; a screen that was left runs it at once and is not registered', () => {
  const views = createViewTracker();
  let slot = null;
  const register = (fn) => { slot = fn; };
  const id1 = views.enter();
  const setCleanup1 = views.scopedCleanup(id1, register);
  let ran1 = 0;
  setCleanup1(() => { ran1 += 1; });
  assert.equal(typeof slot, 'function', '지금 화면의 정리 함수는 맡아 둔다');
  assert.equal(ran1, 0, '맡아 두기만 하고 바로 실행하지 않는다');

  const id2 = views.enter(); // 화면을 바꿨다 (옛 정리 함수는 route 가 실행했다고 본다)
  slot = null;
  const setCleanup2 = views.scopedCleanup(id2, register);
  let ran2 = 0;
  setCleanup2(() => { ran2 += 1; });
  const newOne = slot;

  let late = 0;
  setCleanup1(() => { late += 1; }); // 떠난 화면이 늦게 넘긴 정리 함수 (interval·차트)
  assert.equal(late, 1, '바로 한 번 실행한다');
  assert.equal(slot, newOne, '새 화면의 정리 함수를 덮어쓰지 못한다');
  assert.equal(ran2, 0);
});

test('[3] createViewTracker.scopedCleanup: a cleanup that throws or a non-function from a left screen does not break the new screen', () => {
  const views = createViewTracker();
  const id1 = views.enter();
  views.enter();
  const set = views.scopedCleanup(id1, () => assert.fail('떠난 화면은 맡기면 안 돼요'));
  assert.doesNotThrow(() => set(() => { throw new Error('정리 중 오류'); }));
  assert.doesNotThrow(() => set(undefined));
});

// ------------------------------------------------------------------ 고침 5차-d [4] 떠난 화면의 늦은 이동
test('[4] createViewTracker.scoped: a navigate bound to a left screen is ignored (a late response cannot pull the user back)', () => {
  const views = createViewTracker();
  const went = [];
  const navigate = (path, opts) => went.push([path, opts]);
  const id1 = views.enter();
  const nav1 = views.scoped(id1, navigate);
  nav1('/admin/approvals', { replace: true });
  assert.deepEqual(went, [['/admin/approvals', { replace: true }]]);
  views.enter(); // 다른 화면으로 갔다
  nav1('/admin/approvals', { replace: true }); // 옛 화면의 늦은 응답이 부른 이동
  assert.equal(went.length, 1);
});

// ------------------------------------------------------------------ 고침 6차-b [1] 입력칸의 주소가 인증한 주소와 같은지
// (import 이름 없이 불러와, 함수가 없을 때 파일이 통째로 못 뜨지 않고 이 시험만 실패하게 한다)
import * as guardModule from '../public/shared/edit-guard.js';

test('[6b-1] unverifiedAddressMessage: the same address (spaces trimmed) says nothing; a different one gets the fixed message for that kind', () => {
  const m = guardModule.unverifiedAddressMessage;
  assert.equal(typeof m, 'function');
  assert.equal(m('phone', '010-1111-4444', '010-1111-4444'), '');
  assert.equal(m('phone', '  010-1111-4444 ', '010-1111-4444'), '');
  assert.equal(m('email', 'a@example.com', 'a@example.com'), '');
  assert.equal(m('phone', '010-2222-4444', '010-1111-4444'), '입력한 번호는 아직 인증하지 않았어요. [인증번호 받기]로 인증하거나, 인증번호를 받은 번호로 되돌려 주세요.');
  assert.equal(m('email', 'b@example.com', 'a@example.com'), '입력한 이메일 주소는 아직 인증하지 않았어요. [인증번호 받기]로 인증하거나, 인증을 마친 주소로 되돌려 주세요.');
  assert.equal(m('emailCode', 'b@example.com', 'a@example.com'), '입력한 이메일 주소는 아직 인증하지 않았어요. [인증번호 받기]로 인증하거나, 인증번호를 받은 주소로 되돌려 주세요.');
  assert.notEqual(m('phone', '', '010-1111-4444'), '', '칸을 비웠으면 인증한 번호와 다른 것이다');
});

test('[1] unsavedRestoreMessage: restoring a revision redraws the editor, so with unsaved changes it is held back with the fixed message; without them nothing is said', () => {
  assert.equal(unsavedRestoreMessage(true), '저장하지 않은 변경이 있어요. 먼저 [저장] 하거나 새로 고친 뒤 되돌려 주세요.');
  assert.equal(unsavedRestoreMessage(false), '');
});

test('[12] isBlankAddress: an emptied (or spaces-only or missing) address field means "no email"; any other text is an address', () => {
  for (const v of ['', '   ', '\t\n', null, undefined]) assert.equal(isBlankAddress(v), true, JSON.stringify(v));
  for (const v of ['a@example.com', ' a@example.com ', 'x']) assert.equal(isBlankAddress(v), false, v);
});

// ------------------------------------------------------------------ 고침 7차 (나) 바꾸기는 성공했는데 다시 읽기가 실패하면 화면을 풀지 않는다
test('[7-나] STALE_MESSAGE is the fixed sentence', () => {
  assert.equal(STALE_MESSAGE, '바뀐 내용을 다시 읽지 못했어요. 화면을 새로 고쳐 주세요.');
});

test('[7-나] createStaleLock: starts open, mark() locks, clear() opens again', () => {
  const lock = createStaleLock();
  assert.equal(lock.stale, false);
  lock.mark();
  assert.equal(lock.stale, true);
  lock.mark();
  lock.clear();
  assert.equal(lock.stale, false);
});

test('[7-나] rereadAfterWrite: a successful re-read says so and never calls onStale; a failed one calls onStale once with the fixed message and the error, and does not throw', async () => {
  const calls = [];
  assert.equal(await rereadAfterWrite(async () => { calls.push('read'); }, (...a) => calls.push(['stale', ...a])), true);
  assert.deepEqual(calls, ['read']);
  const boom = new Error('network');
  const got = [];
  assert.equal(await rereadAfterWrite(async () => { throw boom; }, (msg, err) => got.push([msg, err])), false);
  assert.deepEqual(got, [[STALE_MESSAGE, boom]]);
  // 동기로 던지는 읽기도 같다
  assert.equal(await rereadAfterWrite(() => { throw boom; }, () => got.push('again')), false);
  assert.equal(got.length, 2);
});

// ------------------------------------------------------------------ 고침 7차-b [B] 미디어: 올리기·삭제 전에 입력 중인 대체 텍스트를 먼저 저장한다
test('[7b-B] changedFields: only the fields whose typed value differs from the saved value are returned, in order', () => {
  const fields = [
    { id: '1', value: 'a', saved: 'a' },
    { id: '2', value: 'new text', saved: 'old' },
    { id: '3', value: '', saved: 'was set' },
    { id: '4', value: 'x', saved: undefined }, // 기준값을 모르면 바뀐 것으로 본다 (저장을 한 번 더 하는 쪽이 안전)
    { id: '5', value: '', saved: '' },
  ];
  assert.deepEqual(changedFields(fields).map((f) => f.id), ['2', '3', '4']);
  assert.deepEqual(changedFields([]), []);
  assert.deepEqual(changedFields([{ id: '1', value: 'a', saved: 'a' }]), []);
});

test('[7b-B] ALT_STOP_MESSAGE is the fixed sentence', () => {
  assert.equal(ALT_STOP_MESSAGE, '대체 텍스트를 저장하지 못해서 하던 일을 멈췄어요.');
});

// ------------------------------------------------------------------ 고침 8차 [다] 읽기는 가장 나중에 보낸 요청의 응답만 쓴다
test('[8-다] createLatestRead: only the response of the last request is used; an older response and an older error are dropped', async () => {
  const read = createLatestRead();
  const gates = [];
  const slow = (value, fail = false) => () => new Promise((resolve, reject) => { gates.push(() => (fail ? reject(new Error(String(value))) : resolve(value))); });
  const first = read(slow('first'));
  const second = read(slow('second'));
  gates[1](); // 나중에 보낸 요청이 먼저 온다
  assert.deepEqual(await second, { stale: false, value: 'second' });
  gates[0](); // 먼저 보낸 요청이 늦게 온다
  assert.deepEqual(await first, { stale: true });
  // 늦은 옛 요청의 오류도 알리지 않는다
  gates.length = 0;
  const old = read(slow('old', true));
  const newer = read(slow('newer'));
  gates[0]();
  assert.deepEqual(await old, { stale: true });
  gates[1]();
  assert.deepEqual(await newer, { stale: false, value: 'newer' });
  // 가장 나중 요청의 오류는 그대로 던진다
  const last = read(() => Promise.reject(new Error('boom')));
  await assert.rejects(last, /boom/);
  // 요청이 하나뿐이면 그대로 쓴다
  assert.deepEqual(await read(async () => 7), { stale: false, value: 7 });
});

// ------------------------------------------------------------------ 고침 8차 [마] 쓰기가 409 로 거절된 뒤
test('[8-마] isConflictError: only a 409 answer from the server counts (a network failure, 400, 403, 404, 500 or a plain Error do not)', () => {
  assert.equal(isConflictError({ status: 409, code: 'not_pending' }), true);
  assert.equal(isConflictError({ status: 409 }), true);
  for (const e of [{ status: 0, code: 'network' }, { status: 400 }, { status: 403 }, { status: 404 }, { status: 500 }, new Error('x'), null, undefined, '409']) assert.equal(isConflictError(e), false);
});

test('[8-마] cancelDoneMessage: the success notice follows the draft that was read after the cancel (locked again means a new request came in between)', () => {
  assert.equal(cancelDoneMessage('editing'), '승인 요청을 취소했어요. 다시 수정할 수 있어요.');
  assert.equal(cancelDoneMessage('rejected'), '승인 요청을 취소했어요. 다시 수정할 수 있어요.');
  const again = cancelDoneMessage('pending');
  assert.ok(again.includes('요청은 취소했지만 그 사이 다시 승인 요청이 올라왔어요'));
  assert.ok(!again.includes('다시 수정할 수 있어요.'), '잠겨 있는데 수정할 수 있다고 하면 안 돼요');
});

test('[8-마] the conflict messages say the input was not saved and what to do (one sentence each, no server text)', () => {
  for (const m of [SAVE_CONFLICT_MESSAGE, POST_CONFLICT_MESSAGE]) {
    assert.ok(m.includes('저장되지 않았') && /새로 고|다시 열/.test(m) && m.includes('옮겨 적'), m);
  }
});
