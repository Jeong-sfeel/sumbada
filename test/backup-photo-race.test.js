// 백업을 만드는 도중 다른 연결이 사진·이미지를 바꿔도, 백업에 든 표가 가리키는 파일은 files 에 들어 있다 (아니면 처음부터 다시 만든다, 최대 3번)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';
import { seedIfEmpty } from '../server/seed/index.js';
import { buildBackup } from '../server/services/backup.js';
import { addMedia } from '../server/services/media.js';
import { makeUser, SEED_ENV, FIXED_NOW } from './helpers.js';

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-bk-race-'));
  const uploadsDir = join(dir, 'uploads');
  mkdirSync(join(uploadsDir, 'profile'), { recursive: true });
  mkdirSync(join(uploadsDir, 'media'), { recursive: true });
  const dbPath = join(dir, 'x.db');
  const db = openDb(dbPath);
  await seedIfEmpty(db, SEED_ENV);
  const other = openDb(dbPath); // 서버가 켜진 채 다른 요청이 사진을 바꾸는 것과 같은 두 번째 연결
  const u = makeUser(db);
  return { db, other, u, uploadsDir, close: () => { other.close(); db.close(); } };
}
const profileUrl = (name) => `/uploads/profile/${name}`;
/** 표를 다 읽은 직후(읽기 트랜잭션의 COMMIT 직후, 파일을 읽기 전)에 fn 을 동기로 실행한다. 다 쓰면 stop() 으로 원래대로 돌린다. */
function afterTableRead(db, fn) {
  const original = db.exec;
  let reads = 0;
  db.exec = function exec(sql) {
    const r = original.call(this, sql);
    if (sql === 'COMMIT') { reads += 1; fn(reads); }
    return r;
  };
  return { reads: () => reads, stop: () => { delete db.exec; } };
}

test('[5] if another connection replaces a profile photo between the table read and the file read, the backup still holds the file its photo_path points at', async () => {
  const { db, other, u, uploadsDir, close } = await setup();
  try {
    writeFileSync(join(uploadsDir, 'profile', 'old.png'), 'OLD');
    db.prepare('update users set photo_path=? where id=?').run(profileUrl('old.png'), u);
    const hook = afterTableRead(db, (n) => {
      if (n !== 1) return;
      writeFileSync(join(uploadsDir, 'profile', 'new.png'), 'NEW');
      other.prepare('update users set photo_path=? where id=?').run(profileUrl('new.png'), u);
      unlinkSync(join(uploadsDir, 'profile', 'old.png'));
    });
    const b = buildBackup(db, { includeMembers: true, uploadsDir }, FIXED_NOW);
    hook.stop();
    assert.ok(hook.reads() >= 2, 'the backup was not built again');
    const path = b.tables.users.find((x) => x.id === u).photo_path;
    assert.equal(path, profileUrl('new.png'));
    assert.ok(b.files['profile/new.png'], 'the file the photo_path points at is missing from files');
    assert.equal(Buffer.from(b.files['profile/new.png'], 'base64').toString(), 'NEW');
  } finally { close(); }
});

test('[5] if another connection deletes a media row and its file between the table read and the file read, the backup is built again without that row', async () => {
  const { db, other, uploadsDir, close } = await setup();
  try {
    writeFileSync(join(uploadsDir, 'media', 'm1.png'), 'M1');
    const media = addMedia(db, { filename: 'm1.png', originalName: 'm1.png', mime: 'image/png', size: 2 }, FIXED_NOW);
    const hook = afterTableRead(db, (n) => {
      if (n !== 1) return;
      other.prepare('delete from media where id=?').run(media.id);
      unlinkSync(join(uploadsDir, 'media', 'm1.png'));
    });
    const b = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
    hook.stop();
    for (const row of b.tables.media) assert.ok(b.files[`media/${row.filename}`], `media row ${row.filename} has no file in the backup`);
    assert.ok(!b.tables.media.some((r) => r.id === media.id));
  } finally { close(); }
});

test('[5] if the images keep changing on all 3 tries, the backup fails with a message to try again later', async () => {
  const { db, other, u, uploadsDir, close } = await setup();
  try {
    let seq = 0;
    // COMMIT 은 시도마다 둘이다: 표 읽기(홀수 번째)와 다시 읽어 보기(짝수 번째). 표를 읽은 직후마다 사진을 바꾼다.
    const hook = afterTableRead(db, (n) => {
      if (n % 2 === 0) return;
      seq += 1;
      other.prepare('update users set photo_path=? where id=?').run(profileUrl(`p${seq}.png`), u);
    });
    assert.throws(() => buildBackup(db, { includeMembers: true, uploadsDir }, FIXED_NOW),
      (e) => e.status === 409 && e.code === 'backup_unstable' && e.message === '백업을 만드는 동안 이미지가 계속 바뀌었어요. 잠시 뒤 다시 실행해 주세요.');
    assert.equal(seq, 3, 'it must try exactly 3 times');
    assert.equal(hook.reads(), 6);
    hook.stop();
    assert.equal(db.isTransaction, false);
  } finally { close(); }
});

test('[5] when nothing changes, the backup is built once', async () => {
  const { db, uploadsDir, close } = await setup();
  try {
    const hook = afterTableRead(db, () => {});
    buildBackup(db, { includeMembers: true, uploadsDir }, FIXED_NOW);
    // 표를 읽는 읽기 트랜잭션 하나 + 다시 읽기 확인용 읽기 트랜잭션 하나
    assert.equal(hook.reads(), 2);
    hook.stop();
  } finally { close(); }
});
