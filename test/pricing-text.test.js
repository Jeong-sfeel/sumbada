// 홈페이지 요금 안내 문장 (pricingLines) — 순수 함수를 실제로 돌려 갈래마다 문장 전체를 비교한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pricingLines, commaNumber } from '../public/shared/pricing-text.js';

const PAIR = '회원끼리는 두 분 모두 [연결하기]를 눌러야 연결돼요.';
const MOCK = '지금은 시연판이라 모의 결제예요. 실제 돈은 나가지 않아요.';
const DEMO = '가상 프로필과는 내가 누르면 바로 연결돼요.';
const DEMO_FREE = '가상 프로필과는 내가 누르면 바로 연결돼요. 이 체험 연결도 무료 횟수에 들어가요.';

test('pricingLines: null (the fee is off) gives no lines', () => {
  assert.deepEqual(pricingLines(null), []);
  assert.deepEqual(pricingLines(undefined), []);
});

const PAY = '[연결하기]를 누를 때 확인창에 나온 금액으로, 연결됐을 때만 결제돼요.';
const wait = (n) => `새 매칭은 ${n}일 안에 연결되지 않으면 닫혀요. 닫힌 매칭에는 요금이 없어요.`;

test('pricingLines: free count 1, demo mode on — per-member free line, "무료가 아닌 연결은 지금" amount line with the dialog sentence, member pair line, new-match wait line, mock line, demo line with the free-count sentence', () => {
  assert.deepEqual(pricingLines({ amount: 4900, freeCount: 1, waitDays: 3, demoMode: true }), [
    '회원마다 연결 1회는 무료예요.',
    `무료가 아닌 연결은 지금 1건에 4,900원이에요. ${PAY}`,
    PAIR,
    wait(3),
    MOCK,
    DEMO_FREE,
  ]);
});

test('pricingLines: demo mode off — no demo line', () => {
  assert.deepEqual(pricingLines({ amount: 4900, freeCount: 2, waitDays: 5, demoMode: false }), [
    '회원마다 연결 2회는 무료예요.',
    `무료가 아닌 연결은 지금 1건에 4,900원이에요. ${PAY}`,
    PAIR,
    wait(5),
    MOCK,
  ]);
});

test('pricingLines: free count 0 — no free line, the amount line starts with "연결은 지금", and the demo line has no free-count sentence', () => {
  assert.deepEqual(pricingLines({ amount: 12000, freeCount: 0, waitDays: 1, demoMode: true }), [
    `연결은 지금 1건에 12,000원이에요. ${PAY}`,
    PAIR,
    wait(1),
    MOCK,
    DEMO,
  ]);
  assert.deepEqual(pricingLines({ amount: 12000, freeCount: 0, waitDays: 1, demoMode: false }).length, 4);
});

test('pricingLines: amount 0 is drawn as 0원 (the numbers come from the settings, nothing is fixed)', () => {
  assert.deepEqual(pricingLines({ amount: 0, freeCount: 1, waitDays: 14, demoMode: false }), [
    '회원마다 연결 1회는 무료예요.',
    `무료가 아닌 연결은 지금 1건에 0원이에요. ${PAY}`,
    PAIR,
    wait(14),
    MOCK,
  ]);
  assert.deepEqual(pricingLines({ amount: 100000, freeCount: 10, waitDays: 7, demoMode: false })[1], `무료가 아닌 연결은 지금 1건에 100,000원이에요. ${PAY}`);
});

test("pricingLines: for free count 0 and 1, each with demo mode on and off, no line contains '첫 연결' or '그 뒤'", () => {
  for (const freeCount of [0, 1]) {
    for (const demoMode of [true, false]) {
      for (const line of pricingLines({ amount: 4900, freeCount, waitDays: 3, demoMode })) {
        assert.ok(!line.includes('첫 연결') && !line.includes('그 뒤'), line);
      }
    }
  }
});

test('commaNumber: thousands separators for whole numbers', () => {
  assert.equal(commaNumber(0), '0');
  assert.equal(commaNumber(900), '900');
  assert.equal(commaNumber(4900), '4,900');
  assert.equal(commaNumber(100000), '100,000');
  assert.equal(commaNumber(1234567), '1,234,567');
});
