// 백업은 폴더 목록이 아니라 표가 가리키는 파일만 담는다 (media.filename, 회원 포함이면 users.photo_path).
// 줄 없는 고아 파일은 담지 않고, 줄은 있는데 파일이 없으면 백업을 실패시키지 않고 그 파일만 빼고 알린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';
import { seedIfEmpty } from '../server/seed/index.js';
import { buildBackup, restoreBackup } from '../server/services/backup.js';
import { addMedia, deleteMedia } from '../server/services/media.js';
import { makeUser, SEED_ENV, FIXED_NOW } from './helpers.js';

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-bk-ref-'));
  const uploadsDir = join(dir, 'uploads');
  mkdirSync(join(uploadsDir, 'profile'), { recursive: true });
  mkdirSync(join(uploadsDir, 'media'), { recursive: true });
  const dbPath = join(dir, 'x.db');
  const db = openDb(dbPath);
  await seedIfEmpty(db, SEED_ENV);
  const other = openDb(dbPath);
  return { db, other, dir, uploadsDir, close: () => { other.close(); db.close(); } };
}
const put = (uploadsDir, kind, name, text = name) => writeFileSync(join(uploadsDir, kind, name), text);
const mediaRow = (db, filename) => addMedia(db, { filename, originalName: filename, mime: 'image/png', size: 1 }, FIXED_NOW);
const quiet = (fn) => {
  const original = console.error;
  const calls = [];
  console.error = (...a) => calls.push(a.map(String).join(' '));
  try { return { result: fn(), calls }; } finally { console.error = original; }
};

test('only files that a media row or (with members) a users.photo_path points at are in the backup; files without a row are not', async () => {
  const { db, uploadsDir, close } = await setup();
  try {
    const u = makeUser(db);
    put(uploadsDir, 'media', 'listed.png');
    put(uploadsDir, 'media', 'orphan.png');
    put(uploadsDir, 'profile', 'mine.png');
    put(uploadsDir, 'profile', 'replaced.png'); // 사진을 바꾼 뒤 지우지 못하고 남은 옛 파일
    mediaRow(db, 'listed.png');
    db.prepare('update users set photo_path=? where id=?').run('/uploads/profile/mine.png', u);
    const withMembers = buildBackup(db, { includeMembers: true, uploadsDir }, FIXED_NOW);
    assert.deepEqual(Object.keys(withMembers.files).sort(), ['media/listed.png', 'profile/mine.png']);
    assert.equal(Buffer.from(withMembers.files['media/listed.png'], 'base64').toString(), 'listed.png');
    const contentOnly = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
    assert.deepEqual(Object.keys(contentOnly.files), ['media/listed.png']);
  } finally { close(); }
});

test('a media file whose delete failed (row gone, file left) is not in the backup', async () => {
  const { db, uploadsDir, close } = await setup();
  try {
    put(uploadsDir, 'media', 'gone.png');
    const m = mediaRow(db, 'gone.png');
    quiet(() => deleteMedia(db, uploadsDir, m.id, false, { unlinkSync() { throw Object.assign(new Error('locked'), { code: 'EBUSY' }); } }));
    const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
    assert.deepEqual(Object.keys(b.files), []);
    assert.ok(!b.tables.media.some((r) => r.filename === 'gone.png'));
  } finally { close(); }
});

test('if another connection deletes a media row and its file after the table read, the resulting backup has neither the row nor the file', async () => {
  const { db, other, uploadsDir, close } = await setup();
  try {
    put(uploadsDir, 'media', 'm1.png');
    put(uploadsDir, 'media', 'm2.png');
    const m1 = mediaRow(db, 'm1.png');
    mediaRow(db, 'm2.png');
    const original = db.exec;
    let reads = 0;
    db.exec = function exec(sql) {
      const r = original.call(this, sql);
      if (sql === 'COMMIT' && ++reads === 1) { other.prepare('delete from media where id=?').run(m1.id); unlinkSync(join(uploadsDir, 'media', 'm1.png')); }
      return r;
    };
    const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
    delete db.exec;
    assert.ok(!b.tables.media.some((r) => r.filename === 'm1.png'), 'the deleted row is still in the backup');
    assert.deepEqual(Object.keys(b.files), ['media/m2.png']);
    assert.deepEqual(b.missingImages, []);
  } finally { close(); }
});

