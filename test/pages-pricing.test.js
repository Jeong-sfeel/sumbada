// 서버가 미리 그리는 첫 화면 (GET /) 의 요금 안내 덩어리: 요금이 켜져 있을 때만 <main> 안에 있다.
// 덩어리의 표시는 render.js 의 pricingBlock 이 그리는 id="pricing" 로 본다 (문장 글자로는 보지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, enableFee } from './helpers.js';
import { setSetting } from '../server/services/settings.js';

const MARK = 'id="pricing"';
const mainOf = (html) => {
  const start = html.indexOf('<main id="main">');
  const end = html.indexOf('</main>', start);
  assert.ok(start >= 0 && end > start, 'the home page has a <main id="main"> … </main>');
  return html.slice(start, end);
};

test('GET /: the prerendered home page has the pricing block inside <main> only while the fee is on', async () => {
  const { db, base, close } = await startApp();
  try {
    const page = async () => (await fetch(`${base}/`)).text();
    const off = await page();
    assert.ok(!off.includes(MARK), 'no pricing block while the fee is off (default)');
    mainOf(off);
    enableFee(db);
    const on = await page();
    assert.ok(mainOf(on).includes(MARK), 'the pricing block is inside <main> while the fee is on');
    assert.equal(on.split(MARK).length - 1, 1, 'exactly one pricing block');
    setSetting(db, 'connection_fee_enabled', false);
    assert.ok(!(await page()).includes(MARK), 'no pricing block after turning the fee off');
  } finally { await close(); }
});
