// 연결 요금 — 회원 화면의 순수 함수 (public/shared/connection-view.js).
// 화면에 보이는 문장과 누르기·취소에 실어 보내는 기준값(base)을 글자 그대로 확인한다. 화면 코드가 이 함수를 쓰는지는 screens-connection-member.test.js 가 소스로 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLocked, connectBase, cancelBase, quoteText, remainingText, listLabel, paymentText, connectedLabel, changeNotice, confirmText, confirmOkLabel, guideNote, guideIntro } from '../public/shared/connection-view.js';

const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = 1797000000000;
const FREE = { kind: 'free', amount: 0 };
const PAID = (amount) => ({ kind: 'paid', amount });
// 서버가 주는 연결 상태 모양 (GET /api/app/matches/:id 의 connection 과 같은 열쇠)
const waiting = (o = {}) => ({ status: 'waiting', deadlineAt: NOW + 2 * DAY + 3 * HOUR, pressed: false, pressSeq: null, quote: FREE, payment: null, trial: false, ...o });
const expired = (o = {}) => ({ status: 'expired', deadlineAt: null, pressed: false, pressSeq: null, quote: FREE, payment: null, trial: false, ...o });
const connected = (o = {}) => ({ status: 'connected', deadlineAt: null, pressed: true, pressSeq: null, quote: null, payment: FREE, trial: false, ...o });
// 기다림·내가 누름: 서버는 내 쪽의 누름 횟수(pressSeq, 누를 때마다 1 오르고 줄지 않음)를 싣는다
const myPress = (seq, o = {}) => waiting({ pressed: true, pressSeq: seq, ...o });

test('isLocked: no connection line (null) and connected are open rooms; waiting and expired are locked', () => {
  assert.equal(isLocked(null), false);
  assert.equal(isLocked(undefined), false);
  assert.equal(isLocked(connected()), false);
  assert.equal(isLocked(waiting()), true);
  assert.equal(isLocked(waiting({ pressed: true })), true);
  assert.equal(isLocked(expired()), true);
});

test('connectBase sends exactly { status, pressed, quote } and cancelBase exactly { status, pressed, pressSeq } (pressSeq null when the view has none) from the view the screen read; changing the view afterwards does not change them', () => {
  const view = waiting({ quote: PAID(4900) });
  const base = connectBase(view);
  assert.deepEqual(base, { status: 'waiting', pressed: false, quote: { kind: 'paid', amount: 4900 } });
  view.quote.amount = 3900;
  view.status = 'expired';
  assert.deepEqual(base, { status: 'waiting', pressed: false, quote: { kind: 'paid', amount: 4900 } }, '확인창이 떠 있는 동안 화면의 값이 바뀌어도 잡아 둔 기준값은 그대로예요');
  const pressed = myPress(3);
  const cb = cancelBase(pressed);
  assert.deepEqual(cb, { status: 'waiting', pressed: true, pressSeq: 3 });
  pressed.pressed = false;
  pressed.pressSeq = 4;
  assert.deepEqual(cb, { status: 'waiting', pressed: true, pressSeq: 3 });
  assert.deepEqual(cancelBase({ status: 'waiting', pressed: true }), { status: 'waiting', pressed: true, pressSeq: null }, '응답에 pressSeq 가 없으면 null');
  assert.deepEqual(connectBase(myPress(3)), { status: 'waiting', pressed: true, quote: { kind: 'free', amount: 0 } }, '누르기의 기준값에는 pressSeq 를 싣지 않아요');
  assert.deepEqual(connectBase(expired({ quote: FREE })), { status: 'expired', pressed: false, quote: { kind: 'free', amount: 0 } });
});

test('quoteText: free is 무료 (the free count may not be 1); paid is the amount with thousands commas and 원 — 0, 4900 and 100000', () => {
  assert.equal(quoteText(FREE), '무료');
  assert.equal(quoteText(PAID(0)), '0원');
  assert.equal(quoteText(PAID(4900)), '4,900원');
  assert.equal(quoteText(PAID(100000)), '100,000원');
  assert.equal(quoteText(PAID(950)), '950원');
});

