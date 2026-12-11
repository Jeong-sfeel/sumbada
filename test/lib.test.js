import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayKey, addDays, weekdayOf, slotStart } from '../server/lib/time.js';
import { mulberry32, hashSeed } from '../server/lib/rng.js';
import { BUSAN_DISTRICTS, BUSAN_MAX_KM, distanceKm, midpoint } from '../server/lib/geo.js';
import { escapeHtml, inlineMarkup, safeUrl } from '../public/shared/escape.js';
import { str, int, oneOf, HttpError } from '../server/lib/http.js';
import { FIXED_NOW } from './helpers.js';

test('dayKey uses Asia/Seoul and offset', () => {
  assert.equal(dayKey(Date.parse('2026-11-20T15:30:00Z')), '2026-11-21'); // KST 00:30
  assert.equal(dayKey(FIXED_NOW), '2026-11-20');
  assert.equal(dayKey(FIXED_NOW, 2), '2026-11-22');
});

test('addDays and weekdayOf', () => {
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
  assert.equal(weekdayOf('2026-11-21'), 'sat');
  assert.equal(weekdayOf('2026-11-23'), 'mon');
});

test('slotStart is KST hour', () => {
  assert.equal(new Date(slotStart('2026-11-21', 'evening')).toISOString(), '2026-11-21T10:00:00.000Z');
  assert.equal(new Date(slotStart('2026-11-21', 'lunch')).toISOString(), '2026-11-21T03:00:00.000Z');
});

test('mulberry32 is deterministic', () => {
  const a = mulberry32(hashSeed('u1:2026-11-20'));
  const b = mulberry32(hashSeed('u1:2026-11-20'));
  const x = a();
  assert.equal(x, b());
  assert.ok(x >= 0 && x < 1);
  assert.notEqual(hashSeed('a'), hashSeed('b'));
});

test('busan geo', () => {
  assert.equal(Object.keys(BUSAN_DISTRICTS).length, 16);
  assert.ok(BUSAN_MAX_KM > 20 && BUSAN_MAX_KM < 45, String(BUSAN_MAX_KM));
  assert.ok(distanceKm(BUSAN_DISTRICTS['수영구'], BUSAN_DISTRICTS['해운대구']) < 8);
  const m = midpoint(BUSAN_DISTRICTS['수영구'], BUSAN_DISTRICTS['해운대구']);
  assert.ok(m.lat > 35 && m.lng > 129);
});

test('escape + inline markup + safeUrl', () => {
  assert.equal(escapeHtml(`<a href="x">'&`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  assert.equal(inlineMarkup('<b>*하루 1명*</b>\n추천'), '&lt;b&gt;<em>하루 1명</em>&lt;/b&gt;<br>추천');
  assert.equal(safeUrl('javascript:alert(1)'), '#');
  assert.equal(safeUrl(' JavaScript:alert(1)'), '#');
  assert.equal(safeUrl('/board'), '/board');
  assert.equal(safeUrl('#faq'), '#faq');
  assert.equal(safeUrl('https://example.com'), 'https://example.com');
  assert.equal(safeUrl(''), '#');
});

test('input validators throw HttpError 400', () => {
  assert.equal(str(' 바다 ', { min: 2, max: 12, field: 'nickname' }), '바다');
  assert.throws(() => str('a', { min: 2, max: 12, field: 'nickname' }), (e) => e instanceof HttpError && e.status === 400 && e.code === 'invalid_nickname');
  assert.equal(int('2000', { min: 1996, max: 2007, field: 'birthYear' }), 2000);
  assert.throws(() => int('1990', { min: 1996, max: 2007, field: 'birthYear' }), (e) => e.code === 'invalid_birthYear');
  assert.equal(oneOf('M', ['M', 'F'], 'gender'), 'M');
  assert.throws(() => oneOf('X', ['M', 'F'], 'gender'), (e) => e.code === 'invalid_gender');
});
