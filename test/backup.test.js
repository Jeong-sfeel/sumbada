import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, rmSync, existsSync, renameSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { buildBackup, restoreBackup, autoBackup, dbSnapshotPath, backupFileKind, CONTENT_TABLES, MEMBER_TABLES, OPTIONAL_MEMBER_TABLES } from '../server/services/backup.js';
import { getDraft, getPublished, saveDraft, requestApproval, approve } from '../server/services/cms.js';
import { addMedia } from '../server/services/media.js';
import { DEFAULT_SITE_DOC } from '../server/seed/site-content.js';
import { requestCode, checkCode, effectiveVerifyMode } from '../server/services/verification.js';
import { openDb } from '../server/db.js';
import { seedIfEmpty } from '../server/seed/index.js';
import { seeded, makeUser, FIXED_NOW, failOnceOnQuery, SEED_ENV } from './helpers.js';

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

const contentState = (db, uploadsDir) => JSON.stringify(buildBackup(db, { includeMembers: false, uploadsDir: join(uploadsDir, '__none__') }, FIXED_NOW).tables);

test('restoring a content-only backup is refused when a current appointment would lose its venue', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW); // 장소 24곳, 회원 없음
  const v = db.prepare('select * from venues limit 1').get();
  const venueId = Number(db.prepare('insert into venues(name, district, kind, lat, lng, description, is_public, visible, created_at, updated_at) values (?,?,?,?,?,?,1,1,?,?)')
    .run('새 장소', v.district, v.kind, v.lat, v.lng, '', FIXED_NOW, FIXED_NOW).lastInsertRowid);
  const a = makeUser(db);
  const c = makeUser(db, { gender: 'F', seeking: 'M' });
  const matchId = Number(db.prepare('insert into matches(user_a, user_b, created_at) values (?,?,?)').run(Math.min(a, c), Math.max(a, c), FIXED_NOW).lastInsertRowid);
  db.prepare("insert into appointments(match_id, slot_key, starts_at, venue_id, status, proposed_by, created_at, updated_at) values (?,?,?,?,'proposed',?,?,?)")
    .run(matchId, '2026-11-21|evening', FIXED_NOW + 864e5, venueId, a, FIXED_NOW, FIXED_NOW);
  const venuesBefore = db.prepare('select count(*) c from venues').get().c;
  const stateBefore = contentState(db, uploadsDir);

  assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000),
    (e) => e.status === 400 && e.code === 'invalid_backup' && /약속/.test(e.message) && /장소/.test(e.message));
  assert.equal(db.prepare('select count(*) c from venues').get().c, venuesBefore);
  assert.equal(db.prepare('select count(*) c from appointments').get().c, 1);
  assert.equal(db.prepare('select venue_id from appointments').get().venue_id, venueId);
  assert.equal(contentState(db, uploadsDir), stateBefore);
  assert.equal(db.prepare('pragma foreign_keys').get().foreign_keys, 1); // 검사를 다시 켠다
});

test('image write failure during restore leaves the database untouched (media path is a file)', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { 'media/ok.png': Buffer.from('PNG').toString('base64') };
  const doc = getDraft(db).doc;
  heroOf(doc).data.title = '되돌리기 전 제목';
  saveDraft(db, 3, doc, FIXED_NOW);
  rmSync(join(uploadsDir, 'media'), { recursive: true });
  writeFileSync(join(uploadsDir, 'media'), 'not a folder');
  const before = contentState(db, uploadsDir);
  assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000));
  assert.equal(contentState(db, uploadsDir), before);
});

