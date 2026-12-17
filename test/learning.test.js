import { test } from 'node:test';
import assert from 'node:assert/strict';
import { featureVector, hydrateUser } from '../server/services/features.js';
import { score, applyUpdate, feedbackReward, SIGNALS, getModel, recordSignal, initModelFromInterview } from '../server/services/learning.js';
import { explain } from '../server/services/explain.js';
import { FEATURE_KEYS } from '../public/shared/labels.js';
import { makeDb, FIXED_NOW } from './helpers.js';

const ones = () => Object.fromEntries(FEATURE_KEYS.map((k) => [k, 1]));
const flat = Object.fromEntries(FEATURE_KEYS.map((k) => [k, 0.5]));
const base = {
  keywords: ['러닝', '전시', '카페'], traits: { ei: 'E', jp: 'J', ft: 'F', hs: 'S' }, values: { contact: 'often', date: 'active' },
  lifestyle: { drink: 'sometimes', smoke: 'no' }, pref: { ageMin: 23, ageMax: 28 }, district: '수영구', job_type: 'worker',
  badge_verified: 0, birth_year: 2000,
};

test('score is 0.5 for average pair', () => {
  assert.equal(score({ w: ones(), b: 0 }, flat), 0.5);
});

test('pass on far candidate raises distance weight (centered update)', () => {
  const r = applyUpdate({ w: ones(), b: 0 }, { ...flat, distance: 0 }, 0, 1);
  assert.ok(Math.abs(r.predicted - 0.377541) < 1e-5, String(r.predicted));
  assert.ok(Math.abs(r.w.distance - 1.094385) < 1e-5, String(r.w.distance));
  assert.equal(r.w.interest, 1);
  assert.ok(Math.abs(r.b - -0.0377541) < 1e-6, String(r.b));
});

test('lrMul scales weight step but not bias', () => {
  const r = applyUpdate({ w: ones(), b: 0 }, { ...flat, distance: 0 }, 0, 2);
  assert.ok(Math.abs(r.w.distance - 1.18877) < 1e-4);
  assert.ok(Math.abs(r.b - -0.0377541) < 1e-6);
});

test('pass reason adds +0.3 and weights clip to [-3,3]', () => {
  const m = { w: { ...ones(), distance: 2.9 }, b: 0 };
  assert.equal(applyUpdate(m, flat, 0, 1, 'distance').w.distance, 3);
  assert.ok(Math.abs(applyUpdate({ w: ones(), b: 0 }, flat, 0, 1, 'interest').w.interest - 1.3) < 1e-9);
  assert.equal(applyUpdate({ w: ones(), b: 0 }, flat, 0, 1, 'none').w.interest, 1);
  const low = applyUpdate({ w: { ...ones(), age: -2.99 }, b: 0 }, { ...flat, age: 1 }, 0, 50);
  assert.equal(low.w.age, -3);
});

test('signals and feedback reward', () => {
  assert.deepEqual(SIGNALS.accept, { r: 1, lr: 1 });
  assert.deepEqual(SIGNALS.pass, { r: 0, lr: 1 });
  assert.deepEqual(SIGNALS.interest, { r: 0.8, lr: 0.5 });
  assert.equal(feedbackReward(4, false), 0.75);
  assert.equal(feedbackReward(5, true), 1);
  assert.equal(feedbackReward(1, true), 0.25);
});

test('featureVector computes each feature in [0,1]', () => {
  const c = { ...base, keywords: ['러닝', '전시', '카페', '요가'], traits: { ei: 'E', jp: 'P', ft: 'F', hs: 'S' }, badge_verified: 1, birth_year: 1999 };
  const phi = featureVector(base, c, 2026);
  assert.equal(phi.interest, 0.75);
  assert.equal(phi.personality, 0.75);
  assert.equal(phi.values, 1);
  assert.equal(phi.age, 1);
  assert.equal(phi.distance, 1);
  assert.equal(phi.lifestyle, 1);
  assert.equal(phi.job, 1);
  assert.equal(phi.verified, 1);
  const far = featureVector(base, { ...base, district: '강서구', birth_year: 1995, lifestyle: { drink: 'no', smoke: 'yes' }, job_type: 'student' }, 2026);
  assert.ok(far.distance < 0.5);
  assert.ok(Math.abs(far.age - 0.4) < 1e-9); // 31세, 선호 최대 28세보다 3 많음 → 1-3/5
  assert.equal(far.lifestyle, 0.25);
  assert.equal(far.job, 0);
});

test('featureVector treats missing fields as neutral 0.5', () => {
  const phi = featureVector({ district: '수영구' }, { district: '수영구' }, 2026);
  assert.equal(phi.interest, 0.5);
  assert.equal(phi.personality, 0.5);
  assert.equal(phi.distance, 1);
});

