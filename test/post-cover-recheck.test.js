// [8c-C5] 글이 게시되거나 승인 요청이 되기 전에 대표 이미지 주소를 지금의 규칙으로 다시 본다.
// 백업 되돌리기는 글 행을 그대로 들여오므로, 되돌린 승인 대기 글이 규칙 밖의 주소를 들고 있을 수 있다 (홈페이지 문서의 승인과 같은 모양).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPost, updatePost, requestPost, approvePost, rejectPost, deletePost, getPostAdmin } from '../server/services/posts.js';
import { seeded, FIXED_NOW } from './helpers.js';

const EDITOR = { id: 3, role: 'editor' };
const PUBLISHER = { id: 2, role: 'publisher' };
const INPUT = { category: 'notice', title: '대표 이미지 확인', body: '본문', coverImage: '', pinned: false };
const GOOD = '/uploads/media/aaaa1111aaaa1111aaaa1111aaaa1111.png';
const VARIANT = '/uploads/./media/aaaa1111aaaa1111aaaa1111aaaa1111.png';
const setCover = (db, id, value) => db.prepare('update posts set cover_image=? where id=?').run(value, id);
// 9차: 문장은 그 상태에서 실제로 할 수 있는 일만 말한다. 승인 대기 글은 수정할 수 없으므로 (post_locked) 승인 길의 문장은 [반려] 먼저, 승인 요청 길(초안·반려 글)은 저장이 되므로 '고쳐 저장한 뒤 다시'.
const SENTENCES = {
  게시하지: '이 글의 대표 이미지 주소는 지금의 입력 규칙에 맞지 않아서 게시하지 않았어요. 먼저 [반려]한 뒤, 작성자가 글을 열어 대표 이미지를 고쳐 저장하고 다시 승인 요청해 주세요.',
  요청하지: '이 글의 대표 이미지 주소는 지금의 입력 규칙에 맞지 않아서 요청하지 않았어요. 글을 열어 대표 이미지를 고쳐 저장한 뒤 다시 해 주세요.',
};
const sentenceOk = (e, code, verb) => e.status === 409 && e.code === code && e.message === SENTENCES[verb];

test('[8c-C5] approving a pending post whose cover image is a variant address is 409 post_invalid; the post stays pending, and reject and delete still work', async () => {
  const db = await seeded();
  const p = createPost(db, EDITOR, INPUT, FIXED_NOW);
  const req = requestPost(db, EDITOR, p.id, FIXED_NOW + 1, p.contentHash);
  setCover(db, p.id, VARIANT); // 되돌린 백업이 들여온 행을 흉내 낸다
  const row = () => db.prepare('select * from posts where id=?').get(p.id);
  const before = row();
  const seen = getPostAdmin(db, p.id).requestHash;
  assert.throws(() => approvePost(db, PUBLISHER, p.id, FIXED_NOW + 2, seen), (e) => sentenceOk(e, 'post_invalid', '게시하지'));
  assert.deepEqual(row(), before, '상태·값 그대로');
  assert.equal(before.status, 'pending');
  const rej = rejectPost(db, PUBLISHER, p.id, '대표 이미지를 고쳐 주세요', FIXED_NOW + 3, seen);
  assert.equal(rej.status, 'rejected');
  // 반려된 뒤 고쳐 저장하고 다시 요청하면 게시된다
  const fixed = updatePost(db, EDITOR, p.id, { ...INPUT, coverImage: GOOD }, FIXED_NOW + 4, rej.contentHash);
  const again = requestPost(db, EDITOR, p.id, FIXED_NOW + 5, fixed.contentHash);
  assert.equal(approvePost(db, PUBLISHER, p.id, FIXED_NOW + 6, again.requestHash).status, 'published');
  // 삭제도 막다른 길이 아니다
  const q = createPost(db, EDITOR, INPUT, FIXED_NOW + 7);
  requestPost(db, EDITOR, q.id, FIXED_NOW + 8, q.contentHash);
  setCover(db, q.id, VARIANT);
  assert.throws(() => approvePost(db, PUBLISHER, q.id, FIXED_NOW + 9), (e) => e.code === 'post_invalid');
  deletePost(db, PUBLISHER, q.id);
  assert.equal(db.prepare('select count(*) c from posts where id=?').get(q.id).c, 0);
});