test('image write failure after the pre-restore backup still leaves the database untouched', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  // 이름 검사는 통과하지만 파일 이름이 너무 길어 쓰기는 실패한다
  b.files = { 'media/ok.png': Buffer.from('PNG').toString('base64'), [`media/${'a'.repeat(300)}.png`]: Buffer.from('PNG').toString('base64') };
  const doc = getDraft(db).doc;
  heroOf(doc).data.title = '되돌리기 전 제목';
  saveDraft(db, 3, doc, FIXED_NOW);
  const before = contentState(db, uploadsDir);
  writeFileSync(join(uploadsDir, 'media', 'keep.png'), 'KEEP'); // 이미 있던 파일은 건드리지 않는다
  // keep(이미 있음 → 건너뜀) → ok(새로 씀) → 300자 이름(실패) 순서가 되게 다시 만든다. 실패하는 항목보다 앞에 있어야 건너뛴 파일이 정리 목록에 들어가지 않는지 확인된다.
  b.files = { 'media/keep.png': Buffer.from('OTHER').toString('base64'), ...b.files };
  assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000));
  assert.equal(contentState(db, uploadsDir), before);
  assert.equal(heroOf(getDraft(db).doc).data.title, '되돌리기 전 제목');
  // 쓰기가 중간에 실패하면 이번 호출이 새로 만든 파일은 남기지 않고, 이미 있던 파일은 그대로 둔다
  assert.equal(existsSync(join(uploadsDir, 'media', 'ok.png')), false, 'a file written before the failure was left behind');
  assert.equal(readFileSync(join(uploadsDir, 'media', 'keep.png'), 'utf8'), 'KEEP');
});

// ----- 관문 ① 2차: 이미지 덮어쓰기 금지, 연결 검사, 이름 겹침 -----
const b64 = (s) => Buffer.from(s).toString('base64');

test('restore never overwrites an image file that already exists (same name = same file) but still writes new ones', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  writeFileSync(join(uploadsDir, 'media', 'x.png'), 'AAAA');
  writeFileSync(join(uploadsDir, 'profile', 'p.png'), 'PPPP');
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { 'media/x.png': b64('BBBB'), 'profile/p.png': b64('QQQQ'), 'media/new.png': b64('CCCC') };
  restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000);
  assert.equal(readFileSync(join(uploadsDir, 'media', 'x.png'), 'utf8'), 'AAAA');
  assert.equal(readFileSync(join(uploadsDir, 'profile', 'p.png'), 'utf8'), 'PPPP');
  assert.equal(readFileSync(join(uploadsDir, 'media', 'new.png'), 'utf8'), 'CCCC');
  assert.deepEqual([...readdirSync(join(uploadsDir, 'media')), ...readdirSync(join(uploadsDir, 'profile'))].filter((f) => f.startsWith('.restore-')), [], 'a skipped file left its temp file');
});

test('restore refuses a backup that holds only some of the member tables, and leaves the database and the backups folder alone', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const full = buildBackup(db, { includeMembers: true, uploadsDir }, FIXED_NOW);
  for (const missing of MEMBER_TABLES) {
    const b = { ...full, tables: { ...full.tables } };
    delete b.tables[missing];
    const usersBefore = db.prepare('select count(*) c from users').get().c;
    assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000),
      (e) => e.status === 400 && e.code === 'invalid_backup' && /회원 정보가 일부만 든 백업/.test(e.message), `missing ${missing}`);
    assert.equal(db.prepare('select count(*) c from users').get().c, usersBefore, missing);
  }
  assert.equal(readdirSync(backupsDir).length, 0); // 검사에서 걸리면 되돌리기 직전 백업도 만들지 않는다
});

test('restore refuses a backup with a content table missing, but a whole content-only or whole member backup is fine', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const content = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  for (const missing of CONTENT_TABLES) {
    const b = { ...content, tables: { ...content.tables } };
    delete b.tables[missing];
    assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000), (e) => e.status === 400 && e.code === 'invalid_backup', `missing ${missing}`);
  }
  assert.ok(restoreBackup(db, content, { uploadsDir, backupsDir }, FIXED_NOW + 2000).restoredTables.length === CONTENT_TABLES.length);
  const full = buildBackup(db, { includeMembers: true, uploadsDir }, FIXED_NOW);
  assert.equal(restoreBackup(db, full, { uploadsDir, backupsDir }, FIXED_NOW + 3000).restoredTables.length, CONTENT_TABLES.length + MEMBER_TABLES.length + OPTIONAL_MEMBER_TABLES.length);
});

