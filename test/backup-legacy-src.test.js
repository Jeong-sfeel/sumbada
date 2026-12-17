// [8b-R2] 백업 되돌리기는 새 이미지 주소 규칙(isAllowedImageSrc) 때문에 거절되지 않는다.
// 이 규칙 전에 만든 백업에 변형 표기가 있어도 되돌릴 수 있어야 한다 (복구 수단을 잃지 않게). 그런 값은 '사용 중' 검사가 이름으로 잡는다.
// 저장·승인 요청은 새 규칙을 그대로 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildBackup, restoreBackup } from '../server/services/backup.js';
import { createHash } from 'node:crypto';
import { getPublished, getDraft, saveDraft, requestApproval, approve, reject, cancelRequest, validateDoc } from '../server/services/cms.js';
import { mediaUsage, addMedia } from '../server/services/media.js';
import { seeded, FIXED_NOW } from './helpers.js';

const NAME = 'eeee5555eeee5555eeee5555eeee5555.png';
const dirs = () => ({ uploadsDir: mkdtempSync(join(tmpdir(), 'sb-up-')), backupsDir: mkdtempSync(join(tmpdir(), 'sb-bk-')) });
const OWNER = { id: 1 };
const PUBLISHER = { id: 2, role: 'publisher' };

function putLegacy(db, where) {
  const v = Number(db.prepare("select value from site_state where key='published_version'").get().value);
  const doc = JSON.parse(db.prepare('select doc from content_versions where version_no=?').get(v).doc);
  doc.sections.find((s) => s.type === 'hero').data.image = `/uploads/./media/${NAME}`;
  const text = JSON.stringify(doc);
  if (where.includes('published')) db.prepare('update content_versions set doc=? where version_no=?').run(text, v);
  if (where.includes('draft')) db.prepare('update content_draft set doc=? where id=1').run(text);
}

