import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateDoc, getDraft, getPublished, saveDraft, requestApproval, cancelRequest, approve, reject, listVersions,
  loadVersionToDraft, restoreVersion, diffDocs,
} from '../server/services/cms.js';
import {
  createPost, updatePost, requestPost, approvePost, rejectPost, listPostsAdmin, listRevisions, restoreRevision, deletePost,
} from '../server/services/posts.js';
import { addMedia, listMedia, mediaUsage, deleteMedia, updateMediaAlt } from '../server/services/media.js';
import { logAudit, queryAudit } from '../server/services/audit.js';
import { getStats } from '../server/services/stats.js';
import { checkUpload } from '../server/lib/upload.js';
import { DEFAULT_SITE_DOC } from '../server/seed/site-content.js';
import { SECTION_TYPES, emptySectionData } from '../public/shared/sections.js';
import { renderSite } from '../public/assets/js/site/render.js';
import { mkdtempSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seeded, FIXED_NOW } from './helpers.js';

const EDITOR = { id: 3, role: 'editor' };
const PUBLISHER = { id: 2, role: 'publisher' };
const heroOf = (doc) => doc.sections.find((s) => s.type === 'hero');

test('validateDoc accepts the seed doc and sanitizes links', () => {
  const d = structuredClone(DEFAULT_SITE_DOC);
  d.menus[0].href = 'javascript:alert(1)';
  const v = validateDoc(d);
  assert.equal(v.menus[0].href, '#');
  assert.equal(v.sections.length, DEFAULT_SITE_DOC.sections.length);
});

test('rejects non-hex theme colors', () => {
  const d = structuredClone(DEFAULT_SITE_DOC);
  d.settings.theme.accent = 'red;}</style><script>';
  assert.throws(() => validateDoc(d), (e) => e.status === 400 && e.code === 'invalid_doc');
});

test('validateDoc rejects unknown section types, duplicate ids, long text, bad font', () => {
  const bad = (fn) => { const d = structuredClone(DEFAULT_SITE_DOC); fn(d); return () => validateDoc(d); };
  assert.throws(bad((d) => { d.sections[0].type = 'iframe'; }), (e) => e.status === 400);
  assert.throws(bad((d) => { d.sections[1].id = d.sections[0].id; }), (e) => e.status === 400);
  assert.throws(bad((d) => { heroOf(d).data.title = 'ㄱ'.repeat(2001); }), (e) => e.status === 400);
  assert.throws(bad((d) => { d.settings.font.family = 'Comic Sans'; }), (e) => e.status === 400);
  assert.throws(bad((d) => { d.settings.font.baseSize = 30; }), (e) => e.status === 400);
});

test('draft is locked while pending and approve publishes the requested snapshot', async () => {
  const db = await seeded();
  const doc = getDraft(db).doc;
  heroOf(doc).data.title = '새 제목';
  saveDraft(db, EDITOR.id, doc, FIXED_NOW);
  requestApproval(db, EDITOR.id, '제목 변경', FIXED_NOW);
  assert.equal(getDraft(db).status, 'pending');
  assert.throws(() => saveDraft(db, EDITOR.id, doc, FIXED_NOW), (e) => e.status === 409 && e.code === 'draft_locked');
  assert.throws(() => approve(db, EDITOR, '', FIXED_NOW), (e) => e.status === 403);
  const { version } = approve(db, PUBLISHER, '', FIXED_NOW);
  assert.equal(version, 2);
  assert.equal(heroOf(getPublished(db).doc).data.title, '새 제목');
  assert.equal(getDraft(db).status, 'editing');
  const v = listVersions(db)[0];
  assert.equal(v.version, 2);
  assert.equal(v.requestedBy, EDITOR.id);
  assert.equal(v.approvedBy, PUBLISHER.id);
});

test('request without changes is refused; self approval is labelled', async () => {
  const db = await seeded();
  assert.throws(() => requestApproval(db, PUBLISHER.id, '', FIXED_NOW), (e) => e.code === 'no_changes');
  const doc = getDraft(db).doc;
  doc.settings.tagline = '바뀐 한 줄 소개';
  saveDraft(db, PUBLISHER.id, doc, FIXED_NOW);
  requestApproval(db, PUBLISHER.id, '', FIXED_NOW);
  approve(db, PUBLISHER, '', FIXED_NOW);
  assert.match(listVersions(db)[0].memo, /자체 승인/);
});

