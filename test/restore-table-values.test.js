// 백업 되돌리기: 이 앱이 아는 표 (콘텐츠·회원·연결 표) 의 열쇠가 백업에 있는데 값이 목록이 아니면 400 으로 거절한다 (연결·장부·회원·매칭·장소 줄이 그대로이고, 되돌리기 직전 백업을 만들지 않는다).
// 그리고 tables 자리의 값이 null 인 파일도 400 으로 거절한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildBackup, restoreBackup, MEMBER_TABLES, OPTIONAL_MEMBER_TABLES } from '../server/services/backup.js';
import { createMatch, findMatch } from '../server/services/matching.js';
import { connectionView, pressConnect } from '../server/services/connections.js';
import { seeded, makeUser, enableFee, FIXED_NOW } from './helpers.js';

const T0 = FIXED_NOW;
const F = { gender: 'F', seeking: 'M' };
const BROKEN_TABLE = '표 내용이 깨진 백업이라 되돌리지 않았어요.';
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'sumbada-table-values-'));
  for (const sub of ['uploads/media', 'uploads/profile', 'backups']) mkdirSync(join(d, sub), { recursive: true });
  return { uploadsDir: join(d, 'uploads'), backupsDir: join(d, 'backups') };
};
const rows = (db, table) => db.prepare(`select * from ${table} order by rowid`).all().map((r) => ({ ...r }));
const press = (db, m, userId, now) => {
  const v = connectionView(db, m, userId, now);
  return pressConnect(db, m, userId, { status: v.status, pressed: v.pressed, quote: v.quote }, now);
};

/** 요금을 켜고 연결됨 (장부 2줄) 과 기다림 (한쪽 누름) 줄을 만든 DB 와, 그 회원 포함 백업. */
async function setup() {
  const db = await seeded(); enableFee(db);
  const dirs = tmp();
  const a = makeUser(db); const b = makeUser(db, F); const c = makeUser(db, F);
  createMatch(db, a, b, T0);
  press(db, findMatch(db, a, b), a, T0); press(db, findMatch(db, a, b), b, T0);
  createMatch(db, a, c, T0);
  press(db, findMatch(db, a, c), a, T0);
  const full = buildBackup(db, { includeMembers: true, uploadsDir: dirs.uploadsDir }, T0);
  const state = () => JSON.stringify([rows(db, 'connections'), rows(db, 'connection_payments'), rows(db, 'users').length, rows(db, 'matches').length, rows(db, 'venues').length]);
  return { db, ...dirs, full, state };
}

const allNull = (names) => Object.fromEntries(names.map((t) => [t, null]));

test('restore refuses a backup whose known table key holds something other than a list (null, an object, a string, a number) with 400 invalid_backup; the connection, payment, user, match and venue rows stay and no pre-restore backup is made', async () => {
  const { db, uploadsDir, backupsDir, full, state } = await setup();
  const before = state();
  const cases = {
    'both connection tables null': { connections: null, connection_payments: null },
    'connections null': { connections: null },
    'connection_payments an object': { connection_payments: {} },
    'connections a string': { connections: 'x' },
    'users null': { users: null },
    'messages a number': { messages: 5 },
    'every member and connection table null': allNull([...MEMBER_TABLES, ...OPTIONAL_MEMBER_TABLES]),
    'venues null (a content table)': { venues: null },
  };
  for (const [label, patch] of Object.entries(cases)) {
    const b = { ...full, tables: { ...full.tables, ...patch } };
    assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir }, T0 + 1000),
      (e) => e.status === 400 && e.code === 'invalid_backup' && e.message === BROKEN_TABLE, label);
    assert.equal(state(), before, `${label}: the connection, payment, user, match and venue rows are unchanged`);
  }
  assert.deepEqual(readdirSync(backupsDir), [], 'no pre-restore backup is made for a refused file');
});

test('restore refuses a file whose tables value is null with 400 invalid_backup', async () => {
  const { db, uploadsDir, backupsDir, full } = await setup();
  assert.throws(() => restoreBackup(db, { ...full, tables: null }, { uploadsDir, backupsDir }, T0 + 1000),
    (e) => e.status === 400 && e.code === 'invalid_backup' && e.message === '썸바다 백업 파일이 아니에요.');
  assert.deepEqual(readdirSync(backupsDir), []);
});