function appointmentAt(db, venueId) {
  const a = makeUser(db);
  const c = makeUser(db, { gender: 'F', seeking: 'M' });
  const matchId = Number(db.prepare('insert into matches(user_a, user_b, created_at) values (?,?,?)').run(Math.min(a, c), Math.max(a, c), FIXED_NOW).lastInsertRowid);
  db.prepare("insert into appointments(match_id, slot_key, starts_at, venue_id, status, proposed_by, created_at, updated_at) values (?,?,?,?,'proposed',?,?,?)")
    .run(matchId, '2026-11-21|evening', FIXED_NOW + 864e5, venueId, a, FIXED_NOW, FIXED_NOW);
}

test('a member-less backup whose venue row under the same number is a different place is refused; the same place is fine', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const original = db.prepare('select * from venues order by id limit 1').get();
  appointmentAt(db, original.id);
  const changes = { name: '다른 이름', district: original.district === '수영구' ? '해운대구' : '수영구', kind: original.kind === '카페' ? '식당' : '카페', lat: original.lat + 0.01, lng: original.lng + 0.01 };
  for (const [field, value] of Object.entries(changes)) {
    const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
    b.tables.venues.find((v) => v.id === original.id)[field] = value;
    const before = contentState(db, uploadsDir);
    assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000),
      (e) => e.status === 400 && e.code === 'invalid_backup' && /지금 약속의 장소가 다른 곳으로 바뀌어요/.test(e.message), field);
    assert.equal(contentState(db, uploadsDir), before, field);
    assert.equal(db.prepare('select name from venues where id=?').get(original.id).name, original.name, field);
    assert.equal(db.prepare('pragma foreign_keys').get().foreign_keys, 1);
  }
  // 같은 장소(이름·구·종류·좌표가 같음)면 설명 같은 다른 칸이 달라도 되돌려진다
  const same = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  same.tables.venues.find((v) => v.id === original.id).description = '설명만 다름';
  restoreBackup(db, same, { uploadsDir, backupsDir }, FIXED_NOW + 2000);
  assert.equal(db.prepare('select description from venues where id=?').get(original.id).description, '설명만 다름');
  assert.equal(db.prepare('select count(*) c from appointments').get().c, 1);
});

test('a backup name collision never overwrites: -2, -3 ... are appended and the first file stays as it was', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const f1 = autoBackup(db, backupsDir, FIXED_NOW, Infinity, uploadsDir, 'pre-restore');
  const first = readFileSync(f1, 'utf8');
  makeUser(db); // 두 번째 백업은 내용이 달라진다
  const f2 = autoBackup(db, backupsDir, FIXED_NOW, Infinity, uploadsDir, 'pre-restore');
  const f3 = autoBackup(db, backupsDir, FIXED_NOW, Infinity, uploadsDir, 'pre-restore');
  assert.deepEqual([f1, f2, f3].map((f) => basename(f)), ['pre-restore-20261120-120000.json', 'pre-restore-20261120-120000-2.json', 'pre-restore-20261120-120000-3.json']);
  assert.equal(readFileSync(f1, 'utf8'), first);
  assert.notEqual(readFileSync(f2, 'utf8'), first);
  assert.equal(readdirSync(backupsDir).length, 3);
  // restoreBackup 이 같은 시각에 두 번 되돌려도 직전 백업 둘이 모두 남는다
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  const r1 = restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW);
  const r2 = restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW);
  assert.notEqual(r1.preRestoreFile, r2.preRestoreFile);
  assert.ok(existsSync(r1.preRestoreFile) && existsSync(r2.preRestoreFile));
});

test('backupFileKind accepts the numbered names and nothing looser', () => {
  assert.equal(backupFileKind('pre-restore-20261120-120000-2.json'), '복원 직전');
  assert.equal(backupFileKind('auto-20261120-120000-999.json'), '자동');
  assert.equal(backupFileKind('pre-reset-20261120-120000-14.json'), '초기화 직전');
  for (const bad of ['auto-20261120-120000-1000.json', 'auto-20261120-120000-.json', 'auto-20261120-120000--2.json', 'auto-20261120-120000-2.json.bak', 'auto-20261120-1200-2.json']) assert.equal(backupFileKind(bad), null, bad);
});

