// 연결 요금 — 관리자 화면 (설정 네 칸, 대시보드 묶음, 백업 안내), 홈페이지 요금 안내, 운영 문서 (ADMIN_GUIDE·README) 의 문장.
//  - 대시보드 묶음 (connectionStatsHtml) 과 홈페이지 (renderSite) 는 함수를 실제로 돌려 본다.
//  - 설정·백업 화면 (브라우저 전용) 은 소스 글자를 보는 시험이다 (이름에 '[소스 확인]'). 단추를 눌러 보는 시험이 아니다.
//  - 문서 시험은 문서에 그 문장이 있는지만 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderSite } from '../public/assets/js/site/render.js';
import { pricingLines } from '../public/shared/pricing-text.js';
import { escapeHtml } from '../public/shared/escape.js';
import { connectionStatsHtml } from '../public/assets/js/admin/pages/dashboard.js';
import { DEFAULT_SITE_DOC } from '../server/seed/site-content.js';

const root = join(import.meta.dirname, '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const page = (name) => read(`public/assets/js/admin/pages/${name}.js`);
const slice = (src, from, to) => {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `못 찾음: ${from}`);
  const b = to ? src.indexOf(to, a + from.length) : src.length;
  assert.ok(b > a, `못 찾음: ${to}`);
  return src.slice(a, b);
};
const before = (text, first, second, msg) => {
  const a = text.indexOf(first);
  const b = text.indexOf(second);
  assert.ok(a >= 0, `못 찾음: ${first}`);
  assert.ok(b >= 0, `못 찾음: ${second}`);
  assert.ok(a < b, msg || `${first} 가 ${second} 보다 앞에 있어야 해요`);
};
const clone = () => structuredClone(DEFAULT_SITE_DOC);
const PRICING = { amount: 4900, freeCount: 1, waitDays: 3, demoMode: true };

// ------------------------------------------------------------------ 설정 화면
test('[소스 확인] settings.js: the four connection boxes are in the form with the server ranges (amount 0~100000, free count 0~10, wait days 1~14, step 1)', () => {
  const src = page('settings');
  assert.ok(src.includes('<input type="checkbox" name="connection_fee_enabled"${s.connection_fee_enabled ? \' checked\' : \'\'}>'));
  assert.ok(src.includes('type="number" name="connection_fee_amount" min="0" max="100000" step="1"'));
  assert.ok(src.includes('type="number" name="connection_free_count" min="0" max="10" step="1"'));
  assert.ok(src.includes('type="number" name="connection_wait_days" min="1" max="14" step="1"'));
});

test('[소스 확인] settings.js: the save reads the four boxes through readSettingsForm, and fillForm refills all four', () => {
  const src = page('settings');
  const read4 = slice(src, 'readSettingsForm({', '});');
  for (const part of ['connection_fee_enabled: f.connection_fee_enabled.checked', 'connection_fee_amount: f.connection_fee_amount.value', 'connection_free_count: f.connection_free_count.value', 'connection_wait_days: f.connection_wait_days.value']) {
    assert.ok(read4.includes(part), part);
  }
  const fill = slice(src, 'function fillForm(values) {', '\n  }');
  for (const part of ['form.connection_fee_enabled.checked = Boolean(values.connection_fee_enabled);', 'form.connection_fee_amount.value = values.connection_fee_amount;', 'form.connection_free_count.value = values.connection_free_count;', 'form.connection_wait_days.value = values.connection_wait_days;']) {
    assert.ok(fill.includes(part), part);
  }
});

