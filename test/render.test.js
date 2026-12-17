import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderSite, renderSection, anchorId } from '../public/assets/js/site/render.js';
import { DEFAULT_SITE_DOC } from '../server/seed/site-content.js';
import { SECTION_TYPES } from '../public/shared/sections.js';

const clone = () => structuredClone(DEFAULT_SITE_DOC);

test('renderSite escapes CMS text and renders emphasis', () => {
  const d = clone();
  d.sections.find((s) => s.type === 'hero').data.title = '<img src=x onerror=1>*하루 1명*';
  const { main } = renderSite(d, {});
  assert.doesNotMatch(main, /<img src=x/);
  assert.match(main, /&lt;img src=x onerror=1&gt;/);
  assert.match(main, /<em>하루 1명<\/em>/);
});

test('renderSite tolerates empty sections and missing images', () => {
  const d = clone();
  d.sections = [];
  d.menus = [];
  d.settings.logo = '';
  const r = renderSite(d, {});
  assert.equal(typeof r.main, 'string');
  assert.match(r.header, /썸바다/);
  assert.match(r.footer, /by AI4AX/);
});

test('every section type renders with its id as anchor', () => {
  for (const s of DEFAULT_SITE_DOC.sections) {
    const html = renderSection(s, {});
    assert.ok(html.length > 50, s.type);
    if (s.type !== 'topbar') assert.match(html, new RegExp(`id="${s.id}"`), s.type);
  }
  assert.equal(Object.keys(SECTION_TYPES).length, 12);
  assert.equal(renderSection({ id: 'x', type: 'unknown', data: {} }, {}), '');
});

test('preview banner only in preview', () => {
  assert.match(renderSite(DEFAULT_SITE_DOC, { preview: 'draft' }).header, /미리보기/);
  assert.doesNotMatch(renderSite(DEFAULT_SITE_DOC, {}).header, /미리보기/);
});

test('unsafe links become #', () => {
  const d = clone();
  d.menus[0].href = 'javascript:alert(1)';
  const { header } = renderSite(d, {});
  assert.doesNotMatch(header, /javascript:/);
  assert.match(header, /href="#"/);
});

test('logged-in user sees 내 바다 instead of sign-up buttons', () => {
  const { header } = renderSite(DEFAULT_SITE_DOC, { user: { nickname: '바다' } });
  assert.match(header, /내 바다/);
  assert.match(header, /href="\/app"/);
});

test('topbar renders above header and voices keep example note', () => {
  const r = renderSite(DEFAULT_SITE_DOC, {});
  assert.match(r.header, /class="topbar"/);
  assert.match(r.main, /예시 후기/);
  assert.doesNotMatch(r.main, /class="topbar"/);
});

test('hidden float cta is not rendered', () => {
  const d = clone();
  d.floatCta.visible = false;
  assert.equal(renderSite(d, {}).float, '');
});

test('anchorId turns any URL hash into a safe element id without throwing', () => {
  assert.equal(anchorId('#faq'), 'faq');
  assert.equal(anchorId('#1'), '1');
  assert.equal(anchorId('#!x'), '!x');
  assert.equal(anchorId('#%ED%95%9C'), '한');
  assert.equal(anchorId('#%E0%A4%A'), '%E0%A4%A');
  assert.equal(anchorId(''), null);
  assert.equal(anchorId('#'), null);
});

test('[12-U3] preview bar: the draft says it is the draft, a version says it is that version; neither says "saved", "content" or whether it is published', () => {
  const draft = renderSite(DEFAULT_SITE_DOC, { preview: 'draft' }).header;
  assert.match(draft, /<div class="preview-bar" role="status">미리보기 — 초안입니다<\/div>/);
  const ver = renderSite(DEFAULT_SITE_DOC, { preview: 'v12' }).header;
  assert.match(ver, /<div class="preview-bar" role="status">미리보기 — v12 버전입니다<\/div>/);
  assert.doesNotMatch(draft + ver, /게시되지 않은|아직 게시|저장된|내용/);
  assert.doesNotMatch(renderSite(DEFAULT_SITE_DOC, {}).header, /preview-bar/);
});

