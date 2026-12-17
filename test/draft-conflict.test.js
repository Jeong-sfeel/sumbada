// 홈페이지 초안 동시 편집: 화면이 마지막으로 받은 updatedAt 이 지금 초안과 다르면 저장하지 않고 409 draft_changed
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, adminLogin } from './helpers.js';
import { getDraft, saveDraft, requestApproval, cancelRequest, reject } from '../server/services/cms.js';

const MESSAGE = '그 사이 초안이나 승인 요청 상태가 바뀌었어요. 새로 고친 뒤 다시 시도해 주세요.';
const load = async (c) => (await c.json('GET', '/api/admin/content')).body.draft;
const withSiteName = (doc, siteName) => ({ ...doc, settings: { ...doc.settings, siteName } });
const siteNameOf = (db) => JSON.parse(db.prepare('select doc from content_draft where id=1').get().doc).settings.siteName;

test('the draft read API gives updatedAt, and a save with the matching baseUpdatedAt returns the new one', async () => {
  const { client, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const d0 = await load(ed);
    assert.equal(typeof d0.updatedAt, 'number');
    const r = await ed.json('PUT', '/api/admin/content/draft', { doc: withSiteName(d0.doc, '첫 저장'), baseUpdatedAt: d0.updatedAt });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const d1 = await load(ed);
    assert.equal(r.body.updatedAt, d1.updatedAt, 'the response must carry the new updatedAt');
    assert.ok(d1.updatedAt > d0.updatedAt);
    assert.equal((await ed.json('PUT', '/api/admin/content/draft', { doc: withSiteName(d0.doc, '둘째 저장'), baseUpdatedAt: d1.updatedAt })).status, 200);
  } finally { await close(); }
});

test('a save whose baseUpdatedAt is out of date is refused with 409 draft_changed and nothing is saved', async () => {
  const { client, close, db } = await startApp();
  try {
    const a = await adminLogin(client(), 'editor');
    const b = await adminLogin(client(), 'publisher');
    const seenByA = await load(a);
    const seenByB = await load(b);
    assert.equal((await a.json('PUT', '/api/admin/content/draft', { doc: withSiteName(seenByA.doc, 'A 의 이름'), baseUpdatedAt: seenByA.updatedAt })).status, 200);
    const r = await b.json('PUT', '/api/admin/content/draft', { doc: withSiteName(seenByB.doc, 'B 의 이름'), baseUpdatedAt: seenByB.updatedAt });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'draft_changed');
    assert.equal(r.body.message, MESSAGE);
    assert.equal(siteNameOf(db), 'A 의 이름');
  } finally { await close(); }
});

test('without baseUpdatedAt the save is refused with 400 base_required and nothing is saved', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const d = await load(ed);
    const before = siteNameOf(db);
    const r = await ed.json('PUT', '/api/admin/content/draft', { doc: withSiteName(d.doc, '값 없이 저장') });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'base_required');
    assert.equal(siteNameOf(db), before);
  } finally { await close(); }
});

test('two saves in the same millisecond still get different updatedAt values, so the second editor is stopped', async () => {
  const clock = Date.now() + 86400000; // 시계를 멈춰 같은 ms 를 만든다 (시드 시각보다 뒤)
  const { client, close, db } = await startApp({ now: () => clock });
  try {
    const a = await adminLogin(client(), 'editor');
    const b = await adminLogin(client(), 'publisher');
    const d0 = await load(a);
    assert.equal((await a.json('PUT', '/api/admin/content/draft', { doc: withSiteName(d0.doc, '1'), baseUpdatedAt: d0.updatedAt })).status, 200);
    const seen = await load(b);
    assert.equal((await a.json('PUT', '/api/admin/content/draft', { doc: withSiteName(d0.doc, '2'), baseUpdatedAt: seen.updatedAt })).status, 200);
    const r = await b.json('PUT', '/api/admin/content/draft', { doc: withSiteName(seen.doc, '3'), baseUpdatedAt: seen.updatedAt });
    assert.equal(r.status, 409, 'the second save in the same millisecond slipped through');
    assert.equal(siteNameOf(db), '2');
  } finally { await close(); }
});

test('[소스 확인] the three screens that save the draft send baseUpdatedAt and take the new value from the response', () => {
  for (const f of ['content', 'design', 'menus']) {
    const src = readFileSync(new URL(`../public/assets/js/admin/pages/${f}.js`, import.meta.url), 'utf8');
    assert.ok(/baseUpdatedAt/.test(src), `${f}.js does not send baseUpdatedAt`);
    assert.ok(/updatedAt\s*=\s*r\.updatedAt/.test(src), `${f}.js does not replace updatedAt with the response value`);
  }
});

test('[5] reject writes updatedAt with the same rule as the other writes (nextStamp): with one fixed clock, save, request and reject still make updatedAt grow', async () => {
  const { db, close } = await startApp();
  try {
    const NOW = Date.now() + 86400000; // 시계를 멈춘다 (시드 시각보다 뒤)
    const publisher = { id: 2, role: 'publisher' };
    const d0 = getDraft(db);
    saveDraft(db, 3, withSiteName(d0.doc, '반려 시험'), NOW);
    const saved = getDraft(db).updatedAt;
    requestApproval(db, 3, '', NOW);
    reject(db, publisher, '고쳐 주세요', NOW);
    const after = getDraft(db);
    assert.equal(after.status, 'rejected');
    assert.ok(after.updatedAt > saved, `updatedAt did not grow: ${saved} -> ${after.updatedAt}`);
    // 낡은 화면이 가진 값(반려 전의 값)은 이제 서로 다른 값으로 막힌다
    assert.throws(() => saveDraft(db, 3, withSiteName(d0.doc, '낡은 화면'), NOW, saved), (e) => e.status === 409 && e.code === 'draft_changed');
  } finally { await close(); }
});

test('[R1] the 409 message is true when the same admin requested and cancelled in another tab: it does not blame another admin', async () => {
  const { db, close } = await startApp();
  try {
    const NOW = Date.now() + 86400000;
    const editor = { id: 3, role: 'editor' };
    const d0 = getDraft(db);
    saveDraft(db, 3, withSiteName(d0.doc, '첫 탭'), NOW);
    const seen = getDraft(db).updatedAt; // 이 탭이 본 값
    requestApproval(db, 3, '', NOW); // 같은 관리자가 다른 탭에서 요청하고
    cancelRequest(db, editor, undefined, NOW); // 취소했다
    let caught;
    try { saveDraft(db, 3, withSiteName(d0.doc, '낡은 탭'), NOW, seen); } catch (e) { caught = e; }
    assert.equal(caught?.code, 'draft_changed');
    assert.equal(caught.message, MESSAGE);
    assert.ok(!caught.message.includes('다른 관리자'), '같은 관리자가 한 요청·취소로도 뜨는 문구예요');
  } finally { await close(); }
});