test('[소스 확인] settings.js: turning the fee off asks first with the exact sentence; the request body (with its base) is built before the dialog, and the dialog comes before the PUT', () => {
  const src = page('settings');
  const save = slice(src, "form.addEventListener('submit'", '\n  });\n}');
  assert.ok(save.includes("if (changed.connection_fee_enabled === false) {"), '끄는 저장일 때만 묻는다');
  assert.ok(save.includes("message: '연결 요금을 끄면 기다리는 중이거나 닫힌 매칭의 대화방이 모두 요금 없이 열려요. 다시 켜도 이미 열린 대화방은 열린 채예요.'"));
  assert.ok(!page('settings').includes('되돌릴 수 없어요'));
  before(save, 'const changed = changedSettings(values, base)', 'confirmDialog(');
  before(save, "const request = { method: 'PUT', body: { ...changed, base: pickKeys(base, Object.keys(changed)) } };", 'confirmDialog(', '기준값은 확인창을 띄우기 전에 잡는다');
  before(save, 'confirmDialog(', "await api('/api/admin/settings', request)");
  assert.ok(save.includes("const r = await api('/api/admin/settings', request);"), '보내는 것은 확인창 전에 만든 본문');
  const ask = slice(save, 'if (changed.connection_fee_enabled === false) {', 'setBusy(true)');
  assert.ok(ask.includes('if (!ok || !ctx.isActive()) return;'), '취소하거나 화면을 떠났으면 보내지 않는다');
  // 확인창이 열린 동안 다른 저장이 시작되지 않게, 확인창은 gate 를 잡은 뒤 try 안에 있다 (취소해도 finally 가 gate 를 푼다)
  before(save, 'gate.tryStart()', 'confirmDialog(');
  assert.ok(/finally \{ gate\.end\(\);/.test(save));
  assert.ok(src.includes("import { $, $$, esc, toast, confirmDialog } from '../../common/dom.js';"));
});

test('[소스 확인] settings.js, dashboard.js and render.js do not write the default amount as text (4,900 / 4900 come from the settings); the amount box is still there', () => {
  for (const f of ['public/assets/js/admin/pages/settings.js', 'public/assets/js/admin/pages/dashboard.js', 'public/assets/js/site/render.js']) {
    const src = read(f);
    assert.ok(!src.includes('4,900') && !src.includes('4900'), f);
  }
  assert.ok(page('settings').includes('name="connection_fee_amount"'));
  assert.ok(page('dashboard').includes('connectionStatsHtml(s.connections)'));
  assert.ok(read('public/assets/js/site/render.js').includes('pricingLines('));
});

// ------------------------------------------------------------------ 대시보드 묶음
const ZERO = { enabled: false, waiting: { real: 0, demo: 0 }, connected: { real: 0, demo: 0 }, expired: { real: 0, demo: 0 }, paid: { count: 0, sum: 0 }, trialPaid: { count: 0, sum: 0 }, free: { real: 0, trial: 0 } };
const OFF_ONLY = '연결 요금이 꺼져 있어요.';
const NOTE = '모의 결제 합계이며 실제 입금이 아니에요';

test('connectionStatsHtml: no stats, or the fee off with every count 0 -> the title and only "연결 요금이 꺼져 있어요." (no table, no note)', () => {
  for (const c of [undefined, null, ZERO]) {
    const html = connectionStatsHtml(c);
    assert.ok(html.includes('연결 요금 (모의 결제)'));
    assert.ok(html.includes(OFF_ONLY));
    assert.ok(!html.includes('<table') && !html.includes(NOTE));
  }
});

test('connectionStatsHtml: the fee on -> the title with the note next to it, waiting / connected / closed split real and virtual, paid and trial paid with count and sum, free connections real and trial', () => {
  const c = { enabled: true, waiting: { real: 1, demo: 2 }, connected: { real: 3, demo: 4 }, expired: { real: 5, demo: 6 }, paid: { count: 2, sum: 9800 }, trialPaid: { count: 1, sum: 4900 }, free: { real: 7, trial: 8 } };
  const html = connectionStatsHtml(c);
  before(html, '연결 요금 (모의 결제)', NOTE, '제목 옆에 안내');
  assert.ok(!html.includes(OFF_ONLY));
  const row = (label, ...cells) => `<tr><th scope="row">${label}</th>${cells.map((x) => `<td class="num">${x}</td>`).join('')}</tr>`;
  for (const r of [row('기다리는 중', 1, 2), row('연결됨', 3, 4), row('닫힘', 5, 6), row('실제 회원 유료 결제', '2건', '9,800원'), row('체험 유료 결제 (가상 상대)', '1건', '4,900원'), row('무료 연결', '7건', '8건')]) {
    assert.ok(html.includes(r), r);
  }
  for (const head of ['<th scope="col">실제 회원끼리</th>', '<th scope="col">가상 상대</th>', '<th scope="col">건수</th>', '<th scope="col">합계</th>', '<th scope="col">실제 회원끼리</th><th scope="col">체험 (가상 상대)</th>']) assert.ok(html.includes(head), head);
  assert.ok(!html.includes('매출'));
  assert.equal(html.split('입금').length - 1, 1, "'입금' 은 '실제 입금이 아니에요' 안내에만");
});

test('connectionStatsHtml: the fee off but with records -> the numbers are drawn, with "연결 요금이 꺼져 있어요." above them', () => {
  const html = connectionStatsHtml({ ...ZERO, connected: { real: 2, demo: 0 } });
  assert.ok(html.includes(OFF_ONLY) && html.includes('<table'));
  before(html, OFF_ONLY, '<table');
  assert.ok(html.includes('<tr><th scope="row">연결됨</th><td class="num">2</td><td class="num">0</td></tr>'));
});

test('connectionStatsHtml: a value that is not a number (text or missing) is drawn as "-", not as 0 and not as the text', () => {
  const html = connectionStatsHtml({ ...ZERO, enabled: true, waiting: { real: '<b>x</b>', demo: undefined } });
  assert.ok(!html.includes('<b>x</b>') && !html.includes('&lt;b&gt;'));
  assert.ok(html.includes('<tr><th scope="row">기다리는 중</th><td class="num">-</td><td class="num">-</td></tr>'));
});

test('[소스 확인] dashboard.js: every number cell of the group goes through esc(...)', () => {
  const src = page('dashboard');
  const fn = slice(src, 'export function connectionStatsHtml(c) {', '\n}\n');
  assert.ok(fn.includes("const num = (v) => esc(Number.isFinite(v) ? commaNumber(v) : '-');"));
  assert.ok(fn.includes('<td class="num">${num(v)}'), '칸은 num(v) 로만 그린다');
  assert.equal(fn.split('<td').length - 1, 1, '<td 를 만드는 곳은 cell 한 곳');
});

// ------------------------------------------------------------------ 홈페이지 요금 안내
test('renderSite: pricing null (fee off) or missing -> no pricing block', () => {
  for (const ctx of [{}, { pricing: null }, { pricing: null, preview: 'draft' }]) {
    const { main } = renderSite(clone(), ctx);
    assert.ok(!main.includes('요금 안내') && !main.includes('id="pricing"'));
    assert.ok(main.includes('id="faq"'), '다른 섹션은 그대로');
  }
});

test('renderSite: pricing on -> one block titled 요금 안내 whose lines are exactly pricingLines(pricing), right before the FAQ section; the preview draws the same block', () => {
  for (const ctx of [{ pricing: PRICING }, { pricing: PRICING, preview: 'draft' }]) {
    const { main } = renderSite(clone(), ctx);
    assert.equal(main.split('id="pricing"').length - 1, 1);
    const block = slice(main, '<section class="section" id="pricing"', '</section>');
    assert.ok(block.includes('<h2 id="pricing-title">요금 안내</h2>'));
    const items = [...block.matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1]);
    assert.deepEqual(items, pricingLines(PRICING).map((l) => escapeHtml(l)));
    assert.equal(items.length, 6);
    before(main, 'id="pricing"', 'id="faq"');
    before(main, 'id="notice"', 'id="pricing"');
  }
});

