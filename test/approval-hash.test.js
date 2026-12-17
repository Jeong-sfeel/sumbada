// 승인자가 본 요청 = 게시되는 요청: 승인·반려는 화면이 본 요청의 확인값(requestHash)을 보내고, 지금 대기 중인 요청과 다르면 게시하지 않는다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, adminLogin, saveDraftHttp, decideContentHttp, decidePostHttp, requestContentHttp, requestPostHttp, updatePostHttp } from './helpers.js';

const MESSAGE = '그 사이 승인 요청이 바뀌었어요. 새로 고친 뒤 내용을 다시 확인해 주세요.';
const heroTitle = (doc) => doc.sections.find((s) => s.type === 'hero')?.data.title;
const withTitle = (doc, title) => { const d = structuredClone(doc); d.sections.find((s) => s.type === 'hero').data.title = title; return d; };
const draftOf = async (c) => (await c.json('GET', '/api/admin/content')).body.draft;
const versions = (db) => db.prepare('select count(*) c from content_versions').get().c;

async function pendingRequest(ed, title) {
  const d = await draftOf(ed);
  assert.equal((await saveDraftHttp(ed, withTitle(d.doc, title))).status, 200);
  const r = await requestContentHttp(ed, title);
  assert.equal(r.status, 200);
  return r.body.requestHash;
}

test('[14] the approval info carries the request hash only while a request is pending, and the request answer carries it too', async () => {
  const { client, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    assert.equal((await draftOf(ed)).requestHash ?? null, null);
    const hash = await pendingRequest(ed, '해시 확인');
    assert.match(hash, /^[0-9a-f]{64}$/);
    assert.equal((await draftOf(ed)).requestHash, hash);
    assert.equal((await ed.json('POST', '/api/admin/content/cancel', { requestHash: hash })).status, 200);
    assert.equal((await draftOf(ed)).requestHash ?? null, null);
  } finally { await close(); }
});

const NO_HASH = '요청의 확인값이 없어요. 화면을 새로 고친 뒤 다시 시도해 주세요.'; // 승인·반려·취소 모두 같은 문장

test('[14] approve and reject without a requestHash are refused with 400 and change nothing', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const pub = await adminLogin(client(), 'publisher');
    await pendingRequest(ed, '해시 없음');
    const before = versions(db);
    for (const [action, body] of [['approve', {}], ['approve', { requestHash: '' }], ['reject', { comment: '사유' }], ['approve', { requestHash: 123 }]]) {
      const r = await pub.json('POST', `/api/admin/content/${action}`, body);
      assert.equal(r.status, 400, `${action} ${JSON.stringify(body)}`);
      assert.equal(r.body.error, 'request_hash_required');
      assert.equal(r.body.message, NO_HASH);
    }
    assert.equal(versions(db), before);
    assert.equal((await draftOf(pub)).status, 'pending');
  } finally { await close(); }
});

test('[14] the request was cancelled and sent again with other content after the approver looked: approving with the old hash is 409 request_changed, nothing is published; the new hash works', async () => {
  const { client, close, db, base } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const pub = await adminLogin(client(), 'publisher');
    const seenByApprover = await pendingRequest(ed, '처음 요청');
    assert.equal((await ed.json('POST', '/api/admin/content/cancel', { requestHash: seenByApprover })).status, 200);
    const second = await pendingRequest(ed, '다시 올린 요청');
    assert.notEqual(second, seenByApprover);
    const before = versions(db);
    const stale = await pub.json('POST', '/api/admin/content/approve', { requestHash: seenByApprover });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'request_changed');
    assert.equal(stale.body.message, MESSAGE);
    assert.equal(versions(db), before, 'a version was published');
    assert.equal((await draftOf(pub)).status, 'pending');
    assert.notEqual(heroTitle((await (await fetch(`${base}/api/site`)).json()).doc), '다시 올린 요청');
    const ok = await pub.json('POST', '/api/admin/content/approve', { requestHash: second });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(heroTitle((await (await fetch(`${base}/api/site`)).json()).doc), '다시 올린 요청');
  } finally { await close(); }
});

test('[14] reject with a stale hash is 409 and the request stays pending; with the current hash it is rejected', async () => {
  const { client, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const pub = await adminLogin(client(), 'publisher');
    const old = await pendingRequest(ed, '반려 전 요청');
    await ed.json('POST', '/api/admin/content/cancel', { requestHash: old });
    const current = await pendingRequest(ed, '바뀐 요청');
    const stale = await pub.json('POST', '/api/admin/content/reject', { requestHash: old, comment: '사유' });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'request_changed');
    assert.equal((await draftOf(pub)).status, 'pending');
    assert.equal((await pub.json('POST', '/api/admin/content/reject', { requestHash: current, comment: '사유' })).status, 200);
    assert.equal((await draftOf(pub)).status, 'rejected');
  } finally { await close(); }
});

