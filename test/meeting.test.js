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
import { seeded, makeUser, FIXED_NOW } from './helpers.js';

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