test('approve refuses when snapshot hash mismatches', async () => {
  const db = await seeded();
  const doc = getDraft(db).doc;
  heroOf(doc).data.lead = '바뀐 소개';
  saveDraft(db, EDITOR.id, doc, FIXED_NOW);
  requestApproval(db, EDITOR.id, '', FIXED_NOW);
  db.prepare("update content_draft set request_snapshot=replace(request_snapshot, '바뀐 소개', '몰래 바꿈')").run();
  assert.throws(() => approve(db, PUBLISHER, '', FIXED_NOW), (e) => e.status === 409 && e.code === 'snapshot_mismatch');
});

test('cancel and reject return the draft to editing', async () => {
  const db = await seeded();
  const doc = getDraft(db).doc;
  heroOf(doc).data.eyebrow = '바뀐 라벨';
  saveDraft(db, EDITOR.id, doc, FIXED_NOW);
  requestApproval(db, EDITOR.id, '', FIXED_NOW);
  assert.throws(() => cancelRequest(db, { id: 4, role: 'moderator' }), (e) => e.status === 403);
  cancelRequest(db, EDITOR);
  assert.equal(getDraft(db).status, 'editing');
  requestApproval(db, EDITOR.id, '', FIXED_NOW);
  assert.throws(() => reject(db, PUBLISHER, '', FIXED_NOW), (e) => e.status === 400);
  reject(db, PUBLISHER, '문구를 더 짧게', FIXED_NOW);
  const d = getDraft(db);
  assert.equal(d.status, 'rejected');
  assert.equal(d.reviewComment, '문구를 더 짧게');
  saveDraft(db, EDITOR.id, d.doc, FIXED_NOW);
  assert.equal(getDraft(db).status, 'editing');
});

test('restore creates a new version pointing back', async () => {
  const db = await seeded();
  const doc = getDraft(db).doc;
  heroOf(doc).data.title = '두 번째';
  saveDraft(db, EDITOR.id, doc, FIXED_NOW);
  requestApproval(db, EDITOR.id, '', FIXED_NOW);
  approve(db, PUBLISHER, '', FIXED_NOW);
  assert.throws(() => restoreVersion(db, EDITOR, 1, '', FIXED_NOW), (e) => e.status === 403);
  const { version } = restoreVersion(db, PUBLISHER, 1, '되돌림', FIXED_NOW);
  assert.equal(version, 3);
  assert.equal(listVersions(db)[0].restoredFrom, 1);
  assert.equal(heroOf(getPublished(db).doc).data.title, heroOf(DEFAULT_SITE_DOC).data.title);
  loadVersionToDraft(db, EDITOR.id, 2, FIXED_NOW);
  assert.equal(heroOf(getDraft(db).doc).data.title, '두 번째');
});

test('diffDocs lists leaf paths by id', () => {
  const a = structuredClone(DEFAULT_SITE_DOC);
  const b = structuredClone(DEFAULT_SITE_DOC);
  heroOf(b).data.title = '바뀜';
  b.settings.theme.accent = '#123456';
  assert.deepEqual(diffDocs(a, b).sort(), ['sections[hero].data.title', 'settings.theme.accent']);
  const c = structuredClone(DEFAULT_SITE_DOC);
  c.sections.reverse();
  assert.ok(diffDocs(a, c).includes('sections(순서)'));
});

test('upload check rejects svg and >5MB', () => {
  assert.throws(() => checkUpload({ mimetype: 'image/svg+xml', originalname: 'a.svg', size: 10 }), (e) => e.status === 400);
  assert.throws(() => checkUpload({ mimetype: 'image/png', originalname: 'a.png', size: 6 * 1024 * 1024 }), (e) => e.status === 400);
  assert.throws(() => checkUpload({ mimetype: 'image/png', originalname: 'a.exe', size: 10 }), (e) => e.status === 400);
  assert.equal(checkUpload({ mimetype: 'image/png', originalname: 'a.PNG', size: 1024 * 1024 }), '.png');
});

test('media usage blocks deletion unless forced', async () => {
  const db = await seeded();
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-media-'));
  mkdirSync(join(dir, 'media'), { recursive: true });
  writeFileSync(join(dir, 'media', 'abc.png'), 'x');
  const m = addMedia(db, { filename: 'abc.png', originalName: '배너.png', mime: 'image/png', size: 1, alt: '배너', uploadedBy: 3 }, FIXED_NOW);
  assert.equal(m.url, '/uploads/media/abc.png');
  const doc = getDraft(db).doc;
  heroOf(doc).data.image = m.url;
  saveDraft(db, EDITOR.id, doc, FIXED_NOW);
  assert.deepEqual(mediaUsage(db, m.url), ['초안 홈페이지']);
  assert.throws(() => deleteMedia(db, dir, m.id, false), (e) => e.status === 409 && e.code === 'in_use');
  updateMediaAlt(db, m.id, '첫 화면 배너');
  assert.equal(listMedia(db)[0].alt, '첫 화면 배너');
  deleteMedia(db, dir, m.id, true);
  assert.equal(existsSync(join(dir, 'media', 'abc.png')), false);
  assert.equal(listMedia(db).length, 0);
});