test('retention counts and orders numbered names correctly (newest kept, -10 after -9, a later second beats an earlier -N)', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  for (let i = 0; i < 16; i++) autoBackup(db, backupsDir, FIXED_NOW, 14, uploadsDir); // 같은 초에 16개
  let files = readdirSync(backupsDir).filter((f) => f.startsWith('auto-')).sort();
  assert.equal(files.length, 14);
  assert.ok(!files.includes('auto-20261120-120000.json') && !files.includes('auto-20261120-120000-2.json'), files.join());
  for (const n of [3, 9, 10, 16]) assert.ok(files.includes(`auto-20261120-120000-${n}.json`), `-${n}`);
  // 1초 뒤 새 이름이 생기면 이전 초의 번호 붙은 파일이 먼저 지워진다
  for (let i = 0; i < 3; i++) autoBackup(db, backupsDir, FIXED_NOW + 1000, 14, uploadsDir);
  files = readdirSync(backupsDir).filter((f) => f.startsWith('auto-')).sort();
  assert.equal(files.length, 14);
  assert.deepEqual(files.filter((f) => f.includes('120001')), ['auto-20261120-120001-2.json', 'auto-20261120-120001-3.json', 'auto-20261120-120001.json']);
  assert.ok(!files.includes('auto-20261120-120000-3.json') && !files.includes('auto-20261120-120000-5.json'), files.join());
  assert.ok(files.includes('auto-20261120-120000-16.json') && files.includes('auto-20261120-120000-6.json'));
  // 다른 종류 파일은 세지 않는다
  autoBackup(db, backupsDir, FIXED_NOW + 2000, Infinity, uploadsDir, 'pre-restore');
  assert.equal(readdirSync(backupsDir).filter((f) => f.startsWith('auto-')).length, 14);
});

// 자동 백업은 백업 이름이 아닌 임시 이름으로 다 쓴 뒤에 이름을 붙인다 (쓰다 만 파일이 백업으로 보이거나 순환에 세어지지 않게)
const SEED_NAMES = Array.from({ length: 14 }, (_, i) => `auto-20261119-1200${String(10 + i)}.json`);
function seedOldBackups(backupsDir) {
  for (const n of SEED_NAMES) writeFileSync(join(backupsDir, n), `{"old":"${n}"}`);
}
const realIo = () => import('node:fs').then((fs) => ({ openSync: fs.openSync, writeFileSync: fs.writeFileSync, fsyncSync: fs.fsyncSync, closeSync: fs.closeSync, linkSync: fs.linkSync, unlinkSync: fs.unlinkSync }));

for (const [label, patch, code] of [
  ['writing stops halfway (disk full)', (io) => ({ writeFileSync: (fd, text) => { io.writeFileSync(fd, text.slice(0, 10)); throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); } }), 'ENOSPC'],
  ['fsync fails', () => ({ fsyncSync: () => { throw Object.assign(new Error('io error'), { code: 'EIO' }); } }), 'EIO'],
  ['link fails with something other than EEXIST', () => ({ linkSync: () => { throw Object.assign(new Error('denied'), { code: 'EPERM' }); } }), 'EPERM'],
]) {
  test(`autoBackup: when ${label}, it throws, leaves no half-written file, and keeps every old backup`, async () => {
    const db = await seeded();
    const { uploadsDir, backupsDir } = tmp();
    seedOldBackups(backupsDir);
    const before = readdirSync(backupsDir).sort();
    const io = await realIo();
    assert.throws(() => autoBackup(db, backupsDir, FIXED_NOW, 14, uploadsDir, 'auto', null, { ...io, ...patch(io) }), (e) => e.code === code);
    assert.deepEqual(readdirSync(backupsDir).sort(), before, '새 .json 도 .part 도 남지 않고 옛 백업 14개가 그대로예요');
  });
}

test('autoBackup: the temp file is created owner-only (0o600), so the backup name (a hard link to it) is not readable by other accounts', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const io = await realIo();
  const opens = [];
  const file = autoBackup(db, backupsDir, FIXED_NOW, 14, uploadsDir, 'auto', null, { ...io, openSync: (...args) => { opens.push(args.slice(1)); return io.openSync(...args); } });
  assert.deepEqual(opens, [['wx', 0o600]], 'openSync 는 한 번, 두 번째 인자 wx, 세 번째 인자 0o600');
  if (process.platform !== 'win32') {
    assert.equal(statSync(file).mode & 0o777, 0o600, '백업 파일은 소유자만 읽고 쓸 수 있어요');
  }
});

