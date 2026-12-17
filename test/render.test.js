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
  assert.equal(Object.keys(SECTION_TYPES).length, 11);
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
