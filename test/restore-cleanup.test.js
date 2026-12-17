// 되돌리기가 실패한 뒤의 정리: 이미 없는 파일과 지우지 못한 파일을 구분해, 지우지 못한 파일은 로그와 오류 안내에 남긴다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, unlinkSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildBackup, restoreBackup } from '../server/services/backup.js';
import { seeded, FIXED_NOW } from './helpers.js';

const b64 = (s) => Buffer.from(s).toString('base64');
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'sumbada-rc-'));
  mkdirSync(join(d, 'uploads', 'media'), { recursive: true });
  mkdirSync(join(d, 'uploads', 'profile'), { recursive: true });
  mkdirSync(join(d, 'backups'), { recursive: true });
  return { uploadsDir: join(d, 'uploads'), backupsDir: join(d, 'backups') };
};
/** console.error 호출을 모은다 (테스트 출력이 지저분해지지 않게 막기도 한다). */
function spyConsoleError(fn) {
  const calls = [];
  const original = console.error;
  console.error = (...args) => { calls.push(args.map(String).join(' ')); };
  return Promise.resolve().then(fn).then((r) => ({ r, calls }), (e) => { throw e; }).finally(() => { console.error = original; });
}

test('[2] a file that cannot be removed after a failed image write is named in the error and logged; the error code stays', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { 'media/a.png': b64('AAAA'), 'media/b.png': b64('BBBB') };
  let renames = 0;
  const io = {
    renameSync(from, to) { renames += 1; if (renames === 2) throw Object.assign(new Error('nope'), { code: 'EIO' }); return renameSync(from, to); },
    unlinkSync(path) { if (path.endsWith('a.png')) throw Object.assign(new Error('locked'), { code: 'EPERM' }); return unlinkSync(path); },
  };
  const { calls } = await spyConsoleError(async () => {
    try { restoreBackup(db, b, { uploadsDir, backupsDir, io }, FIXED_NOW + 1000); assert.fail('should have thrown'); } catch (e) {
      assert.equal(e.status, 500);
      assert.equal(e.code, 'restore_files_failed');
      assert.ok(e.message.includes('(지우지 못한 이미지 1개: media/a.png — 서버의 uploads 폴더에서 직접 지워 주세요)'), e.message);
      assert.ok(e.message.startsWith('이미지 파일을 쓰지 못해서 되돌리지 않았어요: EIO'), e.message);
    }
  });
  assert.ok(calls.some((c) => c.includes('a.png') && c.includes('EPERM')), `console.error did not name the file: ${calls.join(' | ')}`);
});

test('[2] a file that is already gone (ENOENT) is not reported', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { 'media/a.png': b64('AAAA'), 'media/b.png': b64('BBBB') };
  let renames = 0;
  const io = {
    renameSync(from, to) { renames += 1; if (renames === 2) throw Object.assign(new Error('nope'), { code: 'EIO' }); return renameSync(from, to); },
    unlinkSync(path) { if (path.endsWith('a.png')) throw Object.assign(new Error('gone'), { code: 'ENOENT' }); return unlinkSync(path); },
  };
  const { calls } = await spyConsoleError(async () => {
    try { restoreBackup(db, b, { uploadsDir, backupsDir, io }, FIXED_NOW + 1000); assert.fail('should have thrown'); } catch (e) {
      assert.equal(e.code, 'restore_files_failed');
      assert.ok(!e.message.includes('지우지 못한'), e.message);
    }
  });
  assert.deepEqual(calls, []);
});

test('[2] when the commit itself fails, the files this call made that cannot be removed are named in the error (status and code stay)', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { 'media/a.png': b64('AAAA'), 'profile/p.png': b64('PPPP') };
  const original = db.exec;
  let armed = false;
  db.exec = function exec(sql) {
    // 되돌리기 직전 백업(buildBackup 의 읽기 트랜잭션)의 COMMIT 은 지나가게 두고, 되돌리기 자신의 확정(외래 키 검사를 끈 뒤의 COMMIT)만 실패시킨다.
    if (sql === 'PRAGMA foreign_keys = OFF') armed = true;
    if (armed && sql === 'COMMIT') { delete db.exec; throw new Error('disk I/O error'); }
    return original.call(this, sql);
  };
  const io = { unlinkSync(path) { if (path.endsWith('p.png')) throw Object.assign(new Error('locked'), { code: 'EBUSY' }); return unlinkSync(path); } };
  const { calls } = await spyConsoleError(async () => {
    try { restoreBackup(db, b, { uploadsDir, backupsDir, io }, FIXED_NOW + 1000); assert.fail('should have thrown'); } catch (e) {
      assert.equal(e.status, 400);
      assert.equal(e.code, 'invalid_backup');
      assert.ok(e.message.includes('disk I/O error'), e.message);
      assert.ok(e.message.endsWith('(지우지 못한 이미지 1개: profile/p.png — 서버의 uploads 폴더에서 직접 지워 주세요)'), e.message);
    }
  });
  assert.ok(calls.some((c) => c.includes('p.png') && c.includes('EBUSY')));
  assert.deepEqual(readdirSync(join(uploadsDir, 'media')), [], 'the file that could be removed was left');
});

