import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterMessage } from '../server/services/filter.js';
import { sendMessage, listMessages } from '../server/services/chat.js';
import { expandPattern, compareSchedules } from '../server/services/schedule.js';
import { searchPlaces } from '../server/services/places.js';
import {
  proposeAppointment, confirmAppointment, markMet, autoComplete, getAppointmentForMatch,
} from '../server/services/appointments.js';
import { submitFeedback } from '../server/services/feedback.js';
import { getTodayPick, decide, sendInterest } from '../server/services/recommend.js';
import { processDue } from '../server/services/counterpart.js';
import { setSetting } from '../server/services/settings.js';
import { seeded, makeUser, FIXED_NOW, failOnceOnQuery } from './helpers.js';

const OPTS = { delayMs: 0 };

async function matchWithDemo() {
  const db = await seeded();
  setSetting(db, 'demo_accept_rate', 1);
  const u = makeUser(db);
  const pick = getTodayPick(db, u, FIXED_NOW).pick;
  decide(db, u, pick.candidateId, 'accept', null, FIXED_NOW, OPTS);
  processDue(db, FIXED_NOW + 1, {});
  const m = db.prepare('select * from matches').get();
  return { db, u, partner: pick.candidateId, matchId: m.id };
}

test('filter masks phone, link, profanity', () => {
  const r = filterMessage('내 번호 010-1234-5678 이고 https://x.y 봐 ㅅㅂ');
  assert.equal(r.flagged, true);
  assert.deepEqual([...r.reasons].sort(), ['contact', 'link', 'profanity']);
  assert.doesNotMatch(r.text, /1234/);
  assert.doesNotMatch(r.text, /https/);
  assert.match(r.text, /●●●/);
});

test('filter masks messenger ids and leaves clean text untouched', () => {
  const r = filterMessage('카톡 아이디: bada_lover 로 연락줘');
  assert.equal(r.flagged, true);
  assert.deepEqual(r.reasons, ['contact']);
  assert.doesNotMatch(r.text, /bada_lover/);
  const clean = filterMessage('주말에 광안리 산책 어때요? 😊');
  assert.deepEqual(clean, { text: '주말에 광안리 산책 어때요? 😊', flagged: false, reasons: [] });
});

test('rejects messages over 500 chars and keeps emoji', async () => {
  const { db, u, matchId } = await matchWithDemo();
  assert.throws(() => sendMessage(db, matchId, u, 'ㄱ'.repeat(501), FIXED_NOW, OPTS), (e) => e.status === 400 && e.code === 'invalid_body');
  assert.throws(() => sendMessage(db, matchId, u, '   ', FIXED_NOW, OPTS), (e) => e.code === 'invalid_body');
  const { message } = sendMessage(db, matchId, u, '반가워요 😊🌊', FIXED_NOW, OPTS);
  assert.equal(message.body, '반가워요 😊🌊');
  assert.equal(listMessages(db, matchId, u).at(-1).body, '반가워요 😊🌊');
});

test('non participants cannot send or read', async () => {
  const { db, matchId } = await matchWithDemo();
  const stranger = makeUser(db);
  assert.throws(() => sendMessage(db, matchId, stranger, '안녕', FIXED_NOW, OPTS), (e) => e.status === 403);
  assert.throws(() => listMessages(db, matchId, stranger), (e) => e.status === 403);
});

test('demo partner replies after delay with a fallback message', async () => {
  const { db, u, partner, matchId } = await matchWithDemo();
  const sent = sendMessage(db, matchId, u, '안녕하세요! 반가워요', FIXED_NOW, OPTS);
  assert.equal(sent.filtered.flagged, false);
  processDue(db, FIXED_NOW + 5, {});
  const msgs = listMessages(db, matchId, u, sent.message.id);
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].sender_id, partner);
  assert.ok(msgs[0].body.length > 0);
});

test('expandPattern lists the next 7 days in order', () => {
  assert.deepEqual(expandPattern({ sat: ['evening', 'lunch'], mon: ['lunch'] }, '2026-11-20'), ['2026-11-21|lunch', '2026-11-21|evening', '2026-11-23|lunch']);
});

test('compareSchedules intersects weekly patterns over next 7 days', () => {
  const s = compareSchedules({ sat: ['afternoon'], sun: ['evening'] }, { sat: ['afternoon', 'evening'] }, '2026-11-20');
  assert.deepEqual(s, ['2026-11-21|afternoon']);
  assert.deepEqual(compareSchedules({}, { sat: ['lunch'] }, '2026-11-20'), []);
});

test('searchPlaces orders by distance to midpoint and only public visible', async () => {
  const db = await seeded();
  const r = searchPlaces(db, '수영구', '해운대구');
  assert.equal(r.length, 3);
  assert.ok(['수영구', '해운대구'].includes(r[0].district), r[0].district);
  for (let i = 1; i < r.length; i++) assert.ok(r[i - 1].distanceKm <= r[i].distanceKm);
  db.prepare('update venues set visible=0 where id=?').run(r[0].id);
  assert.ok(!searchPlaces(db, '수영구', '해운대구').some((p) => p.id === r[0].id));
  const cafes = searchPlaces(db, '수영구', '해운대구', '카페', 5);
  assert.ok(cafes.length > 0 && cafes.every((p) => p.kind === '카페'));
});

