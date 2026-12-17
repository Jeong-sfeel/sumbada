// 고침 10차 [관찰 1]: 화면의 입력 한도와 서버의 한도가 같다. 승인 요청 메모·승인 메모·복원 메모는 300자까지 그대로 저장하고, 넘으면 400 invalid_memo 로 거절한다 (말없이 자르지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, adminLogin, saveDraftHttp, requestContentHttp, decideContentHttp, FIXED_NOW } from './helpers.js';

const MEMO_MESSAGE = '메모는 300자 안으로 적어 주세요.';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
/** 초안의 첫 화면 제목을 바꿔 저장한다 (게시본과 달라야 승인 요청이 된다). */
async function change(c, title) {
  const doc = (await c.json('GET', '/api/admin/content')).body.draft.doc;
  doc.sections.find((x) => x.type === 'hero').data.title = title;
  const r = await saveDraftHttp(c, doc);
  assert.equal(r.status, 200, JSON.stringify(r.body));
}
const draftRow = (db) => db.prepare('select status, request_memo from content_draft where id=1').get();

test('[10차-6] approval request memo: 300 characters are stored as they are, 301 is 400 invalid_memo and nothing changes (it is no longer cut to 200 silently)', async () => {
  const { client, close, db } = await startApp({ now: () => FIXED_NOW });
  try {
    const ed = await adminLogin(client(), 'editor');
    await change(ed, '바꾼 제목 1');
    const long = '가'.repeat(300);
    const tooLong = '가'.repeat(301);
    const before = draftRow(db);
    const bad = await requestContentHttp(ed, tooLong);
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, 'invalid_memo');
    assert.equal(bad.body.message, MEMO_MESSAGE);
    assert.deepEqual({ ...draftRow(db) }, { ...before }, '아무것도 바뀌지 않았다');
    const ok = await requestContentHttp(ed, long);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal([...draftRow(db).request_memo].length, 300);
    assert.equal(draftRow(db).request_memo, long);
    // 200자를 넘는 메모도 그대로 (예전에는 200자에서 잘렸다)
    const pub = await adminLogin(client(), 'publisher');
    const approved = await decideContentHttp(pub, 'approve');
    assert.equal(approved.status, 200);
    assert.equal(db.prepare('select memo from content_versions where version_no=?').get(approved.body.version).memo, long);
  } finally { await close(); }
});

test('[10차-6] approval memo (the approver\'s own memo) and the restore memo have the same 300-character limit; the rejection reason already had it', async () => {
  const { client, close, db } = await startApp({ now: () => FIXED_NOW });
  try {
    const ed = await adminLogin(client(), 'editor');
    const pub = await adminLogin(client(), 'publisher');
    await change(ed, '바꾼 제목 2');
    assert.equal((await requestContentHttp(ed, '')).status, 200);
    const tooLong = '나'.repeat(301);
    const bad = await decideContentHttp(pub, 'approve', { memo: tooLong });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, 'invalid_memo');
    assert.equal(draftRow(db).status, 'pending', '요청은 그대로 대기 중이다');
    const ok = await decideContentHttp(pub, 'approve', { memo: '나'.repeat(300) });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const restoreBad = await pub.json('POST', '/api/admin/content/versions/1/restore', { memo: tooLong, basePublishedVersion: ok.body.version });
    assert.equal(restoreBad.status, 400);
    assert.equal(restoreBad.body.error, 'invalid_memo');
    const restoreOk = await pub.json('POST', '/api/admin/content/versions/1/restore', { memo: '나'.repeat(300), basePublishedVersion: ok.body.version });
    assert.equal(restoreOk.status, 200, JSON.stringify(restoreOk.body));
    // 반려 사유 (원래 300자)
    await change(ed, '바꾼 제목 3');
    assert.equal((await requestContentHttp(ed, '')).status, 200);
    assert.equal((await decideContentHttp(pub, 'reject', { comment: '다'.repeat(301) })).status, 400);
    assert.equal((await decideContentHttp(pub, 'reject', { comment: '다'.repeat(300) })).status, 200);
  } finally { await close(); }
});

test('[소스 확인][10차-6] the server no longer cuts texts silently in the approval flow (no .slice on the memo)', () => {
  const cms = read('server/services/cms.js');
  const flow = cms.slice(cms.indexOf('export function requestApproval'), cms.indexOf('export function reject'));
  assert.ok(!/memo[^\n]*\.slice\(/.test(flow), '메모를 slice 로 자르는 줄이 없다');
  assert.ok(cms.includes("'invalid_memo'"));
});