test('autoBackup: a .part file left by a dead process is not listed as a backup and does not count toward the 14; only the oldest real backup is removed', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  seedOldBackups(backupsDir);
  const leftover = '.writing-auto-20261119-120000-4242-0a1b2c3d.part';
  writeFileSync(join(backupsDir, leftover), '{"half":');
  assert.equal(backupFileKind(leftover), null);
  autoBackup(db, backupsDir, FIXED_NOW, 14, uploadsDir);
  const left = readdirSync(backupsDir);
  assert.ok(left.includes(leftover), '남의 임시 파일은 건드리지 않아요');
  const jsons = left.filter((f) => backupFileKind(f));
  assert.equal(jsons.length, 14);
  assert.ok(!jsons.includes(SEED_NAMES[0]), '가장 오래된 하나만 지워져요');
  for (const n of SEED_NAMES.slice(1)) assert.ok(jsons.includes(n), n);
  assert.ok(jsons.includes('auto-20261120-120000.json'));
  assert.equal(left.filter((f) => f.endsWith('.part')).length, 1, '이번 실행의 임시 파일은 남지 않아요');
});

test('restoring settings that change the effective verify mode drops old codes and signup tokens; an unchanged mode keeps them', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const phoneCode = requestCode(db, { target: '01061614444', purpose: 'phone' }, FIXED_NOW).demoCode;
  const other = requestCode(db, { target: '01062624444', purpose: 'phone' }, FIXED_NOW).demoCode;
  const token = checkCode(db, { target: '01062624444', purpose: 'phone', code: other }, FIXED_NOW).token;
  assert.equal(effectiveVerifyMode(db), 'demo');

  // 방식이 그대로인 백업은 코드를 건드리지 않는다
  restoreBackup(db, buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW), { uploadsDir, backupsDir }, FIXED_NOW + 1000);
  assert.equal(db.prepare('select count(*) c from verifications').get().c, 2);

  // demo_mode 가 꺼진 설정을 되돌리면 '데모'가 '관리자 확인'으로 바뀐다 (설정 저장 API 를 거치지 않는 경로)
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.tables.app_settings = [...b.tables.app_settings.filter((r) => r.key !== 'demo_mode'), { key: 'demo_mode', value: 'false' }];
  restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 2000);
  assert.equal(effectiveVerifyMode(db), 'admin');
  assert.throws(() => checkCode(db, { target: '01061614444', purpose: 'phone', code: phoneCode }, FIXED_NOW + 3000), (e) => e.code === 'code_not_requested');
  assert.equal(db.prepare('select count(*) c from verifications where token=?').get(token).c, 0);
});

// ----- 관문 ① 3차: 되돌리기는 확정 직전에만 이미지를 쓰고, 설정 값이 깨진 백업은 거절한다 -----
const filesIn = (uploadsDir, kind) => (existsSync(join(uploadsDir, kind)) ? readdirSync(join(uploadsDir, kind)) : []);
const withSettings = (b, rows) => { b.tables.app_settings = rows; return b; };

