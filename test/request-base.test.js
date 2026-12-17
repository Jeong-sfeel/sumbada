// 고침 5차-c [1]·[7]: 승인 요청·글 수정·되돌리기·삭제는 화면이 본 기준값을 보낸다.
//  홈페이지: baseUpdatedAt (화면이 본 초안의 수정 시각)  → 다르면 409 draft_changed
//  게시글:   baseHash (화면이 본 글의 확인값 contentHash) → 다르면 409 post_changed
//  관리자 API 에서 값이 없으면 400 base_required. 서비스 함수는 값이 있으면 비교하는 선택 인자.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, adminLogin, saveDraftHttp } from './helpers.js';
import { getDraft, requestApproval, saveDraft } from '../server/services/cms.js';
import { createPost, updatePost, requestPost, restoreRevision, deletePost, getPostAdmin, listRevisions } from '../server/services/posts.js';

const DRAFT_MESSAGE = '그 사이 초안이나 승인 요청 상태가 바뀌었어요. 새로 고친 뒤 다시 시도해 주세요.';
const POST_MESSAGE = '그 사이 글이 바뀌었어요. 새로 고친 뒤 내용을 다시 확인해 주세요.';
const BASE_MESSAGE = '화면을 새로 고친 뒤 다시 저장해 주세요.';
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const withTitle = (doc, title) => { const d = structuredClone(doc); d.sections.find((s) => s.type === 'hero').data.title = title; return d; };
const draftOf = async (c) => (await c.json('GET', '/api/admin/content')).body.draft;
const postOf = async (c, id) => (await c.json('GET', `/api/admin/posts/${id}`)).body.post;
const status = (db) => db.prepare('select status from content_draft where id=1').get().status;
const versions = (db) => db.prepare('select count(*) c from content_versions').get().c;
const postBody = (over = {}) => ({ category: 'notice', title: '공지', body: '본문', pinned: false, ...over });

// ------------------------------------------------------------------ [1] 홈페이지 승인 요청
test('[1] content request: the screen sends the draft updatedAt it saw; a different one is 409 draft_changed and nothing becomes pending or published', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const other = await adminLogin(client(), 'publisher');
    const d0 = await draftOf(ed);
    const saved = await saveDraftHttp(ed, withTitle(d0.doc, '내가 본 초안'));
    assert.equal(saved.status, 200);
    const seen = saved.body.updatedAt; // 편집자 화면이 본 기준값 (승인 화면을 연 때)
    // 그 사이 다른 관리자가 초안을 저장한다
    assert.equal((await saveDraftHttp(other, withTitle(d0.doc, '다른 사람이 바꾼 초안'))).status, 200);
    const stale = await ed.json('POST', '/api/admin/content/request', { memo: '낡은 화면', baseUpdatedAt: seen });
    assert.equal(stale.status, 409, JSON.stringify(stale.body));
    assert.equal(stale.body.error, 'draft_changed');
    assert.equal(stale.body.message, DRAFT_MESSAGE);
    assert.equal(status(db), 'editing');
    // 새로 읽은 값으로는 요청된다
    const now = await draftOf(ed);
    const ok = await ed.json('POST', '/api/admin/content/request', { memo: '새 화면', baseUpdatedAt: now.updatedAt });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(status(db), 'pending');
  } finally { await close(); }
});

test('[1] content request without baseUpdatedAt is 400 base_required (undefined, null, empty, text) and nothing becomes pending', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const d0 = await draftOf(ed);
    assert.equal((await saveDraftHttp(ed, withTitle(d0.doc, '값 없는 요청'))).status, 200);
    for (const body of [{ memo: '' }, { memo: '', baseUpdatedAt: null }, { memo: '', baseUpdatedAt: '' }, { memo: '', baseUpdatedAt: 'abc' }]) {
      const r = await ed.json('POST', '/api/admin/content/request', body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.equal(r.body.error, 'base_required');
      assert.equal(r.body.message, BASE_MESSAGE);
    }
    assert.equal(status(db), 'editing');
  } finally { await close(); }
});

test('[1] self-approval: a stale base stops at the request step, so nothing is published; the fresh path works end to end', async () => {
  const { client, close, db } = await startApp();
  try {
    const owner = await adminLogin(client(), 'owner');
    const other = await adminLogin(client(), 'publisher');
    const d0 = await draftOf(owner);
    const seen = (await saveDraftHttp(owner, withTitle(d0.doc, '화면이 본 초안'))).body.updatedAt;
    assert.equal((await saveDraftHttp(other, withTitle(d0.doc, '그 사이 바뀐 초안'))).status, 200);
    const before = versions(db);
    const stale = await owner.json('POST', '/api/admin/content/request', { memo: '', baseUpdatedAt: seen });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'draft_changed');
    assert.equal(versions(db), before, 'nothing may be published');
    const fresh = await draftOf(owner);
    const req = await owner.json('POST', '/api/admin/content/request', { memo: '', baseUpdatedAt: fresh.updatedAt });
    assert.equal(req.status, 200);
    const ok = await owner.json('POST', '/api/admin/content/approve', { requestHash: req.body.requestHash });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(versions(db), before + 1);
  } finally { await close(); }
});

