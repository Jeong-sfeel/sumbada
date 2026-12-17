// 상태가 바뀌었는데 확인값이 같을 수 있는 길을 없앤다 (시계를 고정해도 쓰기마다 확인값이 달라진다).
// - 홈페이지 승인 요청: 요청·취소·승인·반려·저장이 모두 updated_at 을 앞선 값보다 크게 쓰고, 요청 시각은 그 값을 쓴다.
// - 게시글: 상태나 내용을 바꾸는 모든 쓰기가 updated_at 을 앞선 값보다 크게 쓰고, 확인값에는 updated_at 과 requested_by 가 든다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { saveDraft, requestApproval, cancelRequest, approve, reject, getDraft } from '../server/services/cms.js';
import { createPost, updatePost, requestPost, approvePost, rejectPost, restoreRevision, listRevisions, getPostAdmin } from '../server/services/posts.js';
import { seeded, FIXED_NOW } from './helpers.js';

const T = FIXED_NOW; // 시계를 고정한다: 모든 호출이 같은 밀리초
const EDITOR = { id: 3, role: 'editor' };
const PUBLISHER = { id: 2, role: 'publisher' };
const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const stampOf = (db) => Number(db.prepare('select updated_at u from content_draft where id=1').get().u);
const withTitle = (doc, title) => { const d = structuredClone(doc); d.sections.find((s) => s.type === 'hero').data.title = title; return d; };
const conflict = (code) => (e) => e.status === 409 && e.code === code;

test('[7-라] homepage: cancel, then the same content with the same memo in the same millisecond gives a new request value, and the old one is refused everywhere', async () => {
  const db = await seeded();
  saveDraft(db, EDITOR.id, withTitle(getDraft(db).doc, '같은 밀리초'), T);
  const first = requestApproval(db, EDITOR.id, '같은 메모', T);
  cancelRequest(db, EDITOR, first.requestHash, T);
  const second = requestApproval(db, EDITOR.id, '같은 메모', T);
  assert.notEqual(second.requestHash, first.requestHash, 'the new request has the same value as the cancelled one');
  assert.throws(() => cancelRequest(db, EDITOR, first.requestHash, T), conflict('request_changed'));
  assert.throws(() => approve(db, PUBLISHER, '', T, first.requestHash), conflict('request_changed'));
  assert.throws(() => reject(db, PUBLISHER, '사유', T, first.requestHash), conflict('request_changed'));
  assert.equal(getDraft(db).status, 'pending');
  // 새 값으로는 된다
  assert.equal(typeof approve(db, PUBLISHER, '', T, second.requestHash).version, 'number');
});

test('[7-라] homepage: save, request, cancel, reject, approve each write a larger updated_at than before even with a frozen clock, and the request time is that value', async () => {
  const db = await seeded();
  const seen = [stampOf(db)];
  const bumped = (label) => { const now = stampOf(db); assert.ok(now > seen[seen.length - 1], `${label}: ${now} is not larger than ${seen[seen.length - 1]}`); seen.push(now); };
  const base = getDraft(db).doc;
  saveDraft(db, EDITOR.id, withTitle(base, 'A'), T); bumped('save');
  requestApproval(db, EDITOR.id, '', T); bumped('request');
  assert.equal(Number(db.prepare('select requested_at r from content_draft where id=1').get().r), stampOf(db), 'requested_at is the same value as updated_at');
  cancelRequest(db, EDITOR, undefined, T); bumped('cancel');
  requestApproval(db, EDITOR.id, '', T); bumped('request again');
  reject(db, PUBLISHER, '사유', T); bumped('reject');
  saveDraft(db, EDITOR.id, withTitle(base, 'B'), T); bumped('save again');
  requestApproval(db, EDITOR.id, '', T); bumped('request third');
  approve(db, PUBLISHER, '', T); bumped('approve');
});