test('[8b-R2] a backup whose published and draft documents hold a variant image address is restored, and the image then counts as in use', async () => {
  const src = await seeded();
  addMedia(src, { filename: NAME, originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
  putLegacy(src, ['published', 'draft']);
  const { uploadsDir, backupsDir } = dirs();
  const backup = buildBackup(src, { uploadsDir }, FIXED_NOW);
  const target = await seeded();
  const r = restoreBackup(target, backup, { uploadsDir, backupsDir }, FIXED_NOW + 60_000);
  assert.ok(r, '되돌려졌어요');
  assert.equal(getPublished(target).doc.sections.find((s) => s.type === 'hero').data.image, `/uploads/./media/${NAME}`);
  const usage = mediaUsage(target, `/uploads/media/${NAME}`);
  assert.ok(usage.includes('게시된 홈페이지') && usage.includes('초안 홈페이지'), String(usage));
});

test('[8b-R2] after such a restore, saving the draft or asking for approval still gets the new rule: 400 naming the place', async () => {
  const src = await seeded();
  putLegacy(src, ['published', 'draft']);
  const { uploadsDir, backupsDir } = dirs();
  const backup = buildBackup(src, { uploadsDir }, FIXED_NOW);
  const target = await seeded();
  restoreBackup(target, backup, { uploadsDir, backupsDir }, FIXED_NOW + 60_000);
  const draft = JSON.parse(target.prepare('select doc from content_draft where id=1').get().doc);
  assert.throws(() => saveDraft(target, OWNER.id, draft, FIXED_NOW + 120_000), (e) => e.status === 400 && e.code === 'invalid_doc' && e.message.includes('image'));
  assert.throws(() => requestApproval(target, 1, '', FIXED_NOW + 120_000), (e) => e.status === 400 && e.code === 'invalid_doc');
});

test('[8b-R2] the other checks still refuse a restore: a broken colour in the published document is 400', async () => {
  const src = await seeded();
  const v = Number(src.prepare("select value from site_state where key='published_version'").get().value);
  const doc = JSON.parse(src.prepare('select doc from content_versions where version_no=?').get(v).doc);
  doc.settings.theme.accent = 'red';
  src.prepare('update content_versions set doc=? where version_no=?').run(JSON.stringify(doc), v);
  const { uploadsDir, backupsDir } = dirs();
  const backup = buildBackup(src, { uploadsDir }, FIXED_NOW);
  const target = await seeded();
  assert.throws(() => restoreBackup(target, backup, { uploadsDir, backupsDir }, FIXED_NOW + 60_000), (e) => e.status === 400);
});

// [8c-C1] 되돌린 백업에 든 승인 대기 요청은 변형 표기를 그대로 들고 있다. 승인은 보관 본문을 지금의 검사로 다시 보고, 걸리면 게시하지 않는다.
async function restoredPendingWithVariant() {
  const src = await seeded();
  putLegacy(src, ['published', 'draft']);
  const text = src.prepare('select doc from content_draft where id=1').get().doc;
  const snapshot = JSON.stringify(validateDoc(JSON.parse(text), { legacySrc: true }));
  src.prepare("update content_draft set doc=?, status='pending', requested_by=3, request_memo='이미지 변경', requested_at=?, request_snapshot=?, request_hash=?, updated_at=? where id=1")
    .run(snapshot, FIXED_NOW, snapshot, createHash('sha256').update(snapshot).digest('hex'), FIXED_NOW);
  const { uploadsDir, backupsDir } = dirs();
  const backup = buildBackup(src, { uploadsDir }, FIXED_NOW);
  const target = await seeded();
  restoreBackup(target, backup, { uploadsDir, backupsDir }, FIXED_NOW + 60_000);
  return target;
}
const versionCount = (db) => db.prepare('select count(*) c from content_versions').get().c;

test('[8c-C1] approving a restored pending request that holds a variant image address is 409 request_invalid, and nothing is published', async () => {
  const target = await restoredPendingWithVariant();
  assert.equal(getDraft(target).status, 'pending', '되돌린 뒤에도 대기가 유지돼요');
  const before = { versions: versionCount(target), published: getPublished(target).version, pendingRow: target.prepare('select * from content_draft where id=1').get() };
  assert.throws(() => approve(target, PUBLISHER, '', FIXED_NOW + 120_000, getDraft(target).requestHash), (e) => {
    return e.status === 409 && e.code === 'request_invalid' && e.message.includes('이 요청의 내용은 지금의 입력 규칙에 맞지 않아서 게시하지 않았어요 (') && e.message.includes('image') && e.message.includes('[반려]하거나 요청을 취소한 뒤 고쳐서 다시 요청해 주세요.');
  });
  assert.equal(versionCount(target), before.versions, '게시 버전이 늘지 않았어요');
  assert.equal(getPublished(target).version, before.published);
  assert.deepEqual(target.prepare('select * from content_draft where id=1').get(), before.pendingRow, '거절한 승인은 초안·요청을 건드리지 않아요');
});

test('[8c-C1] after that 409 the request is not a dead end: reject works, and so does cancelling the request', async () => {
  const a = await restoredPendingWithVariant();
  assert.throws(() => approve(a, PUBLISHER, '', FIXED_NOW + 120_000, getDraft(a).requestHash), (e) => e.code === 'request_invalid');
  reject(a, PUBLISHER, '주소를 고쳐 주세요', FIXED_NOW + 130_000, getDraft(a).requestHash);
  assert.equal(getDraft(a).status, 'rejected');

  const b = await restoredPendingWithVariant();
  assert.throws(() => approve(b, PUBLISHER, '', FIXED_NOW + 120_000, getDraft(b).requestHash), (e) => e.code === 'request_invalid');
  cancelRequest(b, PUBLISHER, getDraft(b).requestHash, FIXED_NOW + 130_000);
  assert.equal(getDraft(b).status, 'editing');
});

test('[8c-C1] a normal restored pending request (no variant address) is still approved', async () => {
  const src = await seeded();
  const doc = structuredClone(JSON.parse(src.prepare('select doc from content_draft where id=1').get().doc));
  doc.sections.find((s) => s.type === 'hero').data.title = '대기 제목';
  saveDraft(src, 3, doc, FIXED_NOW);
  requestApproval(src, 3, '제목', FIXED_NOW);
  const { uploadsDir, backupsDir } = dirs();
  const backup = buildBackup(src, { uploadsDir }, FIXED_NOW);
  const target = await seeded();
  restoreBackup(target, backup, { uploadsDir, backupsDir }, FIXED_NOW + 60_000);
  assert.ok(approve(target, PUBLISHER, '', FIXED_NOW + 120_000, getDraft(target).requestHash).version >= 2);
});

test('[8c-C1] [소스 확인] the approvals screen shows the 409 sentence (kept longer for request_invalid) and then re-reads', () => {
  const src = readFileSync(new URL('../public/assets/js/admin/pages/approvals.js', import.meta.url), 'utf8');
  assert.match(src, /toast\(err\.message, 'danger', \['request_invalid', 'post_invalid'\]\.includes\(err\.code\) \? 15000 : 5000\)/);
  assert.ok(src.indexOf("'post_invalid'") < src.indexOf('if (isStaleRefusal(err)) reload()'), 'toast first, then re-read');
  const shown = src.search(/reportError\(err\);\r?\n\s*\/\/ request_invalid/); // 줄 끝(LF·CRLF)과 들여쓰기는 가리지 않는다
  assert.ok(shown > 0 && shown < src.indexOf('if (isStaleRefusal(err)) reload()'), 'the catch shows the sentence before it re-reads');
});
