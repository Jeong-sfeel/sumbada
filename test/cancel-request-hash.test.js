// [요청 취소] 에도 확인값: 화면이 본 요청의 requestHash 를 보낸다. 관리자 API 에서 없으면 400 request_hash_required,
// 지금 대기 중인 요청과 다르면 409 request_changed (기존 문구). 게시글에는 요청 취소 길이 없다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startApp, adminLogin, saveDraftHttp, requestContentHttp } from './helpers.js';
import { getDraft, saveDraft, requestApproval, cancelRequest } from '../server/services/cms.js';

const NO_HASH = '요청의 확인값이 없어요. 화면을 새로 고친 뒤 다시 시도해 주세요.'; // 승인·반려·취소 모두 같은 문장
const MESSAGE = '그 사이 승인 요청이 바뀌었어요. 새로 고친 뒤 내용을 다시 확인해 주세요.';
const withTitle = (doc, title) => { const d = structuredClone(doc); d.sections.find((s) => s.type === 'hero').data.title = title; return d; };
const draftOf = async (c) => (await c.json('GET', '/api/admin/content')).body.draft;
async function pendingRequest(ed, title) {
  const d = await draftOf(ed);
  assert.equal((await saveDraftHttp(ed, withTitle(d.doc, title))).status, 200);
  const r = await requestContentHttp(ed, title);
  assert.equal(r.status, 200);
  return r.body.requestHash;
}
const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

test('[13] cancel without a requestHash is 400 request_hash_required and the request stays pending', async () => {
  const { client, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    await pendingRequest(ed, '확인값 없이 취소');
    for (const body of [undefined, {}, { requestHash: '' }, { requestHash: 5 }]) {
      const r = await ed.json('POST', '/api/admin/content/cancel', body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.equal(r.body.error, 'request_hash_required');
      assert.equal(r.body.message, NO_HASH);
    }
    assert.equal((await draftOf(ed)).status, 'pending');
  } finally { await close(); }
});

test('[13] cancel with the hash of an older request is 409 request_changed (existing message) and the newer request stays pending', async () => {
  const { client, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const old = await pendingRequest(ed, '처음 요청');
    assert.equal((await ed.json('POST', '/api/admin/content/cancel', { requestHash: old })).status, 200);
    const current = await pendingRequest(ed, '다시 올린 요청');
    assert.notEqual(current, old);
    const stale = await ed.json('POST', '/api/admin/content/cancel', { requestHash: old });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'request_changed');
    assert.equal(stale.body.message, MESSAGE);
    assert.equal((await draftOf(ed)).status, 'pending');
    assert.equal((await draftOf(ed)).requestHash, current);
  } finally { await close(); }
});

test('[13] cancel with the current hash works for the requester and for a publisher', async () => {
  const { client, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const pub = await adminLogin(client(), 'publisher');
    const first = await pendingRequest(ed, '요청자가 취소');
    assert.equal((await ed.json('POST', '/api/admin/content/cancel', { requestHash: first })).status, 200);
    assert.equal((await draftOf(ed)).status, 'editing');
    const second = await pendingRequest(ed, '승인자가 취소');
    assert.equal((await pub.json('POST', '/api/admin/content/cancel', { requestHash: second })).status, 200);
    assert.equal((await draftOf(ed)).status, 'editing');
    assert.equal((await ed.json('POST', '/api/admin/content/cancel', { requestHash: second })).status, 409); // 대기 중인 요청이 없다
  } finally { await close(); }
});

test('[13] the service keeps the optional value (seeds and direct callers): compared when given, not required', async () => {
  const { close, db } = await startApp();
  try {
    const d = getDraft(db);
    saveDraft(db, 3, withTitle(d.doc, '서비스 직접'), Date.now() + 5000);
    requestApproval(db, 3, '', Date.now() + 9000);
    assert.throws(() => cancelRequest(db, { id: 3, role: 'editor' }, 'f'.repeat(64)), (e) => e.status === 409 && e.code === 'request_changed');
    assert.equal(db.prepare('select status from content_draft where id=1').get().status, 'pending');
    cancelRequest(db, { id: 3, role: 'editor' }); // 값 없이도 동작
    assert.equal(db.prepare('select status from content_draft where id=1').get().status, 'editing');
  } finally { await close(); }
});

test('[13][소스 확인] both screens send the request hash they saw with the cancel, and there is no post cancel route', () => {
  const content = read('public/assets/js/admin/pages/content.js');
  const approvals = read('public/assets/js/admin/pages/approvals.js');
  assert.match(content, /content\/cancel',\s*\{\s*method: 'POST',\s*body: \{ requestHash: data\.draft\.requestHash \}/);
  // (9차) 확인값은 단추를 누른 순간 seen 에 잡아 그 값을 보낸다
  assert.match(approvals, /const seen = \{ updatedAt: d\.updatedAt, requestHash: d\.requestHash \};/);
  assert.match(approvals, /content\/cancel',\s*\{\s*method: 'POST',\s*body: \{ requestHash: seen\.requestHash \}/);
  assert.ok(!/r\.post\('\/posts\/:id\/cancel'/.test(read('server/routes/admin/posts.js')), '게시글에는 요청 취소 길이 없어야 해요 (있으면 같은 식으로 확인값을 받아야 해요)');
});