test('[8c-C5] asking approval for a draft or rejected post whose cover image is a variant address is 409 post_invalid (not requested)', async () => {
  const db = await seeded();
  const p = createPost(db, EDITOR, INPUT, FIXED_NOW);
  setCover(db, p.id, VARIANT);
  const before = db.prepare('select * from posts where id=?').get(p.id);
  assert.throws(() => requestPost(db, EDITOR, p.id, FIXED_NOW + 1), (e) => sentenceOk(e, 'post_invalid', '요청하지'));
  assert.deepEqual(db.prepare('select * from posts where id=?').get(p.id), before);
  // 반려된 글도 같다
  db.prepare("update posts set status='rejected' where id=?").run(p.id);
  assert.throws(() => requestPost(db, EDITOR, p.id, FIXED_NOW + 2), (e) => e.code === 'post_invalid');
  // 저장은 지금처럼 400 으로 칸을 알려 준다
  assert.throws(() => updatePost(db, EDITOR, p.id, { ...INPUT, coverImage: VARIANT }, FIXED_NOW + 3), (e) => e.status === 400 && e.code === 'invalid_coverImage');
});

test('[9차-E] the sentence of each road is true: a pending post cannot be saved (post_locked), so the approve sentence says [반려] first; a draft or rejected post with the bad cover can be saved with a fixed cover and then requested', async () => {
  const db = await seeded();
  const p = createPost(db, EDITOR, INPUT, FIXED_NOW);
  const req = requestPost(db, EDITOR, p.id, FIXED_NOW + 1, p.contentHash);
  setCover(db, p.id, VARIANT);
  // 승인 대기 중에는 저장이 안 된다 → 승인 길의 문장이 '먼저 반려' 를 말하는 이유
  assert.throws(() => updatePost(db, EDITOR, p.id, { ...INPUT, coverImage: GOOD }, FIXED_NOW + 2, getPostAdmin(db, p.id).contentHash), (e) => e.status === 409 && e.code === 'post_locked');
  assert.throws(() => approvePost(db, PUBLISHER, p.id, FIXED_NOW + 3, getPostAdmin(db, p.id).requestHash), (e) => /먼저 \[반려\]한 뒤/.test(e.message));
  // 초안 상태(잘못된 대표 이미지가 이미 저장된 글)는 고쳐 저장할 수 있고, 그다음 요청이 된다
  const d = createPost(db, EDITOR, INPUT, FIXED_NOW + 10);
  setCover(db, d.id, VARIANT);
  assert.throws(() => requestPost(db, EDITOR, d.id, FIXED_NOW + 11), (e) => sentenceOk(e, 'post_invalid', '요청하지'));
  const saved = updatePost(db, EDITOR, d.id, { ...INPUT, coverImage: GOOD }, FIXED_NOW + 12, getPostAdmin(db, d.id).contentHash);
  assert.equal(saved.status, 'draft');
  assert.equal(requestPost(db, EDITOR, d.id, FIXED_NOW + 13, saved.contentHash).status, 'pending');
  // 반려된 글도 같다
  const r = createPost(db, EDITOR, INPUT, FIXED_NOW + 20);
  db.prepare("update posts set status='rejected', cover_image=? where id=?").run(VARIANT, r.id);
  const fixed = updatePost(db, EDITOR, r.id, { ...INPUT, coverImage: GOOD }, FIXED_NOW + 21, getPostAdmin(db, r.id).contentHash);
  assert.equal(fixed.status, 'draft');
});