test('renderSite: the block is placed before contact when FAQ is hidden, and at the end of the page when neither FAQ nor contact is shown', () => {
  const d = clone();
  d.sections.find((s) => s.type === 'faq').visible = false;
  const a = renderSite(d, { pricing: PRICING }).main;
  before(a, 'id="pricing"', 'id="contact"');
  d.sections = d.sections.filter((s) => s.type !== 'contact');
  const b = renderSite(d, { pricing: PRICING }).main;
  assert.ok(b.includes('id="pricing"') && b.includes('id="notice"'));
  assert.equal(b.indexOf('<section', b.indexOf('id="pricing"')), -1, '요금 안내 뒤에 다른 섹션이 없다 (맨 끝)');
  assert.ok(b.lastIndexOf('id="pricing"') > b.lastIndexOf('id="notice"'));
  d.sections = [];
  assert.ok(renderSite(d, { pricing: PRICING }).main.includes('id="pricing"'), '섹션이 하나도 없어도 그린다');
});

test('renderSite: values in the pricing lines are escaped', () => {
  const { main } = renderSite(clone(), { pricing: { amount: '<img src=x>', freeCount: 0, waitDays: '"3', demoMode: false } });
  assert.ok(!main.includes('<img src=x>'));
  assert.ok(main.includes('&lt;img src=x&gt;') && main.includes('&quot;3일'));
});

// ------------------------------------------------------------------ 백업 화면의 되돌리기 안내
test('[소스 확인] backup.js: the restore help adds the two connection facts (fee off in the restored settings opens the rooms; an old member backup without the connection tables empties the connection records) after the sentences pinned before', () => {
  const src = page('backup');
  const help = slice(src, '<p class="muted small mt-2">백업 파일에 든 표를 바꿔요.', '</p>');
  const feeOff = '되돌린 설정에서 연결 요금이 꺼져 있으면 연결 전인 대화방이 요금 없이 열려요.';
  const oldBackup = '연결 표가 하나도 없는 옛 회원 포함 백업도 되돌려요. 이때 연결 기록과 모의 결제 내역은 비고, 되돌린 매칭의 대화방은 요금 없이 열려요.';
  assert.ok(help.includes(feeOff) && help.includes(oldBackup));
  before(help, '회원 정보가 든 백업으로 되돌리면 처리 완료 후 1년이 지난 문의는 되돌린 직후 다시 지워요.', feeOff);
  before(help, feeOff, oldBackup);
});