test('[1] requestApproval service keeps the optional base value: compared when given, not required (seeds and direct callers)', async () => {
  const { db, close } = await startApp();
  try {
    const d = getDraft(db);
    saveDraft(db, 3, withTitle(d.doc, '서비스 직접'), Date.now() + 5000);
    assert.throws(() => requestApproval(db, 3, '', Date.now() + 9000, d.updatedAt), (e) => e.status === 409 && e.code === 'draft_changed');
    assert.equal(db.prepare('select status from content_draft where id=1').get().status, 'editing');
    requestApproval(db, 3, '', Date.now() + 9000); // 값 없이도 동작
    assert.equal(db.prepare('select status from content_draft where id=1').get().status, 'pending');
  } finally { await close(); }
});

// ------------------------------------------------------------------ [1] 게시글 승인 요청
test('[1] posts: every status carries contentHash (the same value requestHash takes once pending), and it changes when the content changes', async () => {
  const { client, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const created = (await ed.json('POST', '/api/admin/posts', postBody())).body.post;
    assert.match(created.contentHash, /^[0-9a-f]{64}$/);
    assert.equal(created.requestHash ?? null, null, 'requestHash stays pending-only');
    const edited = (await ed.json('PUT', `/api/admin/posts/${created.id}`, { ...postBody({ body: '다른 본문' }), baseHash: created.contentHash })).body.post;
    assert.notEqual(edited.contentHash, created.contentHash);
    const pending = (await ed.json('POST', `/api/admin/posts/${created.id}/request`, { baseHash: edited.contentHash })).body.post;
    assert.equal(pending.requestHash, pending.contentHash);
    assert.notEqual(pending.contentHash, edited.contentHash, 'the status is part of the hash, so asking for approval changes it (the answer carries the new value)');
  } finally { await close(); }
});

test('[1] post request: a stale baseHash is 409 post_changed (message below) and the post stays a draft; without it 400 base_required', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const other = await adminLogin(client(), 'publisher');
    const created = (await ed.json('POST', '/api/admin/posts', postBody())).body.post;
    const seen = (await postOf(ed, created.id)).contentHash; // 승인 화면이 본 글의 확인값
    assert.equal((await other.json('PUT', `/api/admin/posts/${created.id}`, { ...postBody({ body: '그 사이 바뀐 본문' }), baseHash: seen })).status, 200);
    const stale = await ed.json('POST', `/api/admin/posts/${created.id}/request`, { baseHash: seen });
    assert.equal(stale.status, 409, JSON.stringify(stale.body));
    assert.equal(stale.body.error, 'post_changed');
    assert.equal(stale.body.message, POST_MESSAGE);
    assert.equal(db.prepare('select status from posts where id=?').get(created.id).status, 'draft');
    for (const body of [undefined, {}, { baseHash: '' }, { baseHash: 5 }]) {
      const r = await ed.json('POST', `/api/admin/posts/${created.id}/request`, body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.equal(r.body.error, 'base_required');
    }
    assert.equal(db.prepare('select status from posts where id=?').get(created.id).status, 'draft');
    const now = (await postOf(ed, created.id)).contentHash;
    assert.equal((await ed.json('POST', `/api/admin/posts/${created.id}/request`, { baseHash: now })).body.post.status, 'pending');
  } finally { await close(); }
});

test('[1] self-publish of a post: a stale baseHash stops at the request step and nothing is published', async () => {
  const { client, close, db } = await startApp();
  try {
    const owner = await adminLogin(client(), 'owner');
    const other = await adminLogin(client(), 'publisher');
    const created = (await owner.json('POST', '/api/admin/posts', postBody())).body.post;
    const seen = created.contentHash;
    assert.equal((await other.json('PUT', `/api/admin/posts/${created.id}`, { ...postBody({ title: '그 사이 바뀐 제목' }), baseHash: seen })).status, 200);
    assert.equal((await owner.json('POST', `/api/admin/posts/${created.id}/request`, { baseHash: seen })).status, 409);
    assert.equal(db.prepare('select status from posts where id=?').get(created.id).status, 'draft');
  } finally { await close(); }
});