test('hydrateUser parses JSON columns and maps vals to values', () => {
  const u = hydrateUser({ id: 1, keywords: '["러닝"]', traits: '{"ei":"E"}', vals: '{"contact":"often"}', lifestyle: '{}', pref: '{}', availability: '{"sat":["lunch"]}' });
  assert.deepEqual(u.keywords, ['러닝']);
  assert.deepEqual(u.values, { contact: 'often' });
  assert.deepEqual(u.availability, { sat: ['lunch'] });
});

test('recordSignal persists weights and learning event', () => {
  const db = makeDb();
  db.prepare("insert into users(nickname, gender, birth_year, district, job_type, created_at) values ('a','M',2000,'수영구','worker',0)").run();
  db.prepare("insert into users(nickname, gender, birth_year, district, job_type, created_at) values ('b','F',2000,'기장군','worker',0)").run();
  assert.deepEqual(getModel(db, 1), { w: ones(), b: 0 });
  const r = recordSignal(db, { userId: 1, candidateId: 2, signal: 'pass', r: 0, lrMul: 1, passReason: 'distance', phi: { ...flat, distance: 0 }, now: FIXED_NOW });
  assert.ok(r.after.w.distance > 1.3);
  assert.ok(Math.abs(getModel(db, 1).w.distance - r.after.w.distance) < 1e-12);
  const ev = db.prepare('select * from learning_events').get();
  assert.equal(ev.signal, 'pass');
  assert.equal(ev.pass_reason, 'distance');
  assert.equal(JSON.parse(ev.weights_before).distance, 1);
});

test('initModelFromInterview boosts chosen features to 1.5', () => {
  const m = initModelFromInterview(['distance', 'interest']);
  assert.equal(m.w.distance, 1.5);
  assert.equal(m.w.interest, 1.5);
  assert.equal(m.w.age, 1);
  assert.equal(m.b, 0);
});

test('explain names shared keywords and same district', () => {
  // 성격·연애관·생활·신분은 다르게 해서 관심사와 거리만 두드러지게 합니다.
  const c = { ...base, keywords: ['러닝', '전시', '카페', '요가'], traits: { ei: 'I', jp: 'P', ft: 'T', hs: 'H' },
    values: { contact: 'rarely', date: 'calm' }, lifestyle: { drink: 'often', smoke: 'yes' }, job_type: 'student', birth_year: 1995 };
  const e = explain({ w: ones(), b: 0 }, featureVector(base, c, 2026), base, c);
  assert.match(e.sentence, /러닝/);
  assert.match(e.sentence, /수영구/);
  assert.ok(e.top.length >= 1 && e.top.length <= 3);
  assert.ok(e.top.every((t) => t.contribution > 0 && t.label && t.text));
});

test('explain falls back when nothing positive', () => {
  const zero = Object.fromEntries(FEATURE_KEYS.map((k) => [k, 0]));
  const e = explain({ w: ones(), b: 0 }, zero, base, base);
  assert.equal(e.top.length, 0);
  assert.equal(e.sentence, '새로운 인연을 시험해 볼게요');
});

test('explain never praises a feature that is bad for this pair', () => {
  const u = { ...base, district: '강서구' };
  const c = { ...base, district: '기장군', keywords: ['게임'] };
  const model = { w: { ...ones(), distance: -1, interest: -1 }, b: 0 };
  const e = explain(model, featureVector(u, c, 2026), u, c);
  assert.doesNotMatch(e.sentence, /가까/);
  assert.doesNotMatch(e.sentence, /관심사/);
});

// ----- 관문 ① 4차-c: 추천 이유 문장은 점수가 말하는 만큼만 -----
const onlyFeature = (key) => ({ w: Object.fromEntries(FEATURE_KEYS.map((k) => [k, k === key ? 1 : 0])), b: 0 });

test('4c-12: "딱 맞아요" only when the age score is 1; a candidate a little outside the wanted range is "가까워요"', () => {
  const inside = { ...base, birth_year: 2000 }; // 26세, 원하는 23~28세 안
  const outside = { ...base, birth_year: 1997 }; // 29세, 1살 벗어남 → 점수 0.8
  const a = explain(onlyFeature('age'), featureVector(base, inside, 2026), base, inside);
  assert.equal(a.sentence, '원하는 나이대에 딱 맞아요.');
  const phi = featureVector(base, outside, 2026);
  assert.ok(phi.age > 0.5 && phi.age < 1, String(phi.age));
  const b = explain(onlyFeature('age'), phi, base, outside);
  assert.equal(b.sentence, '원하는 나이대와 가까워요.');
  assert.doesNotMatch(b.sentence, /딱 맞/);
});

test('4c-3: the verified reason says the badge exists, not that the profile can be trusted', () => {
  const c = { ...base, badge_verified: 1, badge_type: 'school' };
  const e = explain(onlyFeature('verified'), featureVector(base, c, 2026), base, c);
  assert.equal(e.sentence, '학교 인증 배지가 있어요.');
  assert.doesNotMatch(e.sentence, /믿을 수/);
});
