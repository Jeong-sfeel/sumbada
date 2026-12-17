// 글의 기준값(contentHash·requestHash)은 글의 상태(status)도 담는다: 초안 편집창을 열어 둔 사이 다른 관리자가 같은 내용을 게시했으면, 옛 화면의 저장은 409 post_changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPost, updatePost, requestPost, approvePost, rejectPost, getPostAdmin, restoreRevision, listRevisions } from '../server/services/posts.js';
import { seeded, startApp, adminLogin, FIXED_NOW } from './helpers.js';

const EDITOR = { id: 3, role: 'editor' };
const PUBLISHER = { id: 2, role: 'publisher' };
const INPUT = { category: 'notice', title: '상태 확인', body: '본문', coverImage: '', pinned: false };

test('[12] the same content has a different contentHash in each status (draft, pending, published, rejected)', async () => {
  const db = await seeded();
  const p = createPost(db, EDITOR, INPUT, FIXED_NOW);
  const hashes = { draft: p.contentHash };
  const req = requestPost(db, EDITOR, p.id, FIXED_NOW + 1, p.contentHash);
  hashes.pending = req.contentHash;
  assert.equal(req.requestHash, req.contentHash, 'while pending, the request hash is the content hash');
  const rej = rejectPost(db, PUBLISHER, p.id, '사유', FIXED_NOW + 2, req.requestHash);
  hashes.rejected = rej.contentHash;
  const again = requestPost(db, EDITOR, p.id, FIXED_NOW + 3, rej.contentHash);
  const pub = approvePost(db, PUBLISHER, p.id, FIXED_NOW + 4, again.requestHash);
  hashes.published = pub.contentHash;
  assert.equal(new Set(Object.values(hashes)).size, 4, JSON.stringify(hashes));
});

test('[12] an editor window opened on the draft cannot save after another admin published the same content (409 post_changed, nothing changes)', async () => {
  const db = await seeded();
  const p = createPost(db, EDITOR, INPUT, FIXED_NOW);
  const opened = p.contentHash; // 편집창이 연 시점의 기준값
  const req = requestPost(db, EDITOR, p.id, FIXED_NOW + 1, opened);
  approvePost(db, PUBLISHER, p.id, FIXED_NOW + 2, req.requestHash);
  const before = JSON.stringify(getPostAdmin(db, p.id));
  assert.throws(() => updatePost(db, PUBLISHER, p.id, { ...INPUT, title: '옛 화면의 저장' }, FIXED_NOW + 3, opened), (e) => e.status === 409 && e.code === 'post_changed');
  assert.equal(JSON.stringify(getPostAdmin(db, p.id)), before);
  // 새로 고쳐 받은 값으로는 저장된다
  const fresh = getPostAdmin(db, p.id).contentHash;
  assert.equal(updatePost(db, PUBLISHER, p.id, { ...INPUT, title: '새 화면의 저장' }, FIXED_NOW + 4, fresh).title, '새 화면의 저장');
});

test('[12] approval flow still works with the new values: request answer carries the new requestHash that self-approval uses', async () => {
  const { client, close } = await startApp();
  try {
    const pub = await adminLogin(client(), 'publisher');
    const created = (await pub.json('POST', '/api/admin/posts', INPUT)).body.post;
    const q = await pub.json('POST', `/api/admin/posts/${created.id}/request`, { baseHash: created.contentHash });
    assert.equal(q.status, 200);
    assert.notEqual(q.body.post.requestHash, created.contentHash, 'the request hash must be new (status is part of it)');
    const a = await pub.json('POST', `/api/admin/posts/${created.id}/approve`, { requestHash: q.body.post.requestHash });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(a.body.post.status, 'published');
    // 옛 값(요청 전 화면)으로 승인하려던 요청은 이미 끝난 글이라 승인 대기가 아니다
    const stale = await pub.json('POST', `/api/admin/posts/${created.id}/approve`, { requestHash: created.contentHash });
    assert.equal(stale.status, 409);
  } finally { await close(); }
});

test('[12] restoring a revision answers 409 with the hash seen before the status changed', async () => {
  const db = await seeded();
  const p = createPost(db, EDITOR, INPUT, FIXED_NOW);
  const v2 = updatePost(db, EDITOR, p.id, { ...INPUT, title: '둘째' }, FIXED_NOW + 1, p.contentHash);
  const rev = listRevisions(db, p.id)[0].id;
  const req = requestPost(db, EDITOR, p.id, FIXED_NOW + 2, v2.contentHash);
  approvePost(db, PUBLISHER, p.id, FIXED_NOW + 3, req.requestHash);
  assert.throws(() => restoreRevision(db, PUBLISHER, p.id, rev, FIXED_NOW + 4, v2.contentHash), (e) => e.status === 409 && e.code === 'post_changed');
});