test('[9차-E] the homepage request sentence is true too: a pending request cannot be saved (draft_locked), and after [반려] or a cancel the draft can be saved and requested again', async () => {
  const { saveDraft, requestApproval, reject, cancelRequest, getDraft } = await import('../server/services/cms.js');
  const db = await seeded();
  const doc = JSON.parse(db.prepare('select doc from content_draft where id=1').get().doc);
  doc.settings.siteName = '이름 바꿈';
  saveDraft(db, PUBLISHER.id, doc, FIXED_NOW + 1);
  requestApproval(db, PUBLISHER.id, '', FIXED_NOW + 2);
  assert.throws(() => saveDraft(db, PUBLISHER.id, doc, FIXED_NOW + 3), (e) => e.status === 409 && e.code === 'draft_locked');
  const hash = getDraft(db).requestHash;
  reject(db, { id: 2, role: 'publisher' }, '고쳐 주세요', FIXED_NOW + 4, hash);
  doc.settings.siteName = '이름 다시 바꿈';
  assert.doesNotThrow(() => saveDraft(db, PUBLISHER.id, doc, FIXED_NOW + 5)); // 반려 뒤에는 저장이 된다
  requestApproval(db, PUBLISHER.id, '', FIXED_NOW + 6);
  cancelRequest(db, { id: 2, role: 'publisher' }, getDraft(db).requestHash, FIXED_NOW + 7);
  assert.doesNotThrow(() => saveDraft(db, PUBLISHER.id, doc, FIXED_NOW + 8)); // 취소 뒤에도 저장이 된다
});

test('[8c-C5] posts with no cover image or a normal address are requested and approved as before', async () => {
  const db = await seeded();
  for (const coverImage of ['', GOOD]) {
    const p = createPost(db, EDITOR, { ...INPUT, coverImage }, FIXED_NOW);
    const req = requestPost(db, EDITOR, p.id, FIXED_NOW + 1, p.contentHash);
    assert.equal(approvePost(db, PUBLISHER, p.id, FIXED_NOW + 2, req.requestHash).status, 'published', coverImage);
  }
});

test('[8c-C5][소스 확인] posts.js: the only update that sets a post to published is inside approvePost, which re-checks the cover image; requestPost re-checks too; restoreRevision runs coverOf', () => {
  const src = readFileSync(new URL('../server/services/posts.js', import.meta.url), 'utf8');
  const writes = src.match(/update posts set[^`"']*status='published'/g) || [];
  assert.equal(writes.length, 1, '게시 상태로 쓰는 갱신이 하나 더 생기면 여기서 실패해요 (그 길도 대표 이미지를 다시 봐야 해요)');
  const approve = src.slice(src.indexOf('export function approvePost'), src.indexOf('export function rejectPost'));
  assert.ok(approve.includes("status='published'") && approve.includes("assertPostCover(row, '게시하지')"));
  assert.ok(approve.indexOf("assertPostCover(row, '게시하지')") < approve.indexOf("status='published'"), '검사가 먼저예요');
  const request = src.slice(src.indexOf('export function requestPost'), src.indexOf('export function approvePost'));
  assert.ok(request.includes("assertPostCover(row, '요청하지')"));
  assert.ok(src.slice(src.indexOf('export function restoreRevision')).includes('coverOf(s.cover_image)'));
});

test('[8c-C5][소스 확인] posts.js and approvals.js show the server sentence of post_invalid as it is (kept 15 seconds) and then re-read', () => {
  for (const page of ['posts', 'approvals']) {
    const src = readFileSync(new URL(`../public/assets/js/admin/pages/${page}.js`, import.meta.url), 'utf8');
    assert.match(src, /toast\(err\.message, 'danger', (?:err\.code === 'post_invalid'|\['request_invalid', 'post_invalid'\]\.includes\(err\.code\)) \? 15000 : 5000\)/, page);
    assert.ok(!/post_invalid[^\n]*(?:그 사이|바뀌었어요)/.test(src), `${page}: 서버 문장 대신 다른 문장을 보여 주면 안 돼요`);
  }
});