// ------------------------------------------------------------------ 운영 문서
test('the admin guide: the settings table has the four connection rows with their defaults (끔, 4,900원, 1회, 3일) and ranges', () => {
  const g = read('docs/ADMIN_GUIDE.md');
  const rows = g.split('\n').filter((l) => /^\| (연결 요금 \(모의 결제\)|연결 요금 금액|무료 연결 횟수|연결을 기다리는 기간) \|/.test(l));
  assert.equal(rows.length, 4);
  assert.ok(rows[0].includes('기본값은 끔'));
  assert.ok(rows[1].includes('기본값 4,900원') && rows[1].includes('0~100,000원'));
  assert.ok(rows[2].includes('기본값 1회') && rows[2].includes('0~10회'));
  assert.ok(rows[3].includes('기본값 3일') && rows[3].includes('1~14일'));
});

test('the admin guide: the connection fee part says what turning it on and off does, the 0원 case, what changing the amount, free count or wait days does, the homepage block, the dashboard group, the audit record and the demo deploy', () => {
  const g = read('docs/ADMIN_GUIDE.md');
  const part = slice(g, '### 연결 요금 (모의 결제)', '\n## ');
  for (const s of [
    '켜 둔 동안 생긴 매칭은 두 회원이 모두 [연결하기]를 눌러야 대화방이 열리고, 눌러서 연결되면 회원마다 모의 결제 한 줄이 남아요.',
    '켜기 전에 생긴 매칭은 그대로 열려 있어요.',
    '금액을 0원으로 정해도 무료 횟수가 남은 회원은 무료(무료 횟수를 써요), 남지 않은 회원은 0원 결제로 기록돼요.',
    '기다리는 기간 안에 연결되지 않으면 닫혀요. 닫힌 매칭에는 결제가 없어요.',
    '금액·무료 횟수를 바꿔도 이미 누른 회원의 금액은 그대로이고, 아직 누르지 않은 회원의 금액만 바뀌어요. 기다리는 기간을 바꿔도 이미 정해진 마감은 그대로예요.',
    '켬 → 끔으로 저장하면 같은 저장에서 기다리는 중이거나 닫힌 매칭이 모두 연결됨으로 바뀌어 대화방이 요금 없이 열려요 (모의 결제 줄은 생기지 않아요).',
    '다시 켜도 그 대화방은 열린 채예요.',
    '감사 로그의 설정 변경 기록(settings.update)에는 켬 → 끔으로 바꾼 저장이면 (연 대화방이 없어도), 또는 꺼진 채로 한 저장에서 연 대화방이 있으면 연 대화방 수(opened)가 남아요.',
    '연결 요금이 켜져 있으면 홈페이지에 \'요금 안내\' 가 나와요 (첫 FAQ·문의 섹션 앞, 둘 다 없으면 맨 끝). 미리보기에도 같은 안내가 나와요. 끄면 나오지 않아요.',
    '[홈페이지 편집]에서 고치는 섹션이 아니에요 (문장은 정해져 있고 금액·무료 횟수·기간과 데모 모드만 설정값을 따라요).',
    '요금을 끄면서 요금 없이 연 매칭은 연결됨에는 들어가고 결제에는 들어가지 않아요.',
    '시연판을 배포할 때는 [설정]에서 연결 요금을 켜세요 (기본값은 끔).',
  ]) assert.ok(part.includes(s), s);
  assert.ok(!part.includes('매출'));
  assert.equal(part.split('입금').length - 1, 1, "'입금' 은 '실제 입금이 아니에요' 에만");
});