test('[2] several files that cannot be removed are listed with their count', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { 'media/a.png': b64('AAAA'), 'media/b.png': b64('BBBB'), 'media/c.png': b64('CCCC') };
  let renames = 0;
  const io = {
    renameSync(from, to) { renames += 1; if (renames === 3) throw Object.assign(new Error('nope'), { code: 'EIO' }); return renameSync(from, to); },
    unlinkSync() { throw Object.assign(new Error('locked'), { code: 'EPERM' }); },
  };
  await spyConsoleError(async () => {
    try { restoreBackup(db, b, { uploadsDir, backupsDir, io }, FIXED_NOW + 1000); assert.fail('should have thrown'); } catch (e) {
      assert.ok(/\(지우지 못한 이미지 3개: media\/[^,]+, media\/[^,]+, media\/[^ ]+ — 서버의 uploads 폴더에서 직접 지워 주세요\)$/.test(e.message), e.message);
    }
  });
});

test('[4] a restore clears old .restore-*.tmp files, and leaves real files and any other name alone', async () => {
  const { writeFileSync } = await import('node:fs');
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  writeFileSync(join(uploadsDir, 'media', '.restore-0123abcd.tmp'), 'half');
  writeFileSync(join(uploadsDir, 'media', '.deleted-0123abcd.tmp'), 'not ours any more'); // 이미지 삭제는 더는 숨김 이름을 쓰지 않으므로 되돌리기도 이 이름을 치우지 않는다
  writeFileSync(join(uploadsDir, 'media', 'keep.png'), 'KEEP');
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { 'media/new.png': b64('NEW1') };
  restoreBackup(db, b, { uploadsDir, backupsDir }, FIXED_NOW + 1000);
  assert.deepEqual(readdirSync(join(uploadsDir, 'media')).sort(), ['.deleted-0123abcd.tmp', 'keep.png', 'new.png']);
});

test('[15] a temp file that could not be removed because the target already existed is named in the error when a later step fails', async () => {
  const { writeFileSync } = await import('node:fs');
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  writeFileSync(join(uploadsDir, 'media', 'a.png'), 'ALREADY');
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { 'media/a.png': b64('AAAA'), 'media/b.png': b64('BBBB') };
  let firstTemp = null;
  const io = {
    renameSync() { throw Object.assign(new Error('nope'), { code: 'EIO' }); },
    // 처음 지우려는 임시 파일(a.png 의 것 — 공개 이름이 이미 있어서 지우는 것)만 지우지 못하고, 나중 것(b.png 쓰다 만 것)은 지워진다.
    unlinkSync(path) { if (/\.restore-/.test(path) && (firstTemp ??= path) === path) throw Object.assign(new Error('locked'), { code: 'EPERM' }); return unlinkSync(path); },
  };
  const { calls } = await spyConsoleError(async () => {
    try { restoreBackup(db, b, { uploadsDir, backupsDir, io }, FIXED_NOW + 1000); assert.fail('should have thrown'); } catch (e) {
      assert.equal(e.code, 'restore_files_failed');
      assert.match(e.message, /\(지우지 못한 이미지 1개: media\/\.restore-[0-9a-f]+\.tmp — 서버의 uploads 폴더에서 직접 지워 주세요\)$/, e.message);
    }
  });
  assert.ok(calls.some((c) => c.includes('.restore-') && c.includes('EPERM')));
});

test('[15] a temp file left because the target already existed is also named when the commit fails', async () => {
  const { writeFileSync } = await import('node:fs');
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  writeFileSync(join(uploadsDir, 'media', 'a.png'), 'ALREADY');
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { 'media/a.png': b64('AAAA') };
  const original = db.exec;
  let armed = false;
  db.exec = function exec(sql) {
    if (sql === 'PRAGMA foreign_keys = OFF') armed = true;
    if (armed && sql === 'COMMIT') { delete db.exec; throw new Error('disk I/O error'); }
    return original.call(this, sql);
  };
  const io = { unlinkSync(path) { if (/\.restore-/.test(path)) throw Object.assign(new Error('locked'), { code: 'EBUSY' }); return unlinkSync(path); } };
  await spyConsoleError(async () => {
    try { restoreBackup(db, b, { uploadsDir, backupsDir, io }, FIXED_NOW + 1000); assert.fail('should have thrown'); } catch (e) {
      assert.equal(e.code, 'invalid_backup');
      assert.match(e.message, /\(지우지 못한 이미지 1개: media\/\.restore-[0-9a-f]+\.tmp — 서버의 uploads 폴더에서 직접 지워 주세요\)$/, e.message);
    }
  });
});

test('[15] when the restore succeeds but a temp file could not be removed, it is logged with console.error and the restore still succeeds', async () => {
  const { writeFileSync } = await import('node:fs');
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  writeFileSync(join(uploadsDir, 'media', 'a.png'), 'ALREADY');
  const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
  b.files = { 'media/a.png': b64('AAAA') };
  const io = { unlinkSync(path) { if (/\.restore-/.test(path)) throw Object.assign(new Error('locked'), { code: 'EBUSY' }); return unlinkSync(path); } };
  const { r, calls } = await spyConsoleError(async () => restoreBackup(db, b, { uploadsDir, backupsDir, io }, FIXED_NOW + 1000));
  assert.ok(r.restoredTables.includes('media'));
  assert.ok(calls.some((c) => c.includes('.restore-') && c.includes('EBUSY')), calls.join(' | '));
});
