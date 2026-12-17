// [8b-S4] 이미지 주소가 저장되는 모든 자리(글의 대표 이미지, 홈페이지 문서의 이미지·링크 칸, 로고·파비콘)에서
// /uploads/ 를 가리키는 변형 표기는 저장할 때 400 으로 거절한다. 정확한 모양(/uploads/media/<이름> + ?·# 꼬리)은 그대로 저장된다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDraft, saveDraft, requestApproval, getPublished, loadVersionToDraft } from '../server/services/cms.js';
import { createPost, updatePost, restoreRevision, listRevisions } from '../server/services/posts.js';
import { mediaUsage } from '../server/services/media.js';
import { j } from '../server/db.js';
import { seeded, startApp, adminLogin, saveDraftHttp, FIXED_NOW } from './helpers.js';

const VARIANTS = ['/uploads/./media/a1.png', '/uploads/media/../media/a1.png', '/uploads//media/a1.png', '/uploads\\media\\a1.png', '/uploads/media/a1%2Epng', '/a/../uploads/media/a1.png', '/uploads/media/sub/a1.png', '/uploads/profile/a1.png'];
const EDITOR = { id: 3, role: 'editor' };

// 문서의 '주소가 저장되는 자리' 전부: [이름, 값을 넣는 함수]
const PLACES = [
  ['sections hero image', (doc, v) => { doc.sections.find((s) => s.type === 'hero').data.image = v; }],
  ['settings.logo', (doc, v) => { doc.settings.logo = v; }],
  ['settings.favicon', (doc, v) => { doc.settings.favicon = v; }],
  ['menus[0].href', (doc, v) => { doc.menus[0].href = v; }],
  ['header.ctaPrimary.href', (doc, v) => { doc.header.ctaPrimary.href = v; }],
  ['footer.links[0].href', (doc, v) => { doc.footer.links[0].href = v; }],
  ['floatCta.href', (doc, v) => { doc.floatCta.href = v; }],
  ['sections hero primaryHref (link kind)', (doc, v) => { doc.sections.find((s) => s.type === 'hero').data.primaryHref = v; }],
];

test('[8b-S4] every address place in a home page document rejects every variant spelling with 400 invalid_doc and saves nothing', async () => {
  const db = await seeded();
  for (const [name, put] of PLACES) {
    for (const v of VARIANTS) {
      const d = getDraft(db);
      const doc = structuredClone(d.doc);
      put(doc, v);
      assert.throws(() => saveDraft(db, EDITOR.id, doc, FIXED_NOW, d.updatedAt), (e) => e.status === 400 && e.code === 'invalid_doc', `${name} ${v}`);
    }
  }
  assert.equal(getDraft(db).status, 'editing');
});

test('[8b-S4] the rejection message says which place and how the address must look', async () => {
  const db = await seeded();
  const d = getDraft(db);
  const doc = structuredClone(d.doc);
  doc.sections.find((s) => s.type === 'hero').data.image = '/uploads/./media/a1.png';
  assert.throws(() => saveDraft(db, EDITOR.id, doc, FIXED_NOW, d.updatedAt), (e) => /hero/.test(e.message) && e.message.includes('/uploads/media/<이미지 이름>'));
});

test('[8b-S4] the exact form (with ?v=2 or #x tails) and ordinary addresses are saved as they are, and the image shows up as in use', async () => {
  const db = await seeded();
  const d = getDraft(db);
  const doc = structuredClone(d.doc);
  doc.sections.find((s) => s.type === 'hero').data.image = '/uploads/media/a1.png?v=2';
  doc.settings.logo = '/uploads/media/logo9.png#x';
  doc.settings.favicon = '/assets/brand/favicon-32.png';
  doc.menus[0].href = 'https://example.com/uploads/photo.jpg';
  const saved = saveDraft(db, EDITOR.id, doc, FIXED_NOW, d.updatedAt);
  assert.equal(saved.sections.find((s) => s.type === 'hero').data.image, '/uploads/media/a1.png?v=2');
  assert.equal(saved.settings.logo, '/uploads/media/logo9.png#x');
  assert.equal(saved.menus[0].href, 'https://example.com/uploads/photo.jpg');
  assert.deepEqual(mediaUsage(db, '/uploads/media/a1.png'), ['초안 홈페이지']);
  assert.deepEqual(mediaUsage(db, '/uploads/media/logo9.png'), ['초안 홈페이지']);
});

test('[8b-S4] HTTP: the homepage save answers 400 for a variant in the hero image (and 200 for the exact form)', async () => {
  const { client, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const doc = (await ed.json('GET', '/api/admin/content')).body.draft.doc;
    const hero = doc.sections.find((s) => s.type === 'hero');
    hero.data.image = '/uploads/media/../media/a1.png';
    const bad = await saveDraftHttp(ed, doc);
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, 'invalid_doc');
    hero.data.image = '/uploads/media/a1.png';
    assert.equal((await saveDraftHttp(ed, doc)).status, 200);
  } finally { await close(); }
});

// ----- 글의 대표 이미지
const INPUT = { category: 'notice', title: '대표 이미지', body: '본문', pinned: false };