test('[7-라] homepage: whoever requests, cancels, rejects or approves is recorded as the one who last changed the draft (updated_by goes with updated_at), and the approvals screen says "마지막 변경"', async () => {
  const db = await seeded();
  const by = () => Number(db.prepare('select updated_by u from content_draft where id=1').get().u);
  saveDraft(db, EDITOR.id, withTitle(getDraft(db).doc, '누가'), T);
  assert.equal(by(), EDITOR.id);
  requestApproval(db, 4, '', T);
  assert.equal(by(), 4, 'request');
  cancelRequest(db, { id: 4, role: 'editor' }, undefined, T);
  assert.equal(by(), 4, 'cancel');
  requestApproval(db, EDITOR.id, '', T);
  reject(db, PUBLISHER, '사유', T);
  assert.equal(by(), PUBLISHER.id, 'reject');
  saveDraft(db, EDITOR.id, withTitle(getDraft(db).doc, '다시'), T);
  requestApproval(db, EDITOR.id, '', T);
  approve(db, PUBLISHER, '', T);
  assert.equal(by(), PUBLISHER.id, 'approve');
  const screen = read('public/assets/js/admin/pages/approvals.js');
  assert.ok(screen.includes('마지막 변경 ${fmtDate(d.updatedAt, true)} ${esc(d.updatedByName'));
  assert.ok(!screen.includes('마지막 저장'), '요청·취소·승인·반려도 이 시각을 올리므로 저장이라고만 말하면 틀려요');
});

test('[7-라] homepage: the comment no longer says that the same millisecond gives the same value', () => {
  const src = read('server/services/cms.js');
  assert.ok(!src.includes('같은 ms 에 같은 본문을 다시 올리면 값이 같다'), '옛 문장이 남았어요');
  assert.ok(!/같은 ms 면 값이 같/.test(src));
});

const INPUT = { category: 'notice', title: '확인값', body: '본문', coverImage: '', pinned: false };

test('[7-라] posts: request, reject, request the same content again in the same millisecond, and the old request value is refused (409 request_changed)', async () => {
  const db = await seeded();
  const p = createPost(db, EDITOR, INPUT, T);
  const first = requestPost(db, EDITOR, p.id, T, p.contentHash);
  const rejected = rejectPost(db, PUBLISHER, p.id, '사유', T, first.requestHash);
  const second = requestPost(db, EDITOR, p.id, T, rejected.contentHash);
  assert.equal(second.title, first.title);
  assert.notEqual(second.requestHash, first.requestHash, 'the new request has the same value as the rejected one');
  assert.throws(() => approvePost(db, PUBLISHER, p.id, T, first.requestHash), conflict('request_changed'));
  assert.throws(() => rejectPost(db, PUBLISHER, p.id, '또', T, first.requestHash), conflict('request_changed'));
  assert.equal(getPostAdmin(db, p.id).status, 'pending');
  assert.equal(approvePost(db, PUBLISHER, p.id, T, second.requestHash).status, 'published');
});

test('[7-라] posts: every write that changes a post (save, request, approve, reject, restore) changes both the content hash and updated_at, with a frozen clock', async () => {
  const db = await seeded();
  const hashes = new Set();
  let lastAt = 0;
  const step = (label, post) => {
    assert.ok(post.updatedAt > lastAt, `${label}: updatedAt did not grow (${post.updatedAt} <= ${lastAt})`);
    assert.ok(!hashes.has(post.contentHash), `${label}: the content hash is one this post already had`);
    lastAt = post.updatedAt;
    hashes.add(post.contentHash);
    return post;
  };
  let p = step('create', createPost(db, EDITOR, INPUT, T));
  p = step('save (same content)', updatePost(db, EDITOR, p.id, INPUT, T, p.contentHash));
  p = step('request', requestPost(db, EDITOR, p.id, T, p.contentHash));
  p = step('reject', rejectPost(db, PUBLISHER, p.id, '사유', T, p.requestHash));
  p = step('save after reject', updatePost(db, EDITOR, p.id, INPUT, T, p.contentHash));
  p = step('request again', requestPost(db, EDITOR, p.id, T, p.contentHash));
  p = step('approve', approvePost(db, PUBLISHER, p.id, T, p.requestHash));
  const rev = listRevisions(db, p.id)[0];
  p = step('restore', restoreRevision(db, PUBLISHER, p.id, rev.id, T, p.contentHash));
});