test('remainingText: days and hours from exactly 24 hours up (floored), hours from exactly 1 hour up, and 1시간 안에 닫혀요 below 1 hour, at 0 and below 0', () => {
  assert.equal(remainingText(NOW + 2 * DAY + 3 * HOUR, NOW), '2일 3시간 남음');
  assert.equal(remainingText(NOW + 2 * DAY + 3 * HOUR + 59 * MIN, NOW), '2일 3시간 남음', '올리지 않고 내려요');
  assert.equal(remainingText(NOW + DAY, NOW), '1일 0시간 남음', '정확히 24시간');
  assert.equal(remainingText(NOW + DAY - 1, NOW), '23시간 남음');
  assert.equal(remainingText(NOW + 5 * HOUR + 30 * MIN, NOW), '5시간 남음');
  assert.equal(remainingText(NOW + HOUR, NOW), '1시간 남음', '정확히 1시간');
  assert.equal(remainingText(NOW + HOUR - 1, NOW), '1시간 안에 닫혀요');
  assert.equal(remainingText(NOW, NOW), '1시간 안에 닫혀요', '0');
  assert.equal(remainingText(NOW - 5 * MIN, NOW), '1시간 안에 닫혀요', '0 아래');
});

test('listLabel: null and connected give null; waiting not pressed / pressed give the two labels with the remaining time; expired gives 닫힘', () => {
  assert.equal(listLabel(null, NOW), null);
  assert.equal(listLabel(connected(), NOW), null);
  assert.equal(listLabel(waiting(), NOW), '연결 전 · 2일 3시간 남음');
  assert.equal(listLabel(waiting({ pressed: true, deadlineAt: NOW + 5 * HOUR }), NOW), '상대를 기다리는 중 · 5시간 남음');
  assert.equal(listLabel(waiting({ deadlineAt: NOW + 10 * MIN }), NOW), '연결 전 · 1시간 안에 닫혀요');
  assert.equal(listLabel(expired(), NOW), '닫힘');
});

test('paymentText: free → 무료, paid → 모의 결제 with the amount (0, 4900, 100000); a virtual partner (trial) puts 체험 in front of the same kind and amount; null → 요금 없이 열림', () => {
  assert.equal(paymentText({ kind: 'paid', amount: 4900, trial: true }), '체험 · 모의 결제 4,900원');
  assert.equal(paymentText({ kind: 'free', amount: 0, trial: true }), '체험 · 무료');
  assert.equal(paymentText({ kind: 'paid', amount: 0, trial: true }), '체험 · 모의 결제 0원');
  assert.equal(paymentText({ kind: 'free', amount: 0, trial: false }), '무료');
  assert.equal(paymentText({ kind: 'paid', amount: 4900, trial: false }), '모의 결제 4,900원');
  assert.equal(paymentText({ kind: 'paid', amount: 0, trial: false }), '모의 결제 0원');
  assert.equal(paymentText({ kind: 'paid', amount: 100000 }), '모의 결제 100,000원');
  assert.equal(paymentText(null), '요금 없이 열림');
});

test('connectedLabel: the head of a connected room — trial comes from the connection (payment has no trial key); a connected line without payment is 요금 없이 열림 even with a virtual partner; null and locked give null', () => {
  assert.equal(connectedLabel(connected({ payment: PAID(4900) })), '연결됨 · 모의 결제 4,900원');
  assert.equal(connectedLabel(connected({ payment: FREE })), '연결됨 · 무료');
  assert.equal(connectedLabel(connected({ payment: PAID(4900), trial: true })), '연결됨 · 체험 · 모의 결제 4,900원');
  assert.equal(connectedLabel(connected({ payment: FREE, trial: true })), '연결됨 · 체험 · 무료');
  assert.equal(connectedLabel(connected({ payment: null, pressed: false })), '연결됨 · 요금 없이 열림');
  assert.equal(connectedLabel(connected({ payment: null, pressed: false, trial: true })), '연결됨 · 요금 없이 열림');
  assert.equal(connectedLabel(null), null);
  assert.equal(connectedLabel(waiting()), null);
  assert.equal(connectedLabel(expired()), null);
});