// ------------------------------------------------------------------ [7] 게시글 수정·되돌리기·삭제
test('[7] post update: a stale baseHash is 409 post_changed and the content is kept; without it 400 base_required; a new post (POST) needs none', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const other = await adminLogin(client(), 'publisher');
    const created = (await ed.json('POST', '/api/admin/posts', postBody())).body.post; // 새 글 만들기: 기준값 없음
    assert.equal(created.title, '공지');
    const seen = created.contentHash;
    assert.equal((await other.json('PUT', `/api/admin/posts/${created.id}`, { ...postBody({ body: '다른 관리자의 본문' }), baseHash: seen })).status, 200);
    const stale = await ed.json('PUT', `/api/admin/posts/${created.id}`, { ...postBody({ body: '낡은 화면의 본문' }), baseHash: seen });
    assert.equal(stale.status, 409, JSON.stringify(stale.body));
    assert.equal(stale.body.error, 'post_changed');
    assert.equal(stale.body.message, POST_MESSAGE);
    assert.equal(db.prepare('select body from posts where id=?').get(created.id).body, '다른 관리자의 본문');
    for (const extra of [{}, { baseHash: '' }, { baseHash: null }, { baseHash: 7 }]) {
      const r = await ed.json('PUT', `/api/admin/posts/${created.id}`, { ...postBody({ body: '값 없는 수정' }), ...extra });
      assert.equal(r.status, 400, JSON.stringify(extra));
      assert.equal(r.body.error, 'base_required');
    }
    assert.equal(db.prepare('select body from posts where id=?').get(created.id).body, '다른 관리자의 본문');
    const now = (await postOf(ed, created.id)).contentHash;
    assert.equal((await ed.json('PUT', `/api/admin/posts/${created.id}`, { ...postBody({ body: '새 화면의 본문' }), baseHash: now })).status, 200);
  } finally { await close(); }
});

test('[7] post update: the lock and permission answers still come before the base value (pending is 409 post_locked, a published post by an editor is 403)', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const created = (await ed.json('POST', '/api/admin/posts', postBody())).body.post;
    const pend = (await ed.json('POST', `/api/admin/posts/${created.id}/request`, { baseHash: created.contentHash })).body.post;
    const locked = await ed.json('PUT', `/api/admin/posts/${created.id}`, { ...postBody({ body: '대기 중 수정' }), baseHash: 'x'.repeat(64) });
    assert.equal(locked.status, 409);
    assert.equal(locked.body.error, 'post_locked');
    assert.ok(pend.contentHash);
    const pubPost = db.prepare("select id from posts where status='published' limit 1").get().id;
    const seen = (await postOf(ed, pubPost)).contentHash;
    const r = await ed.json('PUT', `/api/admin/posts/${pubPost}`, { ...postBody({ body: '몰래 수정' }), baseHash: seen });
    assert.equal(r.status, 403);
    assert.equal(r.body.error, 'publisher_required');
  } finally { await close(); }
});

test('[7] revision restore and delete take the same baseHash (delete: query string): stale is 409, missing is 400, fresh works', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const other = await adminLogin(client(), 'publisher');
    const created = (await ed.json('POST', '/api/admin/posts', postBody())).body.post;
    const id = created.id;
    const v2 = (await ed.json('PUT', `/api/admin/posts/${id}`, { ...postBody({ body: '두 번째 본문' }), baseHash: created.contentHash })).body.post;
    const rev = (await ed.json('GET', `/api/admin/posts/${id}/revisions`)).body.items[0].id;
    const seen = v2.contentHash;
    assert.equal((await other.json('PUT', `/api/admin/posts/${id}`, { ...postBody({ body: '세 번째 본문' }), baseHash: seen })).status, 200);
    // 되돌리기
    const staleRestore = await ed.json('POST', `/api/admin/posts/${id}/revisions/${rev}/restore`, { baseHash: seen });
    assert.equal(staleRestore.status, 409);
    assert.equal(staleRestore.body.error, 'post_changed');
    assert.equal((await ed.json('POST', `/api/admin/posts/${id}/revisions/${rev}/restore`, {})).status, 400);
    assert.equal(db.prepare('select body from posts where id=?').get(id).body, '세 번째 본문');
    // 삭제
    const staleDel = await ed.json('DELETE', `/api/admin/posts/${id}?baseHash=${seen}`);
    assert.equal(staleDel.status, 409);
    assert.equal(staleDel.body.error, 'post_changed');
    const noneDel = await ed.json('DELETE', `/api/admin/posts/${id}`);
    assert.equal(noneDel.status, 400);
    assert.equal(noneDel.body.error, 'base_required');
    assert.ok(db.prepare('select id from posts where id=?').get(id), 'the post must still exist');
    const now = (await postOf(ed, id)).contentHash;
    assert.equal((await ed.json('POST', `/api/admin/posts/${id}/revisions/${rev}/restore`, { baseHash: now })).status, 200);
    const now2 = (await postOf(ed, id)).contentHash;
    assert.equal((await ed.json('DELETE', `/api/admin/posts/${id}?baseHash=${now2}`)).status, 200);
    assert.equal(db.prepare('select id from posts where id=?').get(id), undefined);
  } finally { await close(); }
});