test('post workflow and revision restore', async () => {
  const db = await seeded();
  const p = createPost(db, EDITOR, { category: 'event', title: '첫 이벤트', body: '내용', pinned: false }, FIXED_NOW);
  assert.equal(p.status, 'draft');
  updatePost(db, EDITOR, p.id, { category: 'event', title: '바뀐 이벤트', body: '내용2', pinned: false }, FIXED_NOW);
  assert.equal(listRevisions(db, p.id).length, 1);
  requestPost(db, EDITOR, p.id, FIXED_NOW);
  assert.throws(() => updatePost(db, EDITOR, p.id, { category: 'event', title: 'x', body: 'y' }, FIXED_NOW), (e) => e.code === 'post_locked');
  assert.throws(() => approvePost(db, EDITOR, p.id, FIXED_NOW), (e) => e.status === 403);
  assert.equal(approvePost(db, PUBLISHER, p.id, FIXED_NOW).status, 'published');
  // 게시된 글은 승인자만 고치거나 되돌리거나 지울 수 있음 (편집자는 공개 화면을 바꿀 수 없음)
  const pubErr = (e) => e.status === 403 && e.code === 'publisher_required';
  assert.throws(() => updatePost(db, EDITOR, p.id, { category: 'event', title: '세 번째', body: '내용3' }, FIXED_NOW), pubErr);
  assert.throws(() => deletePost(db, EDITOR, p.id), pubErr);
  const firstRev = listRevisions(db, p.id).at(-1);
  assert.throws(() => restoreRevision(db, EDITOR, p.id, firstRev.id, FIXED_NOW), pubErr);
  const restored = restoreRevision(db, PUBLISHER, p.id, firstRev.id, FIXED_NOW);
  assert.equal(restored.title, '첫 이벤트');
  assert.equal(restored.status, 'published'); // 승인자가 되돌리면 게시 유지
  // 초안·반려 상태의 글은 편집자도 고치고 지울 수 있음
  const q = createPost(db, EDITOR, { category: 'tip', title: '둘째 글', body: '내용' }, FIXED_NOW);
  requestPost(db, EDITOR, q.id, FIXED_NOW);
  rejectPost(db, PUBLISHER, q.id, '날짜를 넣어 주세요', FIXED_NOW);
  assert.equal(listPostsAdmin(db, { status: 'rejected' }).items[0].reviewComment, '날짜를 넣어 주세요');
  assert.equal(updatePost(db, EDITOR, q.id, { category: 'tip', title: '둘째 글 수정', body: '내용' }, FIXED_NOW).status, 'draft');
  assert.equal(listPostsAdmin(db, { q: '첫 이벤트' }).total, 1);
  deletePost(db, EDITOR, q.id);
  deletePost(db, PUBLISHER, p.id);
  assert.equal(listPostsAdmin(db, {}).total, 3);
});

test('publisher edits keep a published post live', async () => {
  const db = await seeded();
  const id = listPostsAdmin(db, {}).items[0].id;
  assert.equal(updatePost(db, PUBLISHER, id, { category: 'notice', title: '수정된 공지', body: '본문' }, FIXED_NOW).status, 'published');
});

test('audit log records and searches', async () => {
  const db = await seeded();
  logAudit(db, { actorId: 3, actorName: 'editor', action: 'content.save', targetType: 'content', detail: { paths: ['a'] }, ip: '127.0.0.1' }, FIXED_NOW);
  logAudit(db, { actorId: 2, actorName: 'publisher', action: 'content.approve', targetType: 'content', targetId: 2 }, FIXED_NOW);
  assert.equal(queryAudit(db, { action: 'content.approve' }).total, 1);
  assert.equal(queryAudit(db, { q: 'editor' }).items[0].action, 'content.save');
  assert.ok(queryAudit(db, {}).total >= 3); // seed 로그 포함
});

test('stats summarise members, matches and feedback', async () => {
  const db = await seeded();
  const s = getStats(db, FIXED_NOW);
  assert.equal(s.kpis.members, 0);
  assert.equal(s.kpis.demoMembers, 40);
  assert.equal(s.series.signups.length, 14);
  assert.deepEqual(Object.keys(s.feedback), ['1', '2', '3', '4', '5']);
  assert.equal(s.kpis.pendingApprovals, 0);
});

// ---------------------------------------------------------------- 비교표 섹션