test('appointment lifecycle to feedback updates weights', async () => {
  const { db, u, matchId } = await matchWithDemo();
  const venue = searchPlaces(db, '수영구', '수영구', '식당', 1)[0];
  const appt = proposeAppointment(db, matchId, u, { slotKey: '2026-11-21|evening', venueId: venue.id }, FIXED_NOW, OPTS);
  assert.equal(appt.status, 'proposed');
  assert.throws(() => submitFeedback(db, appt.id, u, { rating: 5, again: true, tags: [] }, FIXED_NOW), (e) => e.code === 'not_done');
  processDue(db, FIXED_NOW + 5, {});
  assert.equal(getAppointmentForMatch(db, matchId).status, 'confirmed');
  const met = markMet(db, appt.id, u, FIXED_NOW);
  assert.equal(met.status, 'done');
  const fb = submitFeedback(db, appt.id, u, { rating: 5, again: true, tags: ['대화가 잘 통해요'], comment: '즐거웠어요' }, FIXED_NOW);
  assert.notDeepEqual(fb.after.w, fb.before.w);
  assert.equal(db.prepare("select count(*) c from learning_events where signal='feedback'").get().c, 1);
  assert.throws(() => submitFeedback(db, appt.id, u, { rating: 4, again: false, tags: [] }, FIXED_NOW), (e) => e.code === 'already_submitted');
  assert.throws(() => submitFeedback(db, appt.id, u, { rating: 9, again: false, tags: [] }, FIXED_NOW), (e) => e.status === 400);
});

test('propose validates slot and venue', async () => {
  const { db, u, matchId } = await matchWithDemo();
  assert.throws(() => proposeAppointment(db, matchId, u, { slotKey: 'bad', venueId: 1 }, FIXED_NOW, OPTS), (e) => e.code === 'invalid_slot');
  assert.throws(() => proposeAppointment(db, matchId, u, { slotKey: '2026-11-19|evening', venueId: 1 }, FIXED_NOW, OPTS), (e) => e.code === 'invalid_slot');
  assert.throws(() => proposeAppointment(db, matchId, u, { slotKey: '2026-11-21|evening', venueId: 9999 }, FIXED_NOW, OPTS), (e) => e.code === 'invalid_venue');
});

test('markMet requires confirmed and respects demo mode timing', async () => {
  const { db, u, matchId } = await matchWithDemo();
  const appt = proposeAppointment(db, matchId, u, { slotKey: '2026-11-21|evening', venueId: 1 }, FIXED_NOW, OPTS);
  assert.throws(() => markMet(db, appt.id, u, FIXED_NOW), (e) => e.code === 'not_confirmed');
  processDue(db, FIXED_NOW + 5, {});
  setSetting(db, 'demo_mode', false);
  assert.throws(() => markMet(db, appt.id, u, FIXED_NOW), (e) => e.status === 409 && e.code === 'too_early');
});

test('autoComplete moves past confirmed appointments to done', async () => {
  const { db, u, matchId } = await matchWithDemo();
  const appt = proposeAppointment(db, matchId, u, { slotKey: '2026-11-21|lunch', venueId: 1 }, FIXED_NOW, OPTS);
  processDue(db, FIXED_NOW + 5, {});
  assert.equal(autoComplete(db, FIXED_NOW), 0);
  assert.equal(autoComplete(db, Date.parse('2026-11-21T04:00:00Z')), 1);
  const now = getAppointmentForMatch(db, matchId);
  assert.equal(now.status, 'done');
  assert.equal(now.id, appt.id);
});

test('real partner must confirm manually', async () => {
  const db = await seeded();
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  sendInterest(db, a, b, FIXED_NOW, OPTS);
  const matchId = sendInterest(db, b, a, FIXED_NOW, OPTS).matchId;
  const appt = proposeAppointment(db, matchId, a, { slotKey: '2026-11-22|lunch', venueId: 2 }, FIXED_NOW, OPTS);
  processDue(db, FIXED_NOW + 5, {});
  assert.equal(getAppointmentForMatch(db, matchId).status, 'proposed');
  assert.equal(confirmAppointment(db, appt.id, b).status, 'confirmed');
});

test('filter masks email addresses and leaves English words like online alone', () => {
  const r = filterMessage('메일은 bada.lover@gmail.com 으로 주세요');
  assert.equal(r.flagged, true);
  assert.deepEqual(r.reasons, ['contact']);
  assert.doesNotMatch(r.text, /gmail/);
  assert.equal(filterMessage('online shopping 좋아해요').flagged, false);
  assert.equal(filterMessage('Kakao friends 굿즈 모아요').flagged, false);
});

