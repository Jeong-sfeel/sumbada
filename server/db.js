// DB 연결과 마이그레이션 (Node 내장 SQLite — 네이티브 빌드 필요 없음)
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCHEMA_VERSION = 1;

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON;');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  migrate(db);
  return db;
}

export function migrate(db) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  if (current >= SCHEMA_VERSION) return;
  const sql = readFileSync(join(HERE, 'schema.sql'), 'utf8');
  tx(db, () => {
    db.exec(sql);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  });
}

/** 트랜잭션. 중첩 호출이면 바깥 트랜잭션에 합류합니다. */
export function tx(db, fn) {
  if (db.isTransaction) return fn();
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const j = (v) => JSON.stringify(v);

export function pj(s, fallback) {
  if (s === null || s === undefined) return fallback;
  try { return JSON.parse(s); } catch { return fallback; }
}
