// [8b-S5] 이미지 합계가 한도(50MB)를 넘어 이미지를 모두 뺀 백업(filesSkipped)은 서버 로그와 감사 기록에 남는다.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildBackup, autoBackup } from '../server/services/backup.js';
import { addMedia } from '../server/services/media.js';
import { seeded, startApp, adminLogin, FIXED_NOW } from './helpers.js';

const BIG = 51 * 1024 * 1024; // 한도(50MB)보다 크다

function putBigImage(db, uploadsDir, name = 'big-one.png') {
  mkdirSync(join(uploadsDir, 'media'), { recursive: true });
  writeFileSync(join(uploadsDir, 'media', name), Buffer.alloc(BIG));
  addMedia(db, { filename: name, originalName: name, mime: 'image/png', size: BIG }, FIXED_NOW);
}

test('[8b-S5] buildBackup over the size limit leaves out every image, says so in filesSkipped and writes one log line', async () => {
  const db = await seeded();
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-skip-'));
  putBigImage(db, dir);
  const logged = mock.method(console, 'error', () => {});
  try {
    const data = buildBackup(db, { includeMembers: false, uploadsDir: dir }, FIXED_NOW);
    assert.equal(data.filesSkipped, true);
    assert.deepEqual(Object.keys(data.files), []);
    const lines = logged.mock.calls.map((c) => String(c.arguments[0])).filter((l) => l.includes('이미지를 모두 뺐'));
    assert.equal(lines.length, 1, '한 줄 로그');
    assert.ok(lines[0].includes('50MB'));
  } finally { logged.mock.restore(); }
});

test('[8b-S5] buildBackup under the limit writes no such log line and filesSkipped stays false', async () => {
  const db = await seeded();
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-skip-'));
  mkdirSync(join(dir, 'media'), { recursive: true });
  writeFileSync(join(dir, 'media', 'small.png'), Buffer.alloc(1024));
  addMedia(db, { filename: 'small.png', originalName: 'small.png', mime: 'image/png', size: 1024 }, FIXED_NOW);
  const logged = mock.method(console, 'error', () => {});
  try {
    const data = buildBackup(db, { includeMembers: false, uploadsDir: dir }, FIXED_NOW);
    assert.equal(data.filesSkipped, false);
    assert.deepEqual(Object.keys(data.files), ['media/small.png']);
    assert.equal(logged.mock.calls.filter((c) => String(c.arguments[0]).includes('이미지를 모두 뺐')).length, 0);
  } finally { logged.mock.restore(); }
});

test('[8b-S5] autoBackup tells the caller (report.filesSkipped) so the caller can write the audit entry; the return value is still the file path', async () => {
  const db = await seeded();
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-skip-'));
  putBigImage(db, join(dir, 'uploads'));
  const logged = mock.method(console, 'error', () => {});
  try {
    const report = {};
    const file = autoBackup(db, join(dir, 'backups'), FIXED_NOW, 14, join(dir, 'uploads'), 'auto', report);
    assert.equal(typeof file, 'string');
    assert.equal(report.filesSkipped, true);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).filesSkipped, true);
    const none = {};
    autoBackup(db, join(dir, 'backups'), FIXED_NOW + 1000, 14, join(dir, '__none__'), 'auto', none); // 이미지 폴더가 없으면 파일이 빠져도 '한도를 넘어서'가 아니다
    assert.equal(none.filesSkipped, false);
  } finally { logged.mock.restore(); }
});

test('[8b-S5] HTTP: the backup download writes filesSkipped into its audit entry only when images were left out', async () => {
  const { client, close, db, app } = await startApp();
  const logged = mock.method(console, 'error', () => {});
  try {
    const owner = await adminLogin(client(), 'owner');
    const detailOf = () => JSON.parse(db.prepare("select detail from audit_log where action='backup.download' order by id desc limit 1").get().detail);
    assert.equal((await owner.raw('GET', '/api/admin/backup')).status, 200);
    assert.equal('filesSkipped' in detailOf(), false);
    putBigImage(db, app.locals.ctx.uploadsDir);
    const res = await owner.raw('GET', '/api/admin/backup');
    assert.equal(res.status, 200);
    assert.equal((await res.json()).filesSkipped, true);
    assert.equal(detailOf().filesSkipped, true);
  } finally { logged.mock.restore(); await close(); }
});

test('[8b-S5] (source check) the automatic backup in server/index.js passes a report object and puts filesSkipped into its audit entry', () => {
  const src = readFileSync(new URL('../server/index.js', import.meta.url), 'utf8');
  assert.ok(/autoBackup\(db, backupsDir, now\(\), 14, uploadsDir, 'auto', report\)/.test(src));
  assert.ok(/filesSkipped: true/.test(src));
});