test('[8b-S4] post cover image: variants are 400 invalid_coverImage on create and update, the exact form is saved', async () => {
  const db = await seeded();
  for (const v of VARIANTS) {
    assert.throws(() => createPost(db, EDITOR, { ...INPUT, coverImage: v }, FIXED_NOW), (e) => e.status === 400 && e.code === 'invalid_coverImage', v);
  }
  const p = createPost(db, EDITOR, { ...INPUT, coverImage: '/uploads/media/c1.png?v=3' }, FIXED_NOW);
  assert.equal(p.coverImage, '/uploads/media/c1.png?v=3');
  for (const v of VARIANTS) {
    assert.throws(() => updatePost(db, EDITOR, p.id, { ...INPUT, coverImage: v }, FIXED_NOW + 1, p.contentHash), (e) => e.status === 400 && e.code === 'invalid_coverImage', v);
  }
  assert.equal(db.prepare('select cover_image from posts where id=?').get(p.id).cover_image, '/uploads/media/c1.png?v=3');
  assert.equal(createPost(db, EDITOR, { ...INPUT, coverImage: '' }, FIXED_NOW).coverImage, '');
});

test('[8b-S4] HTTP: post cover image variant is 400 with the message that explains the form', async () => {
  const { client, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const r = await ed.json('POST', '/api/admin/posts', { ...INPUT, coverImage: '/uploads/./media/c1.png' });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'invalid_coverImage');
    assert.ok(r.body.message.includes('/uploads/media/<이미지 이름>'));
  } finally { await close(); }
});

test('[8b-S4] restoring an old post revision that holds a legacy variant cover is refused (the revision snapshot is a place the address comes back from)', async () => {
  const db = await seeded();
  const p = createPost(db, EDITOR, { ...INPUT, coverImage: '/uploads/media/c1.png' }, FIXED_NOW);
  const v2 = updatePost(db, EDITOR, p.id, { ...INPUT, title: '둘째' }, FIXED_NOW + 1, p.contentHash);
  const rev = listRevisions(db, p.id)[0];
  const snap = JSON.parse(db.prepare('select snapshot from post_revisions where id=?').get(rev.id).snapshot);
  snap.cover_image = '/uploads/./media/c1.png'; // 규칙이 생기기 전에 저장된 옛 값을 흉내 낸다
  db.prepare('update post_revisions set snapshot=? where id=?').run(j(snap), rev.id);
  assert.throws(() => restoreRevision(db, EDITOR, p.id, rev.id, FIXED_NOW + 2, v2.contentHash), (e) => e.status === 400 && e.code === 'invalid_coverImage');
  assert.equal(db.prepare('select title from posts where id=?').get(p.id).title, '둘째', 'nothing changed');
});

// ----- 이미 저장된 이상한 값이 막다른 길을 만들지 않는다
function plantLegacyVariantInPublished(db) {
  const row = db.prepare('select version_no, doc from content_versions order by version_no desc limit 1').get();
  const doc = JSON.parse(row.doc);
  doc.sections.find((s) => s.type === 'hero').data.image = '/uploads/./media/old1.png';
  db.prepare('update content_versions set doc=? where version_no=?').run(j(doc), row.version_no);
  return row.version_no;
}

test('[8b-S4] a legacy variant in the published document does not block new approval requests (the comparison with the published document is tolerant)', async () => {
  const db = await seeded();
  plantLegacyVariantInPublished(db);
  const d = getDraft(db);
  const doc = structuredClone(d.doc);
  doc.settings.siteName = `${doc.settings.siteName}!`;
  saveDraft(db, EDITOR.id, doc, FIXED_NOW, d.updatedAt);
  const r = requestApproval(db, EDITOR.id, '메모', FIXED_NOW + 1, getDraft(db).updatedAt);
  assert.ok(r.requestHash);
  assert.equal(getDraft(db).status, 'pending');
});

test('[8b-S4] a draft loaded from an old version that holds a legacy variant can be edited but not requested until it is fixed (400 invalid_doc names the place)', async () => {
  const db = await seeded();
  const no = plantLegacyVariantInPublished(db);
  const d = getDraft(db);
  loadVersionToDraft(db, EDITOR.id, no, FIXED_NOW, d.updatedAt); // 초안은 공개되지 않으므로 불러오기는 막지 않는다
  assert.throws(() => requestApproval(db, EDITOR.id, '', FIXED_NOW + 1, getDraft(db).updatedAt), (e) => e.status === 400 && e.code === 'invalid_doc' && /hero/.test(e.message));
  const fixed = structuredClone(getDraft(db).doc);
  fixed.sections.find((s) => s.type === 'hero').data.image = '';
  fixed.settings.siteName = `${fixed.settings.siteName}?`;
  saveDraft(db, EDITOR.id, fixed, FIXED_NOW + 2, getDraft(db).updatedAt);
  assert.ok(requestApproval(db, EDITOR.id, '', FIXED_NOW + 3, getDraft(db).updatedAt).requestHash);
  assert.ok(getPublished(db).doc);
});