test('a row whose file never existed does not fail the backup: the file is left out and named in console.error and in the returned object', async () => {
  const { db, uploadsDir, close } = await setup();
  try {
    put(uploadsDir, 'media', 'here.png');
    mediaRow(db, 'here.png');
    mediaRow(db, 'never.png');
    const u = makeUser(db);
    db.prepare('update users set photo_path=? where id=?').run('/uploads/profile/nophoto.png', u);
    const { result: b, calls } = quiet(() => buildBackup(db, { includeMembers: true, uploadsDir }, FIXED_NOW));
    assert.deepEqual(Object.keys(b.files), ['media/here.png']);
    assert.ok(b.tables.media.some((r) => r.filename === 'never.png'), 'the row itself stays in the table');
    assert.deepEqual([...b.missingImages].sort(), ['media/never.png', 'profile/nophoto.png']);
    const line = calls.find((c) => c.includes('파일이 없거나 이름이 맞지 않아 담지 못한 이미지 2개'));
    assert.ok(line, calls.join(' | '));
    assert.ok(line.includes('never.png') && line.includes('nophoto.png'));
  } finally { close(); }
});

test('a media row (or member photo) whose file name does not fit the image name rule is left out of the backup and named in missingImages and in console.error (not silently dropped), even when the file exists', async () => {
  const { db, uploadsDir, close } = await setup();
  try {
    put(uploadsDir, 'media', 'fine.png');
    put(uploadsDir, 'media', 'bad name.png'); // 공백은 이미지 이름 규칙(영문·숫자·._-)에 없다
    put(uploadsDir, 'media', 'vector.svg'); // 이미지 확장자가 아니다
    put(uploadsDir, 'profile', 'odd.svg');
    mediaRow(db, 'fine.png');
    mediaRow(db, 'bad name.png');
    mediaRow(db, 'vector.svg');
    const u = makeUser(db);
    db.prepare('update users set photo_path=? where id=?').run('/uploads/profile/odd.svg', u);
    const { result: b, calls } = quiet(() => buildBackup(db, { includeMembers: true, uploadsDir }, FIXED_NOW));
    assert.deepEqual(Object.keys(b.files), ['media/fine.png']);
    assert.deepEqual([...b.missingImages].sort(), ['media/bad name.png', 'media/vector.svg', 'profile/odd.svg']);
    const line = calls.find((c) => c.includes('파일이 없거나 이름이 맞지 않아 담지 못한 이미지 3개'));
    assert.ok(line, calls.join(' | '));
    assert.ok(line.includes('bad name.png') && line.includes('vector.svg') && line.includes('odd.svg'));
  } finally { close(); }
});

test('a backup with no missing image has an empty missingImages list and says nothing', async () => {
  const { db, uploadsDir, close } = await setup();
  try {
    put(uploadsDir, 'media', 'ok.png');
    mediaRow(db, 'ok.png');
    const { result: b, calls } = quiet(() => buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW));
    assert.deepEqual(b.missingImages, []);
    assert.deepEqual(calls, []);
  } finally { close(); }
});

test('restore today: a backup whose media row has no file is accepted (the row comes back and no file is written)', async () => {
  const { db, uploadsDir, close } = await setup();
  try {
    mediaRow(db, 'never.png');
    const { result: b } = quiet(() => buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW));
    db.prepare('delete from media').run();
    const r = restoreBackup(db, JSON.parse(JSON.stringify(b)), { uploadsDir, backupsDir: join(uploadsDir, '..', 'backups') }, FIXED_NOW);
    assert.ok(r.restoredTables.includes('media'));
    assert.equal(db.prepare("select count(*) c from media where filename='never.png'").get().c, 1);
    assert.equal(existsSync(join(uploadsDir, 'media', 'never.png')), false, 'restoring wrote a file that the backup did not carry');
  } finally { close(); }
});

test('the admin backup download carries the missing-image list in the file, and the audit log records how many were left out', async () => {
  const { startApp, adminLogin } = await import('./helpers.js');
  const { client, close, db } = await startApp();
  const original = console.error;
  console.error = () => {};
  try {
    mediaRow(db, 'never.png');
    const c = await adminLogin(client(), 'owner');
    const r = await c.json('GET', '/api/admin/backup');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.missingImages, ['media/never.png']);
    const detail = JSON.parse(db.prepare("select detail from audit_log where action='backup.download' order by id desc limit 1").get().detail);
    assert.equal(detail.missingImages, 1);
  } finally { console.error = original; await close(); }
});
