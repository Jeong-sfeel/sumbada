// 이미지 삭제: DB 줄을 먼저 지우고 그다음 파일을 지운다.
// 서버는 media 표에 줄이 있는 파일만 공개 주소로 내주고, 백업도 표가 가리키는 파일만 담는다. 그래서 줄이 지워진 순간부터 이미지는 열리지도 백업에 들어가지도 않는다.
// - DB 삭제가 실패하면 파일은 그대로다.
// - 파일 삭제가 실패해도 삭제는 성공으로 끝나고 console.error 만 남는다 (남은 파일은 열리지도 백업에 담기지도 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addMedia, deleteMedia, listMedia } from '../server/services/media.js';
import { buildBackup } from '../server/services/backup.js';
import { seeded, startApp, adminLogin, failOnceOnQuery, FIXED_NOW } from './helpers.js';

const FILENAME = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png';
async function withMedia() {
  const db = await seeded();
  const uploadsDir = mkdtempSync(join(tmpdir(), 'sumbada-media-'));
  mkdirSync(join(uploadsDir, 'media'), { recursive: true });
  const file = join(uploadsDir, 'media', FILENAME);
  writeFileSync(file, 'x');
  const media = addMedia(db, { filename: FILENAME, originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
  return { db, uploadsDir, file, media, dir: join(uploadsDir, 'media') };
}
const quiet = async (fn) => {
  const original = console.error;
  const calls = [];
  console.error = (...a) => calls.push(a.map(String).join(' '));
  try { await fn(calls); } finally { console.error = original; }
};

test('the DB row is deleted first: when the file is removed, the row is already gone', async () => {
  const { db, uploadsDir, media } = await withMedia();
  let rowsWhenFileRemoved = null;
  const io = { unlinkSync(f) { rowsWhenFileRemoved = db.prepare('select count(*) c from media where id=?').get(media.id).c; unlinkSync(f); } };
  deleteMedia(db, uploadsDir, media.id, false, io);
  assert.equal(rowsWhenFileRemoved, 0, 'the file was removed before the row');
});

test('if deleting the DB row fails, the image file and the row both stay', async () => {
  const { db, uploadsDir, file, media, dir } = await withMedia();
  failOnceOnQuery(db, /delete from media/);
  assert.throws(() => deleteMedia(db, uploadsDir, media.id), /injected failure/);
  assert.ok(existsSync(file));
  assert.equal(db.prepare('select count(*) c from media where id=?').get(media.id).c, 1);
  assert.deepEqual(readdirSync(dir), [FILENAME]);
});

test('if the file cannot be removed (not because it is missing), the delete still succeeds, it is logged, and the file is neither listed nor put in a backup', async () => {
  const { db, uploadsDir, file, media } = await withMedia();
  const io = { unlinkSync() { throw Object.assign(new Error('locked'), { code: 'EBUSY' }); } };
  await quiet(async (calls) => {
    deleteMedia(db, uploadsDir, media.id, false, io);
    assert.ok(calls.some((c) => c.includes('EBUSY') && c.includes(FILENAME)), 'the failure was not logged');
  });
  assert.ok(existsSync(file), 'the failed delete should have left the file');
  assert.equal(db.prepare('select count(*) c from media where id=?').get(media.id).c, 0);
  assert.deepEqual(listMedia(db), []);
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  assert.deepEqual(Object.keys(b.files), []);
  assert.ok(!b.tables.media.some((r) => r.filename === FILENAME));
});

test('if the file is already gone, the row is still deleted and nothing is logged', async () => {
  const { db, uploadsDir, file, media } = await withMedia();
  unlinkSync(file);
  await quiet(async (calls) => {
    deleteMedia(db, uploadsDir, media.id);
    assert.deepEqual(calls, []);
  });
  assert.equal(db.prepare('select count(*) c from media').get().c, 0);
});

test('a normal delete removes both the row and the file, and no hidden file is created', async () => {
  const { db, uploadsDir, file, media, dir } = await withMedia();
  deleteMedia(db, uploadsDir, media.id);
  assert.ok(!existsSync(file));
  assert.deepEqual(readdirSync(dir), []);
  assert.equal(db.prepare('select count(*) c from media where id=?').get(media.id).c, 0);
});

test('the admin API delete answers success only after the row is gone, and the public address is then 404', async () => {
  const { client, close, db, app } = await startApp();
  try {
    const c = await adminLogin(client(), 'owner');
    const dir = join(app.locals.ctx.uploadsDir, 'media');
    writeFileSync(join(dir, FILENAME), 'x');
    const media = addMedia(db, { filename: FILENAME, originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
    assert.equal((await client().raw('GET', `/uploads/media/${FILENAME}`)).status, 200);
    const ok = await c.json('DELETE', `/api/admin/media/${media.id}`);
    assert.equal(ok.status, 200);
    assert.deepEqual(readdirSync(dir), []);
    assert.equal(db.prepare('select count(*) c from media where id=?').get(media.id).c, 0);
    assert.equal((await client().raw('GET', `/uploads/media/${FILENAME}`)).status, 404);
  } finally { await close(); }
});