test('changeNotice: fee changed (으로/로 by the last letter), connected, closed in the meantime (without saying why), anything else, and no connection in the 409 body', () => {
  // 1) 견적만 바뀜 (같은 상태, 같은 누름)
  assert.equal(changeNotice(waiting({ quote: PAID(4900) }), waiting({ quote: PAID(3900) })), '연결 요금이 3,900원으로 바뀌었어요. 확인하고 다시 눌러 주세요.');
  assert.equal(changeNotice(waiting({ quote: PAID(4900) }), waiting({ quote: FREE })), '연결 요금이 무료로 바뀌었어요. 확인하고 다시 눌러 주세요.');
  assert.equal(changeNotice(expired({ quote: FREE }), expired({ quote: PAID(0) })), '연결 요금이 0원으로 바뀌었어요. 확인하고 다시 눌러 주세요.', '닫힌 채 요금만 바뀌었으면 닫혔다고 하지 않아요');
  // 2) 연결됨
  assert.equal(changeNotice(waiting({ pressed: true }), connected()), '그 사이 연결됐어요.');
  assert.equal(changeNotice(expired(), connected({ payment: PAID(4900) })), '그 사이 연결됐어요.');
  // 3) 그 사이 닫힘 — 마감이 지났을 수도, 다시 연 회차에서 다른 탭이 신청을 취소했을 수도 있어 까닭을 말하지 않는다
  assert.equal(changeNotice(waiting(), expired()), '그 사이 닫혔어요.');
  assert.equal(changeNotice(waiting({ pressed: true }), expired({ quote: PAID(4900) })), '그 사이 닫혔어요.');
  assert.equal(changeNotice(cancelBase(myPress(1)), expired()), '그 사이 닫혔어요.');
  // 4) 그 밖 (다른 탭에서 이미 누름·취소함)
  assert.equal(changeNotice(waiting(), waiting({ pressed: true })), '그 사이 상태가 바뀌었어요. 다시 확인해 주세요.');
  assert.equal(changeNotice(waiting({ pressed: true }), waiting({ pressed: false, quote: PAID(4900) })), '그 사이 상태가 바뀌었어요. 다시 확인해 주세요.', '누름이 바뀌었으면 요금 문장을 쓰지 않아요');
  assert.equal(changeNotice(expired(), waiting({ pressed: true })), '그 사이 상태가 바뀌었어요. 다시 확인해 주세요.');
  assert.equal(changeNotice(cancelBase(waiting({ pressed: true })), waiting({ pressed: true })), '그 사이 상태가 바뀌었어요. 다시 확인해 주세요.', '취소의 기준값에는 견적이 없어요: 요금이 바뀌었다고 하지 않아요');
  // 취소: 다른 탭에서 취소하고 다시 신청해 내 누름 횟수만 바뀜 (견적도 바뀌었을 수 있다)
  assert.equal(changeNotice(cancelBase(myPress(1, { quote: PAID(4900) })), myPress(2, { quote: PAID(3900) })), '그 사이 상태가 바뀌었어요. 다시 확인해 주세요.', '취소 뒤에는 요금 문장을 쓰지 않아요');
  assert.equal(changeNotice(cancelBase(myPress(1)), myPress(2)), '그 사이 상태가 바뀌었어요. 다시 확인해 주세요.');
  // 5) 409 본문의 connection 이 null (줄이 없는 열린 대화방)
  assert.equal(changeNotice(waiting(), null), '그 사이 상태가 바뀌었어요. 다시 확인해 주세요.');
});