test('[1][7] post service functions keep the optional base value: compared when given, not required', async () => {
  const { db, close } = await startApp();
  try {
    const ED = { id: 3, role: 'editor' };
    const PUB = { id: 2, role: 'publisher' };
    const p = createPost(db, ED, postBody());
    assert.throws(() => updatePost(db, ED, p.id, postBody({ body: 'x' }), Date.now(), 'f'.repeat(64)), (e) => e.status === 409 && e.code === 'post_changed');
    assert.throws(() => requestPost(db, ED, p.id, Date.now(), 'f'.repeat(64)), (e) => e.status === 409 && e.code === 'post_changed');
    assert.throws(() => deletePost(db, ED, p.id, 'f'.repeat(64)), (e) => e.status === 409 && e.code === 'post_changed');
    updatePost(db, ED, p.id, postBody({ body: '값 없이' }), Date.now()); // 값 없이도 동작
    const rev = listRevisions(db, p.id)[0].id;
    assert.throws(() => restoreRevision(db, ED, p.id, rev, Date.now(), 'f'.repeat(64)), (e) => e.status === 409 && e.code === 'post_changed');
    restoreRevision(db, ED, p.id, rev, Date.now());
    assert.equal(requestPost(db, ED, p.id, Date.now(), getPostAdmin(db, p.id).contentHash).status, 'pending');
    void PUB;
  } finally { await close(); }
});

// ------------------------------------------------------------------ 화면 (소스 확인)
test('[1][소스 확인] approvals screen: [승인 요청] and [바로 승인·게시] send the draft updatedAt the screen saw; a changed draft or post reloads the screen', () => {
  const src = read('public/assets/js/admin/pages/approvals.js');
  const request = src.slice(src.indexOf("closest('[data-request]')"), src.indexOf("closest('[data-self]')"));
  const self = src.slice(src.indexOf("closest('[data-self]')"), src.indexOf("closest('[data-approve]')"));
  // (9차) 기준값은 단추를 누른 순간 seen 에 잡아 그 값을 보낸다
  assert.match(src, /const seen = \{ updatedAt: d\.updatedAt, requestHash: d\.requestHash \};/);
  assert.match(request, /baseUpdatedAt:\s*seen\.updatedAt/, '[승인 요청]이 baseUpdatedAt 을 보내야 해요');
  assert.match(self, /baseUpdatedAt:\s*seen\.updatedAt/, '[자체 승인]이 baseUpdatedAt 을 보내야 해요');
  assert.match(self, /requestHash:\s*q\.requestHash/, '자체 승인은 요청 응답의 확인값을 승인에 보내요');
  assert.ok(/draft_changed/.test(src) && /post_changed/.test(src), '바뀐 것을 알게 되면 화면을 새로 고쳐야 해요');
});

test('[1][7][소스 확인] posts screen: save, request, self-publish, restore and delete send the post hash the screen saw', () => {
  const src = read('public/assets/js/admin/pages/posts.js');
  // (9차) 기준값은 단추를 누른 순간 잡아 (저장: sent, 그 밖: pressed) 그 값을 보낸다
  assert.match(src, /method: 'PUT', body: \{ \.\.\.body\(\), baseHash: sent\.baseHash \}/, '저장(수정)이 baseHash 를 보내야 해요');
  assert.match(src, /\/request`, \{ method: 'POST', body: \{ baseHash: pressed\.baseHash \} \}/g, '[승인 요청]이 baseHash 를 보내야 해요');
  const selfpub = src.slice(src.indexOf("closest('[data-selfpub]')"), src.indexOf('if (pressed.revId)'));
  assert.match(selfpub, /baseHash: pressed\.baseHash/, '[자체 승인]이 baseHash 를 보내야 해요');
  assert.match(selfpub, /requestHash: q\.post\.requestHash/);
  const rev = src.slice(src.indexOf('if (pressed.revId)'), src.indexOf("closest('[data-delete]')"));
  assert.match(rev, /baseHash: pressed\.baseHash/, '되돌리기가 baseHash 를 보내야 해요');
  const del = src.slice(src.indexOf("closest('[data-delete]')"));
  assert.match(del, /baseHash=\$\{encodeURIComponent\(pressed\.baseHash\)\}/, '삭제가 baseHash 를 보내야 해요');
  assert.ok(/post_changed/.test(src), '글이 바뀌었다는 답을 받으면 새로 열어야 해요');
});