test('the admin guide backup part: the two connection facts for a restore, in a bullet of their own after the restore bullet', () => {
  const g = read('docs/ADMIN_GUIDE.md');
  const line = g.split('\n').find((l) => l.startsWith('- **연결 요금과 백업**'));
  assert.ok(line, '백업 절의 연결 요금 줄');
  for (const s of [
    '회원 포함 백업에는 연결 기록과 모의 결제 내역이 함께 담겨요.',
    '되돌린 설정에서 연결 요금이 꺼져 있으면 연결 전인 대화방이 요금 없이 열려요 (모의 결제 줄은 생기지 않아요. 회원 정보가 없는 백업도 같아요).',
    '설정에 연결 요금 줄이 없는 백업(이 기능 전의 백업 등)으로 되돌리면 요금은 기본값인 꺼짐이 되어, 연결 전이던 대화방이 모두 요금 없이 열려요.',
    '연결 표가 하나도 없는 옛 회원 포함 백업도 되돌려요. 이때 연결 기록과 모의 결제 내역은 비고, 되돌린 매칭의 대화방은 요금 없이 열려요.',
    '연결 표 둘 가운데 하나만 든 백업과, 회원 정보 없이 연결 표가 든 백업은 되돌리지 않아요.',
  ]) assert.ok(line.includes(s), s);
  before(g, '- **백업으로 되돌리기**(최고관리자)', '- **연결 요금과 백업**');
});

test('README: one feature row for the connection fee (both members press, one mock payment line each, turning it off opens the rooms, defaults with the word 기본값, off by default) and the mock payment limit', () => {
  const readme = read('README.md');
  const row = readme.split('\n').find((l) => l.startsWith('| 연결 요금 (모의 결제) |'));
  assert.ok(row, '기능 표의 줄');
  assert.ok(row.includes('관리자가 [설정]에서 켜 둔 동안 생긴 매칭은 두 회원이 모두 [연결하기]를 눌러야 대화방이 열리고, 눌러서 연결되면 회원마다 모의 결제 한 줄이 남아요'));
  assert.ok(row.includes('요금을 끄면 연결 전인 대화방이 요금 없이 열려요.'), '눌러야 열린다는 말의 예외 (끄면 누르지 않아도 열림)');
  assert.ok(row.includes('기본값 4,900원·1회·3일') && row.includes('기본값은 끔'));
  assert.ok(row.includes('요금이 켜져 있으면 홈페이지에 설정값으로 만든 요금 안내가 나와요.'));
  assert.ok(readme.includes('- 연결 요금은 **모의 결제**예요 (실제 돈이 나가지 않고, 결제 수단을 받지 않아요).'));
});

test('README demo order: the chat step says that with the fee on, [연결하기] comes first', () => {
  const step = read('README.md').split('\n').find((l) => l.startsWith('5. **매칭·대화**'));
  assert.ok(step, '시연 순서 5번 줄');
  assert.ok(step.includes('(연결 요금을 켰으면 먼저 [연결하기]를 눌러야 대화방이 열려요.)'));
});

test('the admin guide: the old settings-change audit sentence (opened only "이때") is gone; the 403 sentence the server no longer sends is not quoted in the guide, README or admin screens', () => {
  const g = read('docs/ADMIN_GUIDE.md');
  assert.ok(!g.includes('감사 로그의 설정 변경 기록에 이때 연 대화방 수(opened)가 남아요.'));
  assert.ok(g.includes('연 대화방 수(opened)'));
  for (const f of ['docs/ADMIN_GUIDE.md', 'README.md', 'public/assets/js/admin/pages/settings.js', 'public/assets/js/admin/pages/dashboard.js', 'public/assets/js/admin/pages/backup.js', 'public/shared/pricing-text.js']) {
    assert.ok(!read(f).includes('대화방을 열려면 두 분 모두 [연결하기]를 눌러야 해요.'), f);
  }
});

test('[소스 확인] site/main.js: the published page and the preview both pass the server\'s pricing (data.pricing, from the same /api/site answer as doc) to renderSite', () => {
  const src = read('public/assets/js/site/main.js');
  assert.ok(src.includes("const view = renderSite(doc, { preview: previewOk ? preview : null, user, page: 'home', pricing: data.pricing });"));
  assert.equal(src.split('renderSite(').length - 1, 1, 'renderSite 를 부르는 곳은 하나');
  assert.ok(src.includes("data = await api(`/api/site?preview=${encodeURIComponent(preview)}`);") && src.includes("if (!data) data = await api('/api/site');"));
  before(src, 'doc = data.doc;', 'pricing: data.pricing');
});

test('DEPLOY.md: the pre-deploy checklist says the connection fee must be turned on in [설정] to show it on the demo (off by default, mock payment)', () => {
  const d = read('docs/DEPLOY.md');
  const list = slice(d, '## 3. 배포 전 체크리스트', '\n## 4.');
  assert.ok(list.includes('- [ ] 시연판에서 연결 요금(모의 결제)을 보여 주려면 관리자 [설정]에서 **연결 요금 켜기** (기본값은 끔. 실제 돈은 나가지 않아요)'));
});