test('confirmText: the confirm sentence for a real partner vs. a virtual profile (trial), paid vs. free — four branches, and 0원 is paid', () => {
  // 실제 상대: 상대도 눌러야 연결·결제된다. 화면은 상대가 먼저 눌렀는지 모르므로, 이미 눌렀으면 바로 연결된다는 말도 함께 한다
  assert.equal(confirmText(PAID(4900), false), '4,900원 모의 결제로 연결을 신청할까요? 상대도 누르면 그때 결제돼요 (상대가 이미 눌렀다면 바로 연결되고 결제돼요).');
  assert.equal(confirmText(FREE, false), '무료로 연결을 신청할까요? 상대도 누르면 대화방이 열려요 (상대가 이미 눌렀다면 바로 열려요).');
  // 가상 프로필: 내가 누르는 순간 연결되고 장부 줄이 남는다
  assert.equal(confirmText(PAID(4900), true), '4,900원 모의 결제로 연결할까요? 가상 프로필이라 누르면 바로 연결되고 그때 결제돼요.');
  assert.equal(confirmText(FREE, true), '무료로 연결할까요? 가상 프로필이라 누르면 바로 대화방이 열려요.');
  assert.equal(confirmText(PAID(0), false), '0원 모의 결제로 연결을 신청할까요? 상대도 누르면 그때 결제돼요 (상대가 이미 눌렀다면 바로 연결되고 결제돼요).');
  assert.equal(confirmText(PAID(0), true), '0원 모의 결제로 연결할까요? 가상 프로필이라 누르면 바로 연결되고 그때 결제돼요.');
  assert.equal(confirmText(PAID(4900), undefined), '4,900원 모의 결제로 연결을 신청할까요? 상대도 누르면 그때 결제돼요 (상대가 이미 눌렀다면 바로 연결되고 결제돼요).', 'trial 이 true 일 때만 가상 프로필 문장');
});

test('confirmOkLabel: the OK button of the press confirm window — 연결하기 for a virtual profile (the sentence asks 연결할까요?), 신청하기 for a real partner', () => {
  assert.equal(confirmOkLabel(true), '연결하기');
  assert.equal(confirmOkLabel(false), '신청하기');
  assert.equal(confirmOkLabel(undefined), '신청하기', 'trial 이 true 일 때만 연결하기');
});

test('guideNote: the payment line of the guide — a virtual profile not yet pressed (waiting or closed) says pressing connects at once; a pressed line that is still waiting (refused or not connected) and every real partner keep 상대가 누르기 전에는 결제되지 않아요.', () => {
  assert.equal(guideNote(waiting({ trial: true })), '가상 프로필이라 누르면 바로 연결돼요.');
  assert.equal(guideNote(expired({ trial: true })), '가상 프로필이라 누르면 바로 연결돼요.');
  // 가상 상대인데 누른 뒤에도 waiting 으로 남은 응답: '누르면 바로 연결돼요' 는 거짓이 된다
  assert.equal(guideNote(waiting({ trial: true, pressed: true })), '상대가 누르기 전에는 결제되지 않아요.');
  assert.equal(guideNote(waiting()), '상대가 누르기 전에는 결제되지 않아요.');
  assert.equal(guideNote(waiting({ pressed: true })), '상대가 누르기 전에는 결제되지 않아요.');
  assert.equal(guideNote(expired()), '상대가 누르기 전에는 결제되지 않아요.');
});

test('guideIntro: the first line of the guide — a real partner needs both members to press, a virtual profile (trial true) only the member; a closed line names the button it shows, [다시 연결하기]; after I pressed (waiting) it names no button', () => {
  assert.equal(guideIntro(waiting()), '대화방을 열려면 두 분 모두 [연결하기]를 눌러야 해요.');
  // 내가 신청한 뒤: 화면에는 [연결 취소] 만 있고, 상대의 단추는 [연결하기] 또는 (다시 연 회차) [다시 연결하기]
  assert.equal(guideIntro(myPress(1)), '상대도 연결을 신청하면 대화방이 열려요.');
  assert.equal(guideIntro(waiting({ pressed: true })), '상대도 연결을 신청하면 대화방이 열려요.');
  assert.equal(guideIntro(myPress(1, { trial: true })), '상대도 연결을 신청하면 대화방이 열려요.', '가상 프로필인데 누른 뒤에도 기다림인 응답');
  assert.equal(guideIntro(expired()), '대화방을 열려면 두 분 모두 [다시 연결하기]를 눌러야 해요.');
  assert.equal(guideIntro(waiting({ trial: true })), '대화방을 열려면 [연결하기]를 눌러야 해요.');
  assert.equal(guideIntro(expired({ trial: true })), '대화방을 열려면 [다시 연결하기]를 눌러야 해요.');
  assert.equal(guideIntro(waiting({ trial: undefined })), '대화방을 열려면 두 분 모두 [연결하기]를 눌러야 해요.', 'trial 이 true 일 때만 가상 프로필 문장');
});