test('[12-U3] preview bar: a version number from the address is escaped', () => {
  const html = renderSite(DEFAULT_SITE_DOC, { preview: '<b>v1' }).header;
  assert.ok(!html.includes('<b>v1'));
  assert.ok(html.includes('&lt;b&gt;v1 버전입니다'));
});

// ---------------------------------------------------------------- 비교표 섹션

const ROWS = [
  { label: '추천 방식', ours: '하루 1명 + 후보 목록', b: '매일 여러 명', c: '카드 여러 장', d: '매니저 선택' },
  { label: '지역', ours: '부산 16개 구·군', b: '전국', c: '전국', d: '부산 지점' },
];
const compareSection = (data = {}) => ({
  id: 'why', type: 'compare', visible: true,
  data: { kicker: 'WHY', title: '넘기는 소개팅과\n*무엇이 다른가요?*', desc: '설명이에요', colOurs: '우리 (데모)', colB: '가형', colC: '나형', colD: '다형', rows: structuredClone(ROWS), note: '2026년 12월 기준', ...data },
});
const count = (html, re) => (html.match(re) || []).length;

test('compare: renders a real table with caption, header scopes, row headers, data-labels and the highlighted column', () => {
  const html = renderSection(compareSection(), {});
  assert.match(html, /<section class="section section-tint" id="why">/);
  assert.match(html, /<table class="compare" role="table">/);
  assert.match(html, /<caption class="sr-only">넘기는 소개팅과 무엇이 다른가요\?<\/caption>/);
  assert.equal(count(html, /<th scope="col"/g), 5, '항목 + 우리 + 비교 3칸');
  assert.match(html, /<th scope="col" role="columnheader">항목<\/th>/);
  assert.match(html, /<th scope="col" role="columnheader" class="compare-ours">우리 \(데모\)<\/th>/);
  assert.equal(count(html, /<th scope="row"/g), 2);
  assert.match(html, /<th scope="row" role="rowheader">추천 방식<\/th>/);
  assert.match(html, /<td role="cell" class="compare-ours" data-label="우리 \(데모\)">하루 1명 \+ 후보 목록<\/td>/);
  assert.match(html, /<td role="cell" data-label="가형">매일 여러 명<\/td>/);
  assert.match(html, /<thead role="rowgroup">/);
  assert.match(html, /<tbody role="rowgroup">/);
  assert.equal(count(html, /<tr role="row"/g), 3, '머리 한 줄 + 몸통 두 줄');
  assert.match(html, /<h2>넘기는 소개팅과<br><em>무엇이 다른가요\?<\/em><\/h2>/);
  assert.match(html, /설명이에요/);
  assert.match(html, /<p class="compare-note">2026년 12월 기준<\/p>/);
  assert.equal(count(html, /<div class="compare-wrap">/g), 1);
});

test('compare: everything the admin types is escaped, including the data-label attribute', () => {
  const evil = '"><script>alert(1)</script>';
  const html = renderSection(compareSection({
    kicker: evil, title: evil, desc: evil, note: evil, colOurs: evil, colB: evil,
    rows: [{ label: evil, ours: evil, b: evil, c: evil, d: evil }],
  }), {});
  assert.doesNotMatch(html, /<script>/);
  assert.ok(!html.includes('"><script'));
  assert.ok(html.includes('data-label="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"'), 'data-label 은 이스케이프된 글자');
  assert.ok(html.includes('<caption class="sr-only">&quot;&gt;&lt;script&gt;'), '표 제목(caption)도 이스케이프');
});