test('[7-라] posts: the content hash holds the requester and updated_at (a different requester or time gives a different value)', async () => {
  const db = await seeded();
  const p = createPost(db, EDITOR, INPUT, T);
  const a = requestPost(db, EDITOR, p.id, T, p.contentHash);
  const rejected = rejectPost(db, PUBLISHER, p.id, '사유', T, a.requestHash);
  const b = requestPost(db, { id: 4, role: 'editor' }, p.id, T, rejected.contentHash);
  assert.notEqual(a.requestHash, b.requestHash);
  // 같은 행이라도 요청자 열만 달라지면 값이 달라진다
  const before = getPostAdmin(db, p.id).contentHash;
  db.prepare('update posts set requested_by=? where id=?').run(3, p.id);
  assert.notEqual(getPostAdmin(db, p.id).contentHash, before);
  // updated_at 만 달라져도 값이 달라진다
  const before2 = getPostAdmin(db, p.id).contentHash;
  db.prepare('update posts set updated_at=updated_at+1 where id=?').run(p.id);
  assert.notEqual(getPostAdmin(db, p.id).contentHash, before2);
});

test('[7-라] posts: reading a post (view count) does not change its content hash', async () => {
  const db = await seeded();
  const p = createPost(db, EDITOR, INPUT, T);
  const req = requestPost(db, EDITOR, p.id, T, p.contentHash);
  const pub = approvePost(db, PUBLISHER, p.id, T, req.requestHash);
  db.prepare('update posts set views = views + 5 where id=?').run(p.id);
  assert.equal(getPostAdmin(db, p.id).contentHash, pub.contentHash);
});

test('[7-라] the admin guide says the request values always differ after a write (homepage and posts) and no longer says the post value may stay the same', () => {
  const guide = read('docs/ADMIN_GUIDE.md');
  assert.ok(!guide.includes('다시 요청하면 값이 같을 수 있어요'), '옛 한계 문장이 남았어요');
  assert.ok(guide.includes('같은 내용·같은 메모로 취소한 뒤 바로 다시 올려도 새 요청의 확인값은 달라요'));
  assert.ok(guide.includes('글의 확인값은 글의 번호·상태·내용에 요청자와 마지막으로 바꾼 시각을 더해 만들어요'));
  assert.ok(guide.includes('초안의 마지막 변경 시각은 저장·요청·취소·승인·반려 때마다 앞선 값보다 늘 크게 매기고'));
  assert.ok(!guide.includes('요청 시각은 저장·요청·취소·승인·반려 때마다'), '요청 시각이 아니라 초안의 마지막 변경 시각이 그때마다 커져요');
  assert.ok(guide.includes('백업으로 되돌리면 초안과 글의 값이 백업의 것으로 통째로 바뀌어서'), '되돌리기는 늘 커진다는 말의 예외');
  assert.ok(guide.includes('반려한 글을 같은 내용으로 다시 요청해도 새 확인값이 되고'));
  for (const f of ['docs/ADMIN_GUIDE.md', 'docs/REFERENCE.md', 'docs/DB_SCHEMA.md', 'README.md']) {
    const src = read(f);
    assert.ok(!/요청 정보가 없어|요청자 열이 없/.test(src), `${f}: 게시글에 요청자 열이 없다는 문장이 남았어요`);
    assert.ok(!/같은 ms|같은 밀리초/.test(src), `${f}: 같은 ms 문장이 남았어요`);
  }
});