test('a refused restore leaves no new file in uploads/ (venue mismatch, broken settings, no published homepage); an accepted one writes them', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const original = db.prepare('select * from venues order by id limit 1').get();
  appointmentAt(db, original.id);
  const files = () => ({ 'profile/p-new.png': b64('PPPP'), 'media/m-new.png': b64('MMMM') });

  // (가) 회원 없는 백업인데 지금 약속의 장소가 다른 곳으로 바뀜
  const venue = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  venue.tables.venues.find((v) => v.id === original.id).name = '다른 이름';
  venue.files = files();
  assert.throws(() => restoreBackup(db, venue, { uploadsDir, backupsDir }, FIXED_NOW + 1000), (e) => e.status === 400 && /장소/.test(e.message));
  assert.deepEqual([...filesIn(uploadsDir, 'profile'), ...filesIn(uploadsDir, 'media')], [], 'venue mismatch left files behind');
  // (나) 설정 값이 깨짐
  const broken = withSettings(buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW), [{ key: 'verify_mode', value: '"nope"' }]);
  broken.files = files();
  assert.throws(() => restoreBackup(db, broken, { uploadsDir, backupsDir }, FIXED_NOW + 2000), (e) => e.status === 400 && e.code === 'invalid_backup');
  assert.deepEqual([...filesIn(uploadsDir, 'profile'), ...filesIn(uploadsDir, 'media')], [], 'broken settings left files behind');
  // (다) 게시된 홈페이지가 없음
  const nohome = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  nohome.tables.content_versions = [];
  nohome.tables.site_state = [];
  nohome.files = files();
  assert.throws(() => restoreBackup(db, nohome, { uploadsDir, backupsDir }, FIXED_NOW + 3000), (e) => e.status === 400);
  assert.deepEqual([...filesIn(uploadsDir, 'profile'), ...filesIn(uploadsDir, 'media')], [], 'a missing homepage left files behind');

  // 통과하는 백업은 확정되면서 파일이 써진다
  const good = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  good.files = files();
  restoreBackup(db, good, { uploadsDir, backupsDir }, FIXED_NOW + 4000);
  assert.equal(readFileSync(join(uploadsDir, 'profile', 'p-new.png'), 'utf8'), 'PPPP');
  assert.equal(readFileSync(join(uploadsDir, 'media', 'm-new.png'), 'utf8'), 'MMMM');
});

for (const [name, rows] of [
  ['an unreadable value (not JSON)', [{ key: 'demo_mode', value: '{' }]],
  ['a value that fails its check', [{ key: 'verify_mode', value: '"nope"' }]],
  ['a number out of range', [{ key: 'interest_daily_limit', value: '999' }]],
  ['a reversed birth year range', [{ key: 'birth_year_min', value: '2008' }, { key: 'birth_year_max', value: '2000' }]],
  ['a minimum birth year above the default maximum (the other key is missing)', [{ key: 'birth_year_min', value: '2009' }]],
]) {
  test(`restore refuses a backup with broken settings (${name}) and changes nothing`, async () => {
    const db = await seeded();
    const { uploadsDir, backupsDir } = tmp();
    const before = contentState(db, uploadsDir);
    const b = withSettings(buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW), rows);
    assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000),
      (e) => e.status === 400 && e.code === 'invalid_backup' && e.message === '설정 값이 깨진 백업이라 되돌리지 않았어요.');
    assert.equal(contentState(db, uploadsDir), before);
    assert.equal(db.prepare('pragma foreign_keys').get().foreign_keys, 1);
  });
}

test('settings the app does not know are not checked, so a backup from another version with an extra key still restores', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const b = withSettings(buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW), [{ key: 'future_setting', value: '{' }]);
  restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000);
  assert.equal(db.prepare("select value from app_settings where key='future_setting'").get().value, '{');
});

test('a database whose current settings are broken can still be restored from a good backup, and the old codes are dropped', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const good = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  requestCode(db, { target: '01063634444', purpose: 'phone' }, FIXED_NOW);
  db.prepare("insert into app_settings(key, value) values ('verify_mode', '{')").run(); // 지금 DB 의 설정이 읽히지 않는다
  assert.throws(() => effectiveVerifyMode(db));
  restoreBackup(db, good, { uploadsDir, backupsDir }, FIXED_NOW + 1000);
  assert.equal(effectiveVerifyMode(db), 'demo');
  assert.equal(db.prepare('select count(*) c from verifications').get().c, 0, 'codes from before the broken settings must not survive');
});

test('the old-code cleanup of a restore is part of the same transaction: if it fails, the restore is undone', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  requestCode(db, { target: '01064644444', purpose: 'phone' }, FIXED_NOW);
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.tables.app_settings = [{ key: 'demo_mode', value: 'false' }]; // 되돌리면 실제 인증 방식이 demo -> admin 으로 바뀐다
  const before = contentState(db, uploadsDir);
  failOnceOnQuery(db, /delete from verifications where used_at is null/);
  assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000));
  assert.equal(contentState(db, uploadsDir), before, 'the settings were restored although the cleanup failed');
  assert.equal(effectiveVerifyMode(db), 'demo');
  assert.equal(db.prepare('select count(*) c from verifications').get().c, 1);
  // 다시 하면 둘 다 일어난다
  restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 2000);
  assert.equal(effectiveVerifyMode(db), 'admin');
  assert.equal(db.prepare('select count(*) c from verifications').get().c, 0);
});

