// 승인 대기 요청의 확인값은 '요청 하나'를 가리킨다: 본문 해시 + 요청자 + 요청 시각 + 메모.
// 취소된 요청과 같은 본문이 다른 메모·다른 요청자·다른 시각으로 다시 올라와도, 옛 화면의 [요청 취소]·[반려]·[승인] 은 새 요청에 먹히지 않는다.
// DB 의 request_hash 는 본문이 맞는지 보는 값으로 그대로 둔다 (되돌리기의 '어긋난 승인 대기' 검사가 쓴다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getDraft, saveDraft, requestApproval, cancelRequest, approve, reject } from '../server/services/cms.js';
import { startApp, adminLogin, saveDraftHttp, requestContentHttp, seeded, FIXED_NOW } from './helpers.js';
import { DEFAULT_SITE_DOC } from '../server/seed/site-content.js';

const EDITOR = { id: 3, role: 'editor' };
const PUBLISHER = { id: 2, role: 'publisher' };
const MESSAGE = '그 사이 승인 요청이 바뀌었어요. 새로 고친 뒤 내용을 다시 확인해 주세요.';
const draftRow = (db) => db.prepare('select * from content_draft where id=1').get();
const sha = (s) => createHash('sha256').update(s).digest('hex');
const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

async function withSameBody() {
  const db = await seeded();
  const doc = structuredClone(DEFAULT_SITE_DOC);
  doc.sections.find((s) => s.type === 'hero').data.title = '같은 본문';
  saveDraft(db, EDITOR.id, doc, FIXED_NOW);
  return db;
}

// 요청자·메모·시각 중 하나만 다르게 해서 같은 본문을 다시 올린다.
const VARIANTS = [
  ['memo', { adminId: EDITOR.id, memo: '다른 메모', now: FIXED_NOW + 1000 }],
  ['requester', { adminId: PUBLISHER.id, memo: '메모', now: FIXED_NOW + 1000 }],
  ['time', { adminId: EDITOR.id, memo: '메모', now: FIXED_NOW + 5000 }],
];

test('[2] the same body requested again with another memo, requester or time gets a different confirmation value (the DB body hash stays the same)', async () => {
  const db = await withSameBody();
  requestApproval(db, EDITOR.id, '메모', FIXED_NOW + 1000);
  const first = getDraft(db).requestHash;
  const bodyHash = draftRow(db).request_hash;
  cancelRequest(db, EDITOR, first);
  const seen = new Set([first]);
  for (const [what, v] of VARIANTS) {
    if (what === 'time') requestApproval(db, EDITOR.id, '메모', v.now); else requestApproval(db, v.adminId, v.memo, v.now);
    const token = getDraft(db).requestHash;
    assert.ok(!seen.has(token), `${what} 만 달라도 확인값이 달라야 해요`);
    seen.add(token);
    assert.equal(draftRow(db).request_hash, bodyHash, 'DB 의 request_hash 는 본문 해시 그대로예요');
    assert.equal(draftRow(db).request_hash, sha(draftRow(db).request_snapshot));
    cancelRequest(db, EDITOR.id === v.adminId ? EDITOR : PUBLISHER, token);
  }
});

test('[2] the value the request call returns is the value the draft shows, and it is not the bare body hash', async () => {
  const db = await withSameBody();
  const r = requestApproval(db, EDITOR.id, '메모', FIXED_NOW + 1000);
  assert.equal(r.requestHash, getDraft(db).requestHash);
  assert.notEqual(r.requestHash, draftRow(db).request_hash);
  assert.match(r.requestHash, /^[0-9a-f]{64}$/);
});

for (const [what, v] of VARIANTS) {
  test(`[2] an old screen's cancel, reject and approve do nothing to the same body requested again with another ${what} (409 request_changed); the new value works`, async () => {
    const db = await withSameBody();
    requestApproval(db, EDITOR.id, '메모', FIXED_NOW + 1000);
    const old = getDraft(db).requestHash;
    cancelRequest(db, EDITOR, old);
    requestApproval(db, v.adminId, v.memo, v.now);
    const current = getDraft(db).requestHash;
    const before = draftRow(db);
    assert.notEqual(current, old);
    for (const [name, fn] of [
      ['cancel', () => cancelRequest(db, PUBLISHER, old)],
      ['reject', () => reject(db, PUBLISHER, '사유', FIXED_NOW + 9000, old)],
      ['approve', () => approve(db, PUBLISHER, '', FIXED_NOW + 9000, old)],
    ]) {
      assert.throws(fn, (e) => e.status === 409 && e.code === 'request_changed' && e.message === MESSAGE, name);
      assert.deepEqual(draftRow(db), before, `${name} 이 초안을 바꿨어요`);
    }
    assert.equal(approve(db, PUBLISHER, '', FIXED_NOW + 9000, current).version, 2);
  });
}

test('[2] over HTTP: cancel, then request the same body with another memo; the old screen\'s approve and cancel get 409, the new value approves', async () => {
  const { client, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const pub = await adminLogin(client(), 'publisher');
    const d = (await ed.json('GET', '/api/admin/content')).body.draft;
    const doc = structuredClone(d.doc);
    doc.sections.find((s) => s.type === 'hero').data.title = '같은 본문 HTTP';
    assert.equal((await saveDraftHttp(ed, doc)).status, 200);
    const first = (await requestContentHttp(ed, '첫 메모')).body.requestHash;
    assert.equal((await ed.json('POST', '/api/admin/content/cancel', { requestHash: first })).status, 200);
    const second = (await requestContentHttp(ed, '둘째 메모')).body.requestHash;
    assert.notEqual(second, first);
    for (const [who, path, extra] of [[pub, 'approve', {}], [ed, 'cancel', {}], [pub, 'reject', { comment: '사유' }]]) {
      const r = await who.json('POST', `/api/admin/content/${path}`, { requestHash: first, ...extra });
      assert.equal(r.status, 409, path);
      assert.equal(r.body.error, 'request_changed', path);
    }
    assert.equal((await ed.json('GET', '/api/admin/content')).body.draft.status, 'pending');
    assert.equal((await pub.json('POST', '/api/admin/content/approve', { requestHash: second })).status, 200);
  } finally { await close(); }
});

test('[2][소스 확인] the broken-request check still uses the DB body hash (no new column)', () => {
  const cms = read('server/services/cms.js');
  assert.ok(cms.includes('sha(row.request_snapshot) === row.request_hash'), 'releaseBrokenRequest 는 본문 해시를 봐요');
  assert.ok(cms.includes('sha(row.request_snapshot) !== row.request_hash'), 'approve 의 snapshot_mismatch 는 본문 해시를 봐요');
  assert.ok(!read('server/schema.sql').includes('request_token'), '새 열을 만들지 않아요');
});