const compareOf = (doc) => doc.sections.find((s) => s.type === 'compare');
const refuse = (fn, where) => assert.throws(fn, (e) => e.status === 400 && e.code === 'invalid_doc' && e.message.includes(where), where);
const aRow = (n = 0) => ({ label: `항목${n}`, ours: '우리', b: '가', c: '나', d: '다' });

test('compare: the section kind lists the admin fields and limits (title, 3 comparison names, up to 10 rows)', () => {
  const t = SECTION_TYPES.compare;
  assert.ok(t, 'compare section kind');
  assert.match(t.desc, /다른 회사 이름 대신 범주로 적고, '최초'·'유일'과 성과 수치는 쓰지 않아요\./);
  const by = Object.fromEntries(t.fields.map((f) => [f.key, f]));
  assert.deepEqual(t.fields.map((f) => f.key), ['kicker', 'title', 'desc', 'colOurs', 'colB', 'colC', 'colD', 'rows', 'note']);
  assert.equal(by.kicker.max, 40);
  assert.equal(by.title.max, 120);
  assert.equal(by.desc.max, 300);
  for (const k of ['colOurs', 'colB', 'colC', 'colD']) assert.equal(by[k].max, 20, k);
  assert.equal(by.note.max, 300);
  assert.equal(by.rows.kind, 'list');
  assert.equal(by.rows.maxItems, 10);
  assert.deepEqual(by.rows.itemFields.map((f) => [f.key, f.max]), [['label', 20], ['ours', 40], ['b', 40], ['c', 40], ['d', 40]]);
  assert.ok(by.rows.itemFields.every((f) => f.kind === 'text'));
  const empty = emptySectionData('compare');
  assert.deepEqual(empty.rows, []);
  assert.equal(empty.colB, '');
});

test('compare: validateDoc accepts the seed comparison table and keeps every row', () => {
  const v = validateDoc(structuredClone(DEFAULT_SITE_DOC));
  assert.deepEqual(compareOf(v).data, compareOf(DEFAULT_SITE_DOC).data);
  assert.equal(compareOf(v).data.rows.length, 7);
});

test('compare: validateDoc refuses 11 rows, a 21-character column name, and over-long cells (the message names the field)', () => {
  const bad = (fn) => { const d = structuredClone(DEFAULT_SITE_DOC); fn(compareOf(d).data); return () => validateDoc(d); };
  refuse(bad((c) => { c.rows = Array.from({ length: 11 }, (_, i) => aRow(i)); }), 'sections[why].data.rows');
  assert.equal(validateDoc((() => { const d = structuredClone(DEFAULT_SITE_DOC); compareOf(d).data.rows = Array.from({ length: 10 }, (_, i) => aRow(i)); return d; })()).sections.find((s) => s.type === 'compare').data.rows.length, 10);
  refuse(bad((c) => { c.colB = 'ㄱ'.repeat(21); }), 'sections[why].data.colB');
  refuse(bad((c) => { c.colOurs = 'ㄱ'.repeat(21); }), 'sections[why].data.colOurs');
  refuse(bad((c) => { c.rows[0].label = 'ㄱ'.repeat(21); }), 'rows[0].label');
  refuse(bad((c) => { c.rows[1].ours = 'ㄱ'.repeat(41); }), 'rows[1].ours');
  refuse(bad((c) => { c.note = 'ㄱ'.repeat(301); }), 'sections[why].data.note');
  const d = structuredClone(DEFAULT_SITE_DOC);
  compareOf(d).data.colC = 'ㄱ'.repeat(20);
  assert.equal(compareOf(validateDoc(d)).data.colC.length, 20);
});

test('compare: a document saved before the comparison table existed (no compare section, no #why menu) is still accepted and drawn', () => {
  const old = structuredClone(DEFAULT_SITE_DOC);
  old.sections = old.sections.filter((s) => s.type !== 'compare');
  old.menus = old.menus.filter((m) => m.href !== '#why');
  const v = validateDoc(old);
  assert.equal(v.sections.some((s) => s.type === 'compare'), false);
  assert.match(renderSite(v, {}).main, /id="about"/);
});

test('compare: a draft with an edited comparison table is saved, shows in the draft and stays out of the published page until approved', async () => {
  const db = await seeded();
  const doc = getDraft(db).doc;
  compareOf(doc).data.title = '고친 비교표 제목';
  saveDraft(db, EDITOR.id, doc, FIXED_NOW);
  assert.equal(compareOf(getDraft(db).doc).data.title, '고친 비교표 제목');
  assert.notEqual(compareOf(getPublished(db).doc).data.title, '고친 비교표 제목');
  assert.ok(diffDocs(getPublished(db).doc, getDraft(db).doc).includes('sections[why].data.title'));
});