// ----- 관문 ① 4차 -----
const leftovers = (uploadsDir) => [...filesIn(uploadsDir, 'media'), ...filesIn(uploadsDir, 'profile')];

test('A1: an image write that fails halfway leaves no public file and no temp file; a later good restore writes the backup content', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { 'media/a.png': b64('AAAA'), 'media/b.png': b64('BBBBBBBB') };
  const before = contentState(db, uploadsDir);
  let calls = 0;
  const seen = [];
  const io = {
    writeFileSync(path, data, opts) {
      calls += 1;
      seen.push(path);
      if (calls < 2) return writeFileSync(path, data, opts);
      writeFileSync(path, data.subarray(0, 2), opts); // 둘째 파일은 만든 뒤 일부만 쓰다가 실패한다
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    },
  };
  assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir, io }, FIXED_NOW + 1000), (e) => e.status === 500 && e.code === 'restore_files_failed');
  assert.equal(calls, 2, 'the writer was not used (the image must be written through the injected writer)');
  for (const p of seen) {
    assert.match(basename(p), /^\.restore-.+\.tmp$/, 'images must be written to a hidden temp name first');
    assert.equal(join(p, '..'), join(uploadsDir, 'media'), 'the temp file must be in the same folder');
  }
  assert.deepEqual(leftovers(uploadsDir), [], 'a public file or a temp file was left behind');
  assert.deepEqual(readdirSync(join(uploadsDir, 'media')), [], 'hidden temp files were left behind');
  assert.equal(contentState(db, uploadsDir), before);
  // 정상 백업으로 다시 되돌리면 백업과 같은 내용이 된다
  restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 2000);
  assert.equal(readFileSync(join(uploadsDir, 'media', 'a.png'), 'utf8'), 'AAAA');
  assert.equal(readFileSync(join(uploadsDir, 'media', 'b.png'), 'utf8'), 'BBBBBBBB');
  assert.deepEqual(readdirSync(join(uploadsDir, 'media')).sort(), ['a.png', 'b.png']);
});

test('A1: a failure while moving a finished temp file to its public name also cleans up everything this call made', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { 'media/a.png': b64('AAAA'), 'profile/p.png': b64('PPPP') };
  let renames = 0;
  const io = { renameSync(from, to) { renames += 1; if (renames === 2) throw Object.assign(new Error('nope'), { code: 'EIO' }); return renameSync(from, to); } };
  assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir, io }, FIXED_NOW + 1000), (e) => e.status === 500 && e.code === 'restore_files_failed');
  assert.equal(renames, 2, 'the rename step was not used');
  assert.deepEqual(readdirSync(join(uploadsDir, 'media')), []);
  assert.deepEqual(readdirSync(join(uploadsDir, 'profile')), []);
});

test('A1: old temp files from a forced shutdown are removed at the start of a restore; real files and .gitkeep stay', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  writeFileSync(join(uploadsDir, 'media', '.restore-deadbeef.tmp'), 'half');
  writeFileSync(join(uploadsDir, 'profile', '.restore-cafe.tmp'), 'half');
  writeFileSync(join(uploadsDir, 'media', '.gitkeep'), '');
  writeFileSync(join(uploadsDir, 'media', 'keep.png'), 'KEEP');
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { 'media/new.png': b64('NEW1') };
  restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000);
  assert.deepEqual(readdirSync(join(uploadsDir, 'media')).sort(), ['.gitkeep', 'keep.png', 'new.png']);
  assert.deepEqual(readdirSync(join(uploadsDir, 'profile')), []);
});

test('A1: a hidden temp name is neither listed in a backup nor reachable by name', async () => {
  const db = await seeded();
  const { uploadsDir } = tmp();
  writeFileSync(join(uploadsDir, 'media', '.restore-x.tmp'), 'half');
  const b = buildBackup(db, { includeMembers: true, uploadsDir }, FIXED_NOW);
  assert.deepEqual(Object.keys(b.files), []);
});

