// 승인 대기 상태로 되돌려진 초안: 보관한 요청 본문(request_snapshot)이 초안을 정리한 것과 같고 해시가 맞을 때만 대기가 유지된다.
// 어긋났으면 거절하지 않고 그 요청을 비우고 편집 상태로 돌린다 (승인할 수 없는 대기가 남지 않게).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { getDraft, saveDraft, requestApproval, approve } from '../server/services/cms.js';
import { buildBackup, restoreBackup } from '../server/services/backup.js';
import { DEFAULT_SITE_DOC } from '../server/seed/site-content.js';
import { seeded, FIXED_NOW } from './helpers.js';

const EDITOR = { id: 3, role: 'editor' };
const PUBLISHER = { id: 2, role: 'publisher' };

async function pendingBackup() {
  const db = await seeded();
  const doc = structuredClone(DEFAULT_SITE_DOC);
  doc.sections.find((s) => s.type === 'hero').data.title = '대기 중인 제목';
  saveDraft(db, EDITOR.id, doc, FIXED_NOW);
  requestApproval(db, EDITOR.id, '제목 변경', FIXED_NOW);
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-rp-'));
  mkdirSync(join(dir, 'uploads', 'media'), { recursive: true });
  mkdirSync(join(dir, 'uploads', 'profile'), { recursive: true });
  const dirs = { uploadsDir: join(dir, 'uploads'), backupsDir: join(dir, 'backups') };
  const backup = JSON.parse(JSON.stringify(buildBackup(db, { includeMembers: false, uploadsDir: dirs.uploadsDir }, FIXED_NOW)));
  return { db, backup, dirs };
}
const draftRow = (db) => db.prepare('select * from content_draft where id=1').get();
const cleared = (row) => row.status === 'editing' && row.requested_by === null && row.request_memo === null && row.requested_at === null && row.request_snapshot === null && row.request_hash === null;

test('[14] a normal backup that was pending is restored still pending, with the same request, and can be approved', async () => {
  const { db, backup, dirs } = await pendingBackup();
  const before = draftRow(db);
  restoreBackup(db, backup, dirs, FIXED_NOW + 1000);
  const after = draftRow(db);
  assert.equal(after.status, 'pending');
  assert.equal(after.request_snapshot, before.request_snapshot);
  assert.equal(after.request_hash, before.request_hash);
  assert.equal(approve(db, PUBLISHER, '', FIXED_NOW + 2000, getDraft(db).requestHash).version, 2);
});

test('[14] a pending draft whose stored request body differs from the draft is restored as editing with the request cleared (not refused)', async () => {
  const { db, backup, dirs } = await pendingBackup();
  const row = backup.tables.content_draft[0];
  const other = JSON.parse(row.request_snapshot);
  other.settings.siteName = '다른 이름';
  row.request_snapshot = JSON.stringify(other);
  row.request_hash = createHash('sha256').update(row.request_snapshot).digest('hex'); // 해시는 본문과 맞지만 초안과는 다르다
  restoreBackup(db, backup, dirs, FIXED_NOW + 1000);
  const after = draftRow(db);
  assert.ok(cleared(after), JSON.stringify(after));
  assert.equal(getDraft(db).requestHash, null);
  assert.equal(JSON.parse(after.doc).sections.find((s) => s.type === 'hero').data.title, '대기 중인 제목', 'the draft content itself must be kept');
});

test('[14] a pending draft whose hash does not match the stored request body is restored as editing with the request cleared', async () => {
  const { db, backup, dirs } = await pendingBackup();
  backup.tables.content_draft[0].request_hash = 'f'.repeat(64);
  restoreBackup(db, backup, dirs, FIXED_NOW + 1000);
  assert.ok(cleared(draftRow(db)), JSON.stringify(draftRow(db)));
});

test('[14] a pending draft with no stored request body is restored as editing with the request cleared', async () => {
  const { db, backup, dirs } = await pendingBackup();
  backup.tables.content_draft[0].request_snapshot = null;
  restoreBackup(db, backup, dirs, FIXED_NOW + 1000);
  assert.ok(cleared(draftRow(db)), JSON.stringify(draftRow(db)));
});

test('[14] a draft that was not pending is left exactly as it was', async () => {
  const { db, backup, dirs } = await pendingBackup();
  const row = backup.tables.content_draft[0];
  row.status = 'rejected';
  row.review_comment = '사유';
  row.request_snapshot = null;
  row.request_hash = null;
  restoreBackup(db, backup, dirs, FIXED_NOW + 1000);
  const after = draftRow(db);
  assert.equal(after.status, 'rejected');
  assert.equal(after.review_comment, '사유');
});
