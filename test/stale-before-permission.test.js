// [8b-S3] 화면이 본 것과 지금이 다르면(409) 권한 검사(403)보다 먼저 알린다.
// 열어 둔 글이 그 사이 게시됐거나, 열어 둔 승인 요청이 그 사이 다른 요청으로 바뀌었는데 403 이 먼저 나오면 화면은 다시 읽지 않고 옛 상태로 남는다.
// 순서만 바뀐다: 확인값이 맞은 뒤의 시도에서는 권한 검사(403)가 그대로 남는다 (두 검사가 모두 있는지 아래에서 같이 본다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPost, updatePost, deletePost, requestPost, approvePost, restoreRevision, listRevisions, getPostAdmin } from '../server/services/posts.js';
import { getDraft, saveDraft, requestApproval, cancelRequest } from '../server/services/cms.js';
import { seeded, startApp, adminLogin, FIXED_NOW } from './helpers.js';

const EDITOR = { id: 3, role: 'editor' };
const EDITOR_2 = { id: 31, role: 'editor' };
const PUBLISHER = { id: 2, role: 'publisher' };
const INPUT = { category: 'notice', title: '순서 확인', body: '본문', coverImage: '', pinned: false };
const stale = (e) => e.status === 409 && e.code === 'post_changed';
const forbidden = (e) => e.status === 403 && e.code === 'publisher_required';

// 편집자가 초안 편집창을 열어 둔 사이(opened) 승인자가 같은 글을 게시한 상태를 만든다.
function openedThenPublished(db) {
  const p = createPost(db, EDITOR, INPUT, FIXED_NOW);
  updatePost(db, EDITOR, p.id, { ...INPUT, title: '순서 확인 2' }, FIXED_NOW + 1, p.contentHash); // 수정본 하나를 남긴다 (되돌리기 시험용)
  const opened = getPostAdmin(db, p.id).contentHash;
  const req = requestPost(db, EDITOR, p.id, FIXED_NOW + 2, opened);
  approvePost(db, PUBLISHER, p.id, FIXED_NOW + 3, req.requestHash);
  return { id: p.id, opened };
}

test('[8b-S3] updatePost: a window opened before the post was published gets 409 post_changed, not 403', async () => {
  const db = await seeded();
  const { id, opened } = openedThenPublished(db);
  const before = JSON.stringify(getPostAdmin(db, id));
  assert.throws(() => updatePost(db, EDITOR, id, { ...INPUT, title: '옛 화면의 저장' }, FIXED_NOW + 4, opened), stale);
  assert.equal(JSON.stringify(getPostAdmin(db, id)), before, 'nothing changed');
});

test('[8b-S3] updatePost: after re-reading, the editor still gets 403 (both checks remain, only the order changed)', async () => {
  const db = await seeded();
  const { id } = openedThenPublished(db);
  const fresh = getPostAdmin(db, id).contentHash;
  assert.throws(() => updatePost(db, EDITOR, id, { ...INPUT, title: '다시 읽은 뒤의 저장' }, FIXED_NOW + 4, fresh), forbidden);
  assert.equal(getPostAdmin(db, id).title, '순서 확인 2');
  // 승인자는 같은 값으로 저장된다
  assert.equal(updatePost(db, PUBLISHER, id, { ...INPUT, title: '승인자의 저장' }, FIXED_NOW + 5, fresh).title, '승인자의 저장');
});

test('[8b-S3] updatePost: a pending post is still 409 post_locked first, and an editor without the matching hash cannot pass the permission check', async () => {
  const db = await seeded();
  const p = createPost(db, EDITOR, INPUT, FIXED_NOW);
  requestPost(db, EDITOR, p.id, FIXED_NOW + 1, p.contentHash);
  assert.throws(() => updatePost(db, EDITOR, p.id, INPUT, FIXED_NOW + 2, 'x'.repeat(64)), (e) => e.status === 409 && e.code === 'post_locked');
  const { id } = openedThenPublished(db);
  // 맞지 않는 값을 보내면 409 (권한 검사까지 가지 않는다), 맞는 값을 보내도 403 이다. 어느 쪽으로도 편집자가 게시된 글을 바꾸지 못한다.
  assert.throws(() => updatePost(db, EDITOR, id, INPUT, FIXED_NOW + 3, 'x'.repeat(64)), stale);
  assert.throws(() => updatePost(db, EDITOR, id, INPUT, FIXED_NOW + 3, getPostAdmin(db, id).contentHash), forbidden);
});

