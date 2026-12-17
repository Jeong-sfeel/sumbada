// 설정 화면의 순수 함수 (public/shared/settings-form.js) 가 연결 요금 네 칸을 다루는지 — 함수를 실제로 돌려 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeSettings, changedSettings, reconcileSaved, readSettingsForm } from '../public/shared/settings-form.js';

const SERVER = {
  demo_mode: true, demo_accept_rate: 0.6, interest_daily_limit: 3, birth_year_min: 1996, birth_year_max: 2007, verify_mode: 'demo',
  connection_fee_enabled: false, connection_fee_amount: 4900, connection_free_count: 1, connection_wait_days: 3,
};

test('describeSettings: the four connection rows follow the six old rows (켬/끔, 원 with commas, 회, 일)', () => {
  const lines = describeSettings({ ...SERVER, connection_fee_enabled: true });
  assert.equal(lines.length, 10);
  assert.deepEqual(lines.slice(6), ['연결 요금: 켬', '연결 요금 금액: 4,900원', '무료 연결 횟수: 1회', '연결을 기다리는 기간: 3일']);
  assert.deepEqual(describeSettings({ ...SERVER, connection_fee_amount: 0, connection_free_count: 0, connection_wait_days: 14 }).slice(6),
    ['연결 요금: 끔', '연결 요금 금액: 0원', '무료 연결 횟수: 0회', '연결을 기다리는 기간: 14일']);
});

test('describeSettings: a connection value that is not there is drawn as "-" (like the old rows)', () => {
  assert.deepEqual(describeSettings({ demo_mode: false }).slice(6), ['연결 요금: -', '연결 요금 금액: -', '무료 연결 횟수: -', '연결을 기다리는 기간: -']);
});

test('readSettingsForm: the three connection number boxes are read as numbers, the switch as a boolean, in screen order', () => {
  const raw = {
    demo_mode: true, demo_accept_rate: '0.6', interest_daily_limit: '3', birth_year_min: '1996', birth_year_max: '2007', verify_mode: 'demo',
    connection_fee_enabled: true, connection_fee_amount: '3900', connection_free_count: '0', connection_wait_days: '7',
  };
  const out = readSettingsForm(raw);
  assert.deepEqual(out.missing, []);
  assert.deepEqual(out.values, {
    demo_mode: true, demo_accept_rate: 0.6, interest_daily_limit: 3, birth_year_min: 1996, birth_year_max: 2007, verify_mode: 'demo',
    connection_fee_enabled: true, connection_fee_amount: 3900, connection_free_count: 0, connection_wait_days: 7,
  });
  assert.deepEqual(Object.keys(out.values), Object.keys(SERVER), '값의 순서는 화면 칸 순서');
  assert.equal(readSettingsForm({ ...raw, connection_fee_enabled: undefined }).values.connection_fee_enabled, false);
});

test('readSettingsForm: an empty connection number box is "no value" (null), reported by its label, not read as 0', () => {
  const raw = {
    demo_mode: true, demo_accept_rate: '0.6', interest_daily_limit: '3', birth_year_min: '1996', birth_year_max: '2007', verify_mode: 'demo',
    connection_fee_enabled: false, connection_fee_amount: '', connection_free_count: ' ', connection_wait_days: '',
  };
  const out = readSettingsForm(raw);
  assert.deepEqual(out.missing, ['연결 요금 금액', '무료 연결 횟수', '연결을 기다리는 기간']);
  assert.equal(out.values.connection_fee_amount, null);
  assert.equal(out.values.connection_free_count, null);
  assert.equal(out.values.connection_wait_days, null);
});

test('changedSettings: only the connection boxes that differ from the base are sent; an empty number (NaN) always counts as changed', () => {
  assert.deepEqual(changedSettings({ ...SERVER, connection_fee_enabled: true }, SERVER), { connection_fee_enabled: true });
  assert.deepEqual(changedSettings({ ...SERVER, connection_fee_amount: 3900, connection_wait_days: 3 }, SERVER), { connection_fee_amount: 3900 });
  assert.deepEqual(changedSettings({ ...SERVER }, SERVER), {});
  const nan = changedSettings({ ...SERVER, connection_free_count: NaN }, { ...SERVER, connection_free_count: NaN });
  assert.ok(Object.hasOwn(nan, 'connection_free_count') && Number.isNaN(nan.connection_free_count));
});

test('reconcileSaved: a connection setting someone else changed is reported by its label; the keys I sent are not', () => {
  const after = { ...SERVER, connection_fee_enabled: true, connection_fee_amount: 3900 };
  const out = reconcileSaved(SERVER, ['connection_fee_enabled'], after);
  assert.deepEqual(out.base, after);
  assert.deepEqual(out.changedByOthers, ['connection_fee_amount']);
  assert.deepEqual(out.labels, ['연결 요금 금액']);
  const all = reconcileSaved({ demo_mode: true }, ['demo_mode'], { demo_mode: true, connection_fee_enabled: false, connection_free_count: 1, connection_wait_days: 3 });
  assert.deepEqual(all.labels, ['연결 요금', '무료 연결 횟수', '연결을 기다리는 기간']);
});