test('compare: a comparison column with an empty name is dropped from the header and every row', () => {
  const html = renderSection(compareSection({ colC: '', colD: '  ' }), {});
  assert.equal(count(html, /<th scope="col"/g), 3, '항목 + 우리 + 비교 1칸');
  assert.equal(count(html, /<td /g), 4, '두 줄 × (우리 + 비교 1칸)');
  assert.doesNotMatch(html, /나형|다형|카드 여러 장|매니저 선택/);
  const noB = renderSection(compareSection({ colB: '', colD: '' }), {});
  assert.equal(count(noB, /<th scope="col"/g), 3);
  assert.match(noB, /data-label="나형"/);
  assert.doesNotMatch(noB, /data-label="가형"/);
});

test('compare: a row without an item name is skipped', () => {
  const rows = [{ label: '', ours: '이름 없는 줄', b: 'x', c: 'y', d: 'z' }, ...ROWS];
  const html = renderSection(compareSection({ rows }), {});
  assert.equal(count(html, /<th scope="row"/g), 2);
  assert.doesNotMatch(html, /이름 없는 줄/);
});

test('compare: with no rows, or no comparison column names, only the heading and notes are drawn (no table)', () => {
  for (const data of [{ rows: [] }, { rows: [{ label: '', ours: 'a', b: 'b', c: 'c', d: 'd' }] }, { colB: '', colC: '', colD: '' }, { rows: undefined }]) {
    const html = renderSection(compareSection(data), {});
    assert.match(html, /id="why"/);
    assert.match(html, /무엇이 다른가요/);
    assert.match(html, /설명이에요/);
    assert.match(html, /2026년 12월 기준/);
    assert.doesNotMatch(html, /<table|<caption|<th |<td /, JSON.stringify(data).slice(0, 60));
  }
});

test('compare: an empty "our column" name falls back to the site name (settings.siteName when drawn as a page, 썸바다 on its own)', () => {
  const alone = renderSection(compareSection({ colOurs: '' }), {});
  assert.match(alone, /<th scope="col" role="columnheader" class="compare-ours">썸바다<\/th>/);
  const d = clone();
  d.settings.siteName = '바다랜드';
  const compare = d.sections.find((s) => s.type === 'compare');
  compare.data.colOurs = '';
  const page = renderSite(d, {}).main;
  assert.match(page, /class="compare-ours">바다랜드<\/th>/);
  assert.match(page, /data-label="바다랜드"/);
});

test('compare: a section with missing data fields does not break the rest of the page', () => {
  const d = clone();
  d.sections.find((s) => s.type === 'compare').data = {};
  const { main } = renderSite(d, {});
  assert.match(main, /id="why"/);
  assert.match(main, /id="faq"/);
  assert.doesNotMatch(main, /<table/);
});

test('compare: the seed draws the comparison table right after the hero, and a document without one still draws as before', () => {
  const { main } = renderSite(DEFAULT_SITE_DOC, {});
  assert.ok(main.indexOf('id="hero"') < main.indexOf('id="why"') && main.indexOf('id="why"') < main.indexOf('id="about"'));
  assert.match(main, /<table class="compare"/);
  const old = clone();
  old.sections = old.sections.filter((s) => s.type !== 'compare');
  old.menus = old.menus.filter((m) => m.href !== '#why');
  const r = renderSite(old, {});
  assert.doesNotMatch(r.main, /id="why"|<table/);
  assert.match(r.main, /id="about"/);
  assert.doesNotMatch(r.header, /#why/);
});

test('site header: the first menu item is "왜 썸바다?" and goes to #why; the hero secondary button goes there too', () => {
  const r = renderSite(DEFAULT_SITE_DOC, {});
  const links = [...r.header.matchAll(/<nav class="nav"[^>]*>([\s\S]*?)<\/nav>/g)][0][1].match(/<a [^>]*>[^<]*<\/a>/g);
  assert.match(links[0], /href="#why"[^>]*>왜 썸바다\?<\/a>/);
  assert.equal(links.filter((a) => !a.includes('nav-cta-mobile')).length, 7);
  assert.match(r.main, /<a class="btn btn-ghost" href="#why">다른 앱과 뭐가 달라요\?<\/a>/);
  assert.equal(renderSite(DEFAULT_SITE_DOC, { page: 'board' }).header.includes('href="/#why"'), true);
});
