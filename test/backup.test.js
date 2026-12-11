import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildBackup, restoreBackup, autoBackup, dbSnapshotPath } from '../server/services/backup.js';
import { getDraft, getPublished, saveDraft, requestApproval, approve } from '../server/services/cms.js';
import { addMedia } from '../server/services/media.js';
import { DEFAULT_SITE_DOC } from '../server/seed/site-content.js';
import { seeded, makeUser, FIXED_NOW } from './helpers.js';

const heroOf = (doc) => doc.sections.find((s) => s.type === 'hero');
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'sumbada-bk-'));
  mkdirSync(join(d, 'uploads', 'media'), { recursive: true });
  mkdirSync(join(d, 'uploads', 'profile'), { recursive: true });
  mkdirSync(join(d, 'backups'), { recursive: true });
  return { uploadsDir: join(d, 'uploads'), backupsDir: join(d, 'backups') };
};

test('backup excludes admins and roundtrips content', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  writeFileSync(join(uploadsDir, 'media', 'm1.png'), 'PNGDATA');
  addMedia(db, { filename: 'm1.png', originalName: 'm1.png', mime: 'image/png', size: 7, alt: '', uploadedBy: 1 }, FIXED_NOW);
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  assert.equal(b.format, 'sumbada-backup');
  assert.equal(b.version, 1);
  assert.equal(b.tables.admins, undefined);
  assert.equal(b.tables.users, undefined);
  assert.equal(b.tables.admin_sessions, undefined);
  assert.ok(b.tables.content_versions.length >= 1);
  assert.ok(b.files['media/m1.png']);
  assert.doesNotMatch(JSON.stringify(b), /scrypt\$/);

  const doc = getDraft(db).doc;
  heroOf(doc).data.title = '백업 후 변경';
  saveDraft(db, 3, doc, FIXED_NOW);
  requestApproval(db, 3, '', FIXED_NOW);
  approve(db, { id: 2, role: 'publisher' }, '', FIXED_NOW);
  rmSync(join(uploadsDir, 'media', 'm1.png'));

  const r = restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 60_000);
  assert.ok(r.restoredTables.includes('content_versions'));
  assert.equal(heroOf(getPublished(db).doc).data.title, heroOf(DEFAULT_SITE_DOC).data.title);
  assert.equal(readFileSync(join(uploadsDir, 'media', 'm1.png'), 'utf8'), 'PNGDATA');
  assert.equal(readdirSync(backupsDir).filter((f) => f.startsWith('pre-restore-')).length, 1);
  assert.equal(db.prepare('select count(*) c from admins').get().c, 4); // 관리자 계정은 그대로
});

test('member backup includes users without sessions or verifications', async () => {
  const db = await seeded();
  makeUser(db);
  const { uploadsDir } = tmp();
  const b = buildBackup(db, { includeMembers: true, uploadsDir }, FIXED_NOW);
  assert.equal(b.includesMembers, true);
  assert.equal(b.tables.users.length, 41);
  assert.equal(b.tables.user_sessions, undefined);
  assert.equal(b.tables.verifications, undefined);
});

test('restore rejects foreign files', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  assert.throws(() => restoreBackup(db, { format: 'other' }, { uploadsDir, backupsDir }, FIXED_NOW), (e) => e.status === 400 && e.code === 'invalid_backup');
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { '../evil.txt': Buffer.from('x').toString('base64') };
  restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW);
  assert.equal(existsSync(join(uploadsDir, '..', 'evil.txt')), false);
});

test('autoBackup keeps 14 newest', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  for (let i = 0; i < 16; i++) autoBackup(db, backupsDir, FIXED_NOW + i * 3600_000, 14, uploadsDir);
  const files = readdirSync(backupsDir).filter((f) => f.startsWith('auto-'));
  assert.equal(files.length, 14);
  assert.ok(!files.includes('auto-20261120-120000.json'));
  const one = JSON.parse(readFileSync(join(backupsDir, files.at(-1)), 'utf8'));
  assert.equal(one.includesMembers, true);
});

test('dbSnapshotPath writes a sqlite file', async () => {
  const db = await seeded();
  const { backupsDir } = tmp();
  const p = dbSnapshotPath(db, backupsDir);
  assert.ok(existsSync(p));
  assert.equal(readFileSync(p).subarray(0, 15).toString(), 'SQLite format 3');
});

test('restore refuses a backup that would leave no published homepage', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.tables.content_versions = [];
  b.tables.site_state = [];
  assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW), (e) => e.status === 400 && e.code === 'invalid_backup');
  assert.equal(getPublished(db).version, 1); // 그대로 남아 있음
  const bad = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  bad.tables.content_draft[0].doc = '{"settings":{}}';
  assert.throws(() => restoreBackup(db, bad, { uploadsDir, backupsDir }, FIXED_NOW), (e) => e.status === 400);
  assert.ok(getDraft(db).doc.sections.length > 0);
});

test('restoring members clears user sessions and pending verifications', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const b = buildBackup(db, { includeMembers: true, uploadsDir }, FIXED_NOW);
  const u = makeUser(db);
  db.prepare("insert into user_sessions(token_hash, user_id, expires_at, created_at) values ('h', ?, ?, 0)").run(u, FIXED_NOW + 864e5);
  db.prepare("insert into verifications(target, purpose, code_hash, expires_at, created_at) values ('01000000000','phone','x',?,0)").run(FIXED_NOW + 3e5);
  restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW);
  assert.equal(db.prepare('select count(*) c from user_sessions').get().c, 0);
  assert.equal(db.prepare('select count(*) c from verifications').get().c, 0);
});

test('restore writes only image files', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { 'media/x.html': Buffer.from('<script>1</script>').toString('base64'), 'media/ok.png': Buffer.from('PNG').toString('base64') };
  restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW);
  assert.equal(existsSync(join(uploadsDir, 'media', 'x.html')), false);
  assert.equal(existsSync(join(uploadsDir, 'media', 'ok.png')), true);
});

test('restoring a member backup right away purges done inquiries older than a year, and logs it', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const DAY = 24 * 3600 * 1000;
  const row = (id, status, updatedAt) => ({ id, name: 'n', contact: 'c', message: 'm', status, created_at: updatedAt, updated_at: updatedAt });
  const b = buildBackup(db, { includeMembers: true, uploadsDir }, FIXED_NOW);
  b.tables.inquiries = [row(901, 'done', FIXED_NOW - 400 * DAY), row(902, 'done', FIXED_NOW - 10 * DAY), row(903, 'new', FIXED_NOW - 400 * DAY)];
  restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW);
  assert.deepEqual(db.prepare('select id from inquiries order by id').all().map((r) => Number(r.id)), [902, 903]);
  const log = db.prepare("select actor_type, detail from audit_log where action='inquiry.purge'").get();
  assert.equal(log.actor_type, 'system');
  assert.deepEqual(JSON.parse(log.detail), { count: 1 });
});