test('[14] the self-approval path (request, then approve with the hash the request answer gave) works', async () => {
  const { client, close } = await startApp();
  try {
    const owner = await adminLogin(client(), 'owner');
    const d = await draftOf(owner);
    assert.equal((await saveDraftHttp(owner, withTitle(d.doc, '자체 승인'))).status, 200);
    const req = await requestContentHttp(owner, '');
    const r = await owner.json('POST', '/api/admin/content/approve', { requestHash: req.body.requestHash });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  } finally { await close(); }
});

// ----- 게시판 -----
async function makePendingPost(ed, body = '본문') {
  const created = await ed.json('POST', '/api/admin/posts', { category: 'notice', title: '공지', body, pinned: false });
  const id = created.body.post.id;
  const req = await requestPostHttp(ed, id);
  assert.equal(req.body.post.status, 'pending');
  return { id, hash: req.body.post.requestHash };
}

test('[14] posts: the pending post carries requestHash; approve and reject without it are 400', async () => {
  const { client, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const pub = await adminLogin(client(), 'publisher');
    const { id, hash } = await makePendingPost(ed);
    assert.match(hash, /^[0-9a-f]{64}$/);
    const list = (await pub.json('GET', '/api/admin/posts?status=pending')).body.items;
    assert.equal(list.find((p) => p.id === id).requestHash, hash);
    const draftPost = (await ed.json('POST', '/api/admin/posts', { category: 'notice', title: '초안', body: 'x' })).body.post;
    assert.equal(draftPost.requestHash ?? null, null);
    for (const action of ['approve', 'reject']) {
      const r = await pub.json('POST', `/api/admin/posts/${id}/${action}`, { comment: '사유' });
      assert.equal(r.status, 400, action);
      assert.equal(r.body.error, 'request_hash_required');
      assert.equal(r.body.message, NO_HASH);
    }
    assert.equal((await pub.json('GET', `/api/admin/posts/${id}`)).body.post.status, 'pending');
  } finally { await close(); }
});

test('[14] posts: rejected by someone else, edited and requested again with other content: approving with the hash seen earlier is 409 request_changed and nothing is published', async () => {
  const { client, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const pub = await adminLogin(client(), 'publisher');
    const owner = await adminLogin(client(), 'owner');
    const { id, hash: seen } = await makePendingPost(ed, '처음 본문');
    assert.equal((await decidePostHttp(owner, id, 'reject', { comment: '고쳐 주세요' })).status, 200);
    assert.equal((await updatePostHttp(ed, id, { category: 'notice', title: '공지', body: '완전히 다른 본문' })).status, 200);
    const again = await requestPostHttp(ed, id);
    const current = again.body.post.requestHash;
    assert.notEqual(current, seen);
    const stale = await pub.json('POST', `/api/admin/posts/${id}/approve`, { requestHash: seen });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'request_changed');
    assert.equal(stale.body.message, MESSAGE);
    assert.equal((await pub.json('GET', `/api/admin/posts/${id}`)).body.post.status, 'pending');
    const staleReject = await pub.json('POST', `/api/admin/posts/${id}/reject`, { requestHash: seen, comment: '사유' });
    assert.equal(staleReject.status, 409);
    const ok = await pub.json('POST', `/api/admin/posts/${id}/approve`, { requestHash: current });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.post.status, 'published');
    assert.equal(ok.body.post.body, '완전히 다른 본문');
  } finally { await close(); }
});

test('[14] posts: the hash belongs to one post — the hash of another pending post is refused', async () => {
  const { client, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const pub = await adminLogin(client(), 'publisher');
    const a = await makePendingPost(ed, '글 가');
    const b = await makePendingPost(ed, '글 나');
    const r = await pub.json('POST', `/api/admin/posts/${b.id}/approve`, { requestHash: a.hash });
    assert.equal(r.status, 409);
  } finally { await close(); }
});

test('[14] the admin guide and the approval screen describe and send the check', () => {
  const guide = readFileSync(new URL('../docs/ADMIN_GUIDE.md', import.meta.url), 'utf8');
  assert.ok(guide.includes('승인자가 본 내용과 실제로 게시되는 내용이 항상 같게 하려고요.'));
  assert.ok(guide.includes('승인·반려를 누를 때(홈페이지 요청은 [요청 취소]를 누를 때도) 화면이 본 요청의 확인값을 함께 보내요. 그 사이 요청이 취소되고 다른 내용으로 다시 올라왔다면 게시·취소하지 않고 새로 고치라고 안내해요. 게시판 글도 승인·반려가 같아요 (글에는 요청 취소 버튼이 없어요).'));
  const screen = readFileSync(new URL('../public/assets/js/admin/pages/approvals.js', import.meta.url), 'utf8');
  assert.ok((screen.match(/requestHash/g) || []).length >= 5, 'approvals.js does not send requestHash for content and posts');
  const posts = readFileSync(new URL('../public/assets/js/admin/pages/posts.js', import.meta.url), 'utf8');
  assert.ok(/approve[\s\S]{0,200}requestHash/.test(posts), 'posts.js does not send requestHash when approving');
});
