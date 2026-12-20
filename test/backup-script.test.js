// scripts/backup.mjs (npm run backup): 데이터베이스를 읽기 전용으로만 열고, 없거나 비었거나 SQLite 파일이 아니면 새로 만들지 않고 멈춘다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.js';

const SCRIPT = fileURLToPath(new URL('../scripts/backup.mjs', import.meta.url));
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const jsonsIn = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : []);

function run(work) {
  const env = { ...process.env, DATA_DIR: join(work, 'data'), UPLOADS_DIR: join(work, 'uploads'), BACKUPS_DIR: join(work, 'backups') };
  return spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', env, timeout: 120000 });
}

test('npm run backup: with no database file it stops with an error and creates neither a database nor a backup', () => {
  const work = mkdtempSync(join(tmpdir(), 'sumbada-bk-test-'));
  try {
    mkdirSync(join(work, 'data'));
    const r = run(work);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /데이터베이스 파일을 열지 못했어요/);
    assert.match(r.stderr, /백업을 만들지 않았어요/);
    assert.deepEqual(readdirSync(join(work, 'data')), [], '데이터베이스 파일을 새로 만들지 않아요');
    assert.deepEqual(jsonsIn(join(work, 'backups')), [], '백업도 만들지 않아요');
  } finally { rmSync(work, { recursive: true, force: true }); }
});

test('npm run backup: an empty (0-byte) database file is refused and stays empty', () => {
  const work = mkdtempSync(join(tmpdir(), 'sumbada-bk-test-'));
  try {
    mkdirSync(join(work, 'data'));
    writeFileSync(join(work, 'data', 'sumbada.db'), '');
    const r = run(work);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /비어 있거나 이 코드보다 옛 모양이에요/);
    assert.deepEqual(readdirSync(join(work, 'data')), ['sumbada.db']);
    assert.equal(statSync(join(work, 'data', 'sumbada.db')).size, 0, '빈 파일을 바꾸지 않아요');
    assert.deepEqual(jsonsIn(join(work, 'backups')), []);
  } finally { rmSync(work, { recursive: true, force: true }); }
});

test('npm run backup: a database with content but an older shape than this code is refused; the database file and the backups folder stay exactly as they were', () => {
  const work = mkdtempSync(join(tmpdir(), 'sumbada-bk-test-'));
  try {
    mkdirSync(join(work, 'data'));
    mkdirSync(join(work, 'backups'));
    const dbFile = join(work, 'data', 'sumbada.db');
    const old = new DatabaseSync(dbFile);
    old.exec('CREATE TABLE old_things (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO old_things (name) VALUES (\'sample\'); PRAGMA user_version = 1;');
    old.close();
    writeFileSync(join(work, 'backups', 'auto-20261119-120000.json'), '{}');
    const beforeSha = sha(dbFile);
    const beforeDataFiles = readdirSync(join(work, 'data')).sort();
    const beforeBackups = readdirSync(join(work, 'backups')).sort();
    const r = run(work);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /비어 있거나 이 코드보다 옛 모양이에요/);
    assert.equal(sha(dbFile), beforeSha, '옛 모양 데이터베이스를 바꾸지 않아요');
    assert.deepEqual(readdirSync(join(work, 'data')).sort(), beforeDataFiles, '데이터 폴더에 새 파일이 생기지 않아요');
    assert.deepEqual(readdirSync(join(work, 'backups')).sort(), beforeBackups, '새 .json 도 .part 도 없고 기존 파일 그대로예요');
    assert.equal(readFileSync(join(work, 'backups', 'auto-20261119-120000.json'), 'utf8'), '{}');
  } finally { rmSync(work, { recursive: true, force: true }); }
});

test('npm run backup: a file that is not a SQLite database is refused and its content stays as it was', () => {
  const work = mkdtempSync(join(tmpdir(), 'sumbada-bk-test-'));
  try {
    mkdirSync(join(work, 'data'));
    const junk = 'this is not a database file. '.repeat(40);
    writeFileSync(join(work, 'data', 'sumbada.db'), junk);
    const r = run(work);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /데이터베이스 파일을 열지 못했어요/);
    assert.equal(readFileSync(join(work, 'data', 'sumbada.db'), 'utf8'), junk);
    assert.deepEqual(jsonsIn(join(work, 'backups')), []);
  } finally { rmSync(work, { recursive: true, force: true }); }
});

test('npm run backup: with an existing database it writes one readable backup file and leaves the database file untouched', () => {
  const work = mkdtempSync(join(tmpdir(), 'sumbada-bk-test-'));
  try {
    mkdirSync(join(work, 'data'));
    mkdirSync(join(work, 'uploads'));
    const dbFile = join(work, 'data', 'sumbada.db');
    openDb(dbFile).close();
    const before = sha(dbFile);
    const r = run(work);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const files = jsonsIn(join(work, 'backups'));
    assert.equal(files.length, 1);
    assert.match(r.stdout, /백업을 만들었어요: .*auto-\d{8}-\d{6}\.json/);
    const parsed = JSON.parse(readFileSync(join(work, 'backups', files[0]), 'utf8'));
    assert.equal(parsed.format, 'sumbada-backup');
    assert.equal(sha(dbFile), before, '데이터베이스 본 파일은 그대로예요');
  } finally { rmSync(work, { recursive: true, force: true }); }
});