test('[8b-S3] deletePost: a stale window gets 409 first; with the fresh hash the editor gets 403', async () => {
  const db = await seeded();
  const { id, opened } = openedThenPublished(db);
  assert.throws(() => deletePost(db, EDITOR, id, opened), stale);
  assert.ok(getPostAdmin(db, id), 'the post is still there');
  assert.throws(() => deletePost(db, EDITOR, id, getPostAdmin(db, id).contentHash), forbidden);
  assert.ok(getPostAdmin(db, id), 'the post is still there');
});

test('[8b-S3] restoreRevision: a stale window gets 409 first; with the fresh hash the editor gets 403', async () => {
  const db = await seeded();
  const { id, opened } = openedThenPublished(db);
  const rev = listRevisions(db, id).at(-1);
  assert.throws(() => restoreRevision(db, EDITOR, id, rev.id, FIXED_NOW + 4, opened), stale);
  assert.throws(() => restoreRevision(db, EDITOR, id, rev.id, FIXED_NOW + 4, getPostAdmin(db, id).contentHash), forbidden);
  assert.equal(getPostAdmin(db, id).title, '순서 확인 2');
});

test('[8b-S3] HTTP: an editor window opened before the post was published gets 409 post_changed on PUT and DELETE', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const pub = await adminLogin(client(), 'publisher');
    const made = (await ed.json('POST', '/api/admin/posts', INPUT)).body.post;
    const opened = made.contentHash;
    const asked = await ed.json('POST', `/api/admin/posts/${made.id}/request`, { baseHash: opened });
    assert.equal(asked.status, 200);
    assert.equal((await pub.json('POST', `/api/admin/posts/${made.id}/approve`, { requestHash: asked.body.post.requestHash })).status, 200);
    const put = await ed.json('PUT', `/api/admin/posts/${made.id}`, { ...INPUT, title: '옛 화면', baseHash: opened });
    assert.equal(put.status, 409);
    assert.equal(put.body.error, 'post_changed');
    const del = await ed.json('DELETE', `/api/admin/posts/${made.id}?baseHash=${opened}`);
    assert.equal(del.status, 409);
    assert.equal(del.body.error, 'post_changed');
    const fresh = (await ed.json('GET', `/api/admin/posts/${made.id}`)).body.post.contentHash;
    assert.equal((await ed.json('DELETE', `/api/admin/posts/${made.id}?baseHash=${fresh}`)).body.error, 'publisher_required');
    assert.equal(db.prepare('select count(*) c from posts where id=?').get(made.id).c, 1);
  } finally { await close(); }
});

// ----- 홈페이지 승인 요청 취소 (cms.js cancelRequest 도 같은 모양: 요청자 확인(403) 이 요청의 확인값(409) 보다 먼저였다)
function requestedBy(db, admin, memo, at) {
  const d = getDraft(db);
  const doc = { ...d.doc, settings: { ...d.doc.settings, siteName: `${d.doc.settings.siteName}${memo}` } };
  saveDraft(db, admin.id, doc, at, d.updatedAt);
  requestApproval(db, admin.id, memo, at + 1, getDraft(db).updatedAt);
  return getDraft(db).requestHash;
}

test('[8b-S3] cancelRequest: a window opened on an old request gets 409 request_changed before the owner check (403)', async () => {
  const db = await seeded();
  const first = requestedBy(db, EDITOR, 'A', FIXED_NOW); // 편집자 1 이 올린 요청. 이 화면을 편집자 1 이 열어 둔다
  cancelRequest(db, EDITOR, first, FIXED_NOW + 10); // 다른 창에서 취소
  const second = requestedBy(db, EDITOR_2, 'B', FIXED_NOW + 20); // 편집자 2 가 새 요청을 올림
  assert.notEqual(first, second);
  const before = getDraft(db).status;
  assert.equal(before, 'pending');
  // 편집자 1 은 지금 요청의 주인도 승인자도 아니다. 옛 화면의 취소는 403 이 아니라 409 로 다시 읽게 한다.
  assert.throws(() => cancelRequest(db, EDITOR, first, FIXED_NOW + 30), (e) => e.status === 409 && e.code === 'request_changed');
  // 다시 읽어 지금의 확인값으로 보내면 그때는 403 이다 (두 검사가 모두 남아 있다)
  assert.throws(() => cancelRequest(db, EDITOR, second, FIXED_NOW + 31), (e) => e.status === 403 && e.code === 'forbidden');
  assert.equal(getDraft(db).status, 'pending', 'the request was not cancelled');
  // 요청한 사람 본인은 그대로 취소할 수 있다
  cancelRequest(db, EDITOR_2, second, FIXED_NOW + 32);
  assert.equal(getDraft(db).status, 'editing');
});