const BAD_IMAGE_VALUES = [['a number', 123], ['null', null], ['an object', { x: 1 }], ['an array', ['AAAA']], ['text that is not Base64', 'not base64!!'],
  ['Base64 with a wrong length', 'abc'], ['Base64 with padding in the middle', 'AA=A'], ['Base64 with too much padding', 'A==='], ['an empty string (0 bytes)', '']];

for (const [name, value] of BAD_IMAGE_VALUES) {
  test(`A2: a backup whose image value is ${name} is refused before anything is touched`, async () => {
    const db = await seeded();
    const { uploadsDir, backupsDir } = tmp();
    const before = contentState(db, uploadsDir);
    const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
    b.files = { 'media/good.png': b64('GOOD'), 'profile/bad.png': value };
    assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000),
      (e) => e.status === 400 && e.code === 'invalid_backup' && e.message === '이미지 값이 깨진 백업이라 되돌리지 않았어요.');
    assert.equal(contentState(db, uploadsDir), before);
    assert.deepEqual(leftovers(uploadsDir), []);
    assert.deepEqual(readdirSync(backupsDir), [], 'no pre-restore backup should be made for a refused file');
  });
}

test('A2: values of keys that are not allowed image names are ignored, and good Base64 still restores', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { 'media/x.html': 123, '../evil.png': null, 'media/ok.png': b64('OKAY') };
  restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000);
  assert.equal(readFileSync(join(uploadsDir, 'media', 'ok.png'), 'utf8'), 'OKAY');
});

for (const [name, row] of [['null', null], ['a string', 'x'], ['a number', 5], ['an array', [1, 2]], ['an object with no known column', { zzz: 1 }], ['an empty object', {}]]) {
  test(`A3: a backup with a row that is ${name} is refused and the database stays as it was`, async () => {
    const db = await seeded();
    const { uploadsDir, backupsDir } = tmp();
    const before = contentState(db, uploadsDir);
    const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
    b.tables.venues.push(row);
    assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000),
      (e) => e.status === 400 && e.code === 'invalid_backup' && e.message === '읽을 수 없는 행이 든 백업이라 되돌리지 않았어요.');
    assert.equal(contentState(db, uploadsDir), before);
    assert.equal(db.prepare('pragma foreign_keys').get().foreign_keys, 1);
    assert.equal(db.isTransaction, false);
  });
}

test('A3: a row that mixes known and unknown columns is still restored with the known columns only', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.tables.venues = b.tables.venues.map((v) => ({ ...v, from_the_future: 'x' }));
  restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000);
  assert.equal(db.prepare('select count(*) c from venues').get().c, b.tables.venues.length);
});

test('A4: buildBackup reads all tables in one read transaction, so another connection writing in between cannot make the tables disagree', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-bk-snap-'));
  const dbPath = join(dir, 'x.db');
  const db = openDb(dbPath);
  await seedIfEmpty(db, SEED_ENV);
  const other = openDb(dbPath); // 서버가 켜진 채 'npm run backup' 을 돌리는 것과 같은 두 번째 연결
  try {
    assert.equal(db.prepare('pragma journal_mode').get().journal_mode, 'wal');
    let injected = false;
    const original = db.prepare;
    db.prepare = function prepare(sql) {
      if (!injected && /select \* from matches\b/.test(sql)) {
        injected = true;
        // 회원 표를 읽은 뒤, 매칭 표를 읽기 직전에 다른 연결이 새 회원과 그 회원의 매칭을 넣는다
        const u = makeUser(other);
        const partner = other.prepare('select id from users where id != ? order by id limit 1').get(u).id;
        other.prepare('insert into matches(user_a, user_b, created_at) values (?,?,?)').run(Math.min(u, partner), Math.max(u, partner), FIXED_NOW);
      }
      return original.call(this, sql);
    };
    const b = buildBackup(db, { includeMembers: true, uploadsDir: join(dir, 'uploads') }, FIXED_NOW);
    delete db.prepare;
    assert.ok(injected, 'the other connection did not write in between');
    const ids = new Set(b.tables.users.map((u) => u.id));
    for (const m of b.tables.matches) assert.ok(ids.has(m.user_a) && ids.has(m.user_b), `match ${m.id} points at a member missing from the same backup`);
    assert.equal(db.isTransaction, false, 'the read transaction was left open');
  } finally { other.close(); db.close(); }
});
