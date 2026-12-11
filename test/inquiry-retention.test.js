import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeDb, startApp, FIXED_NOW } from './helpers.js';
import { openDb } from '../server/db.js';
import { purgeOldInquiries } from '../server/services/inquiries.js';

const DAY = 24 * 3600 * 1000;
const add = (db, status, updatedAt) => db.prepare("insert into inquiries(name, contact, message, status, created_at, updated_at) values ('n','c','m',?,?,?)")
  .run(status, updatedAt, updatedAt).lastInsertRowid;
const ids = (db) => db.prepare('select id from inquiries order by id').all().map((r) => Number(r.id));
// 조건이 맞을 때까지 20ms 간격으로 최대 2초 되풀이해 본다
async function waitFor(cond, what) {
  for (let i = 0; i < 100; i++) {
    const v = cond();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`timed out waiting for: ${what}`);
}
const tick = () => new Promise((r) => setImmediate(r));
const fileDb = (...rows) => {
  const dbPath = join(mkdtempSync(join(tmpdir(), 'sumbada-inq-')), 'x.db');
  const pre = openDb(dbPath);
  const made = rows.map(([status, updatedAt]) => add(pre, status, updatedAt));
  pre.close();
  return { dbPath, made };
};

test('purgeOldInquiries deletes only done inquiries older than 365 days', () => {
  const db = makeDb();
  const a = add(db, 'done', FIXED_NOW - 366 * DAY);         // 완료 + 365일 넘음 → 지움
  const ip = add(db, 'in_progress', FIXED_NOW - 400 * DAY); // 처리 중은 아직 끝난 게 아니다 → 남김
  const b = add(db, 'done', FIXED_NOW - 364 * DAY);         // 완료 + 364일 → 남김
  const c = add(db, 'new', FIXED_NOW - 730 * DAY);          // 아직 처리 전 → 남김
  assert.equal(purgeOldInquiries(db, FIXED_NOW), 1);
  assert.deepEqual(ids(db), [Number(ip), Number(b), Number(c)]);
  assert.ok(!ids(db).includes(Number(a)));
  assert.equal(purgeOldInquiries(db, FIXED_NOW), 0);
});

test('purgeOldInquiries boundary: exactly 365 days stays, 365 days + 1 ms goes', () => {
  const db = makeDb();
  const exact = add(db, 'done', FIXED_NOW - 365 * DAY);
  const over = add(db, 'done', FIXED_NOW - 365 * DAY - 1);
  assert.equal(purgeOldInquiries(db, FIXED_NOW), 1);
  assert.deepEqual(ids(db), [Number(exact)]);
  assert.ok(!ids(db).includes(Number(over)));
});

test('server purges old done inquiries when it starts, and the audit log holds only the count', async () => {
  const { dbPath, made: [old, keep] } = fileDb(['done', FIXED_NOW - 400 * DAY], ['new', FIXED_NOW - 400 * DAY]);
  const { db, close } = await startApp({ dbPath, now: () => FIXED_NOW, autoBackup: false });
  try {
    const row = await waitFor(() => db.prepare("select actor_type, detail from audit_log where action='inquiry.purge'").get(), 'purge audit row');
    assert.deepEqual(ids(db), [Number(keep)]);
    assert.ok(!ids(db).includes(Number(old)));
    assert.equal(row.actor_type, 'system');
    assert.deepEqual(JSON.parse(row.detail), { count: 1 });
  } finally { await close(); }
});

test('the backup made at startup does not contain the inquiries that were just purged', async () => {
  const { dbPath, made: [old, keep] } = fileDb(['done', FIXED_NOW - 400 * DAY], ['new', FIXED_NOW - 400 * DAY]);
  const backupsDir = join(mkdtempSync(join(tmpdir(), 'sumbada-inq-bk-')), 'backups');
  const { close } = await startApp({ dbPath, backupsDir, now: () => FIXED_NOW, autoBackup: true });
  try {
    const file = await waitFor(() => (readdirSync(backupsDir).find((f) => /^auto-.*\.json$/.test(f))), 'startup auto backup');
    const tables = JSON.parse(readFileSync(join(backupsDir, file), 'utf8')).tables;
    assert.deepEqual(tables.inquiries.map((r) => Number(r.id)), [Number(keep)]);
    assert.ok(!tables.inquiries.some((r) => Number(r.id) === Number(old)));
  } finally { await close(); }
});

test('startApp can turn the purge off with purgeInquiries: false', async () => {
  const { dbPath } = fileDb(['done', FIXED_NOW - 400 * DAY]);
  const { db, close } = await startApp({ dbPath, now: () => FIXED_NOW, autoBackup: false, purgeInquiries: false });
  try {
    await tick(); await tick();
    assert.equal(ids(db).length, 1);
  } finally { await close(); }
});
