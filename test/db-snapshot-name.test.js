// DB 스냅샷 파일 이름에는 무작위 꼬리가 붙어, 같은 초의 두 요청이 서로의 파일을 지우지 않는다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { dbSnapshotPath, backupFileKind } from '../server/services/backup.js';
import { startApp, adminLogin, FIXED_NOW } from './helpers.js';

test('two snapshots made in the same second get different files, and the second does not delete the first', async () => {
  const { seeded } = await import('./helpers.js');
  const db = await seeded();
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-snap-'));
  const first = dbSnapshotPath(db, dir, FIXED_NOW);
  const second = dbSnapshotPath(db, dir, FIXED_NOW);
  assert.notEqual(first, second);
  assert.ok(existsSync(first), 'the first snapshot was deleted by the second request');
  assert.ok(existsSync(second));
  assert.match(basename(first), /^snapshot-\d{8}-\d{6}-\d+-[0-9a-f]{8,}\.db$/);
  assert.equal(backupFileKind(basename(first)), null, 'a snapshot must not show up in the backup file list');
});

test('two concurrent DB downloads both succeed and leave no snapshot file behind', async () => {
  const { client, close, app } = await startApp();
  try {
    const owner = await adminLogin(client(), 'owner');
    const [a, b] = await Promise.all([owner.raw('GET', '/api/admin/backup/db'), owner.raw('GET', '/api/admin/backup/db')]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    const [sa, sb] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
    assert.equal(Buffer.from(sa).subarray(0, 15).toString(), 'SQLite format 3');
    assert.equal(Buffer.from(sb).subarray(0, 15).toString(), 'SQLite format 3');
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(readdirSync(app.locals.ctx.backupsDir).filter((f) => f.startsWith('snapshot-')), []);
  } finally { await close(); }
});