// ----- 관문 ① 4차 -----
test('C2: the filter masks international Korean mobile numbers, landline and representative numbers', () => {
  for (const phone of ['+82 10-1234-4444', '+82 10 1234 4444', '82-10-1234-4444', '+821012344444', '+82-010-1234-4444', '+82 (0)10-1234-4444',
    '02-123-4444', '02-1234-4444', '051-123-4444', '051-1234-4444', '070-1234-4444', '031.123.4444', '0511234444', '1588-4444', '1544-4444', '1600.4444']) {
    const r = filterMessage(`연락은 ${phone} 로 주세요`);
    assert.equal(r.flagged, true, phone);
    assert.deepEqual(r.reasons, ['contact'], phone);
    assert.equal(r.text, '연락은 ●●● 로 주세요', phone);
  }
});

test('C2: the filter leaves ordinary numbers alone (prices, dates, times, counts)', () => {
  for (const text of ['2026-12-14', '15000원', '3시 30분', '12월 14일 오후 3시에 봐요', '2026.12.14 15:30', '1,500원이에요', '12/14 3:30', '10-20% 할인', '82점 받았어요',
    '키 182 몸무게 75', '0.5km 걸어요', '2026-02-12', '02-12', '1588 말고 1600', '약속 시간 02:30', '3만 5천원', '1월 2일 03:30', '2026년 5월 12일 12시 30분']) {
    const r = filterMessage(text);
    assert.deepEqual(r, { text, flagged: false, reasons: [] }, text);
  }
});

test('4c-4: the filter masks links without http(s):// or www. (common domains, short links, paths) and leaves ordinary dotted text alone', () => {
  for (const link of ['open.kakao.com/o/abc', 'instagram.com/someone', 'example.co.kr/page', 'naver.me/abc123', 'example.com', 'EXAMPLE.COM/Path', 'my-site.net?x=1', 'blog.example.org']) {
    const r = filterMessage(`여기 ${link} 로 와요`);
    assert.equal(r.flagged, true, link);
    assert.deepEqual(r.reasons, ['link'], link);
    assert.equal(r.text, '여기 ●●● 로 와요', link);
  }
  assert.equal(filterMessage('example.com에서 봐요').text, '●●●에서 봐요');
  for (const text of ['3.5점 받았어요', 'v1.2 버전이에요', '오후 2.30에 봐요', '몸무게 70.5kg', '1.5배 빨라요', 'it.Me too', 'Node.js 써요', 'photo.jpg 보냈어요', 'e.g. 이런 거요', '2026.12.14 15:30', '맛집이에요.좋아요']) {
    assert.deepEqual(filterMessage(text), { text, flagged: false, reasons: [] }, text);
  }
});

test('B3: proposing an appointment is one transaction: if saving the new proposal fails, the earlier proposal is not cancelled', async () => {
  const { db, u, matchId } = await matchWithDemo();
  const first = proposeAppointment(db, matchId, u, { slotKey: '2026-11-21|evening', venueId: 1 }, FIXED_NOW, OPTS);
  failOnceOnQuery(db, /insert into appointments/);
  assert.throws(() => proposeAppointment(db, matchId, u, { slotKey: '2026-11-22|lunch', venueId: 1 }, FIXED_NOW + 1, OPTS), /injected failure/);
  assert.equal(db.prepare('select status from appointments where id=?').get(first.id).status, 'proposed', 'the old proposal was cancelled although the new one was not saved');
  assert.equal(db.prepare('select count(*) c from appointments').get().c, 1);
  assert.equal(db.isTransaction, false);
});

test('B3: if queueing the demo partner reply fails, the new proposal is not saved and the old one stays', async () => {
  const { db, u, matchId } = await matchWithDemo();
  const first = proposeAppointment(db, matchId, u, { slotKey: '2026-11-21|evening', venueId: 1 }, FIXED_NOW, OPTS);
  failOnceOnQuery(db, /insert into demo_queue/);
  assert.throws(() => proposeAppointment(db, matchId, u, { slotKey: '2026-11-22|lunch', venueId: 1 }, FIXED_NOW + 1, OPTS), /injected failure/);
  assert.equal(db.prepare('select count(*) c from appointments').get().c, 1, 'the new proposal was saved without its demo reply');
  assert.equal(db.prepare('select status from appointments where id=?').get(first.id).status, 'proposed');
});

test('B3: confirming is one transaction: if setting the confirmed status fails, the partner confirmation is not saved either', async () => {
  const db = await seeded();
  const a = makeUser(db, { gender: 'M', seeking: 'F' });
  const b = makeUser(db, { gender: 'F', seeking: 'M' });
  sendInterest(db, a, b, FIXED_NOW, OPTS);
  const matchId = sendInterest(db, b, a, FIXED_NOW, OPTS).matchId;
  const appt = proposeAppointment(db, matchId, a, { slotKey: '2026-11-22|lunch', venueId: 2 }, FIXED_NOW, OPTS);
  failOnceOnQuery(db, /update appointments set status='confirmed'/);
  assert.throws(() => confirmAppointment(db, appt.id, b), /injected failure/);
  const row = db.prepare('select confirmed_a, confirmed_b, status from appointments where id=?').get(appt.id);
  assert.deepEqual({ ...row }, { confirmed_a: 1, confirmed_b: 0, status: 'proposed' });
  assert.equal(confirmAppointment(db, appt.id, b).status, 'confirmed'); // 다시 하면 된다
});
