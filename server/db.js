// DB 연결과 마이그레이션 (Node 내장 SQLite — 네이티브 빌드 필요 없음)
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError } from './lib/http.js';

const HERE = dirname(fileURLToPath(import.meta.url));
// 2: 연결 요금 표 둘(connections·connection_payments). 기존 DB 는 migrate() 가 schema.sql 을 다시 실행해 두 표만 새로 생긴다 (있는 표·줄은 그대로).
export const SCHEMA_VERSION = 2;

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

// ----------------------------------------------------------------- 되돌리기 세대 번호
// 백업 되돌리기(restoreBackup)는 DB 를 통째로 바꾼다. 요청이 await(AI 응답·비밀번호 해시·파일 올리기)를 기다리는 사이에 되돌리기가 확정되면,
// 기다리기 전에 읽은 번호(회원·매칭·약속 id)로 쓰는 내용이 엉뚱한 곳에 들어갈 수 있다.
// 그래서 되돌리기가 확정될 때마다 올라가는 번호를 DB 연결마다 따로 센다. await 앞에서 dbEpoch 를 적어 두고, 뒤에 달라졌으면 쓰지 않는다.
const epochs = new WeakMap();

export const dbEpoch = (db) => epochs.get(db) ?? 0;
export const bumpDbEpoch = (db) => { epochs.set(db, dbEpoch(db) + 1); };

// 위의 세대 번호(dbEpoch)는 회원 표가 든 되돌리기에서만 올라간다 (회원·대화방 번호를 쥔 요청을 위한 것. 회원 없는 되돌리기에서도 계정 표시를 실은 요청은 데이터 표시가 바뀌어 409 data_restored 로 거절된다). 관리자 길은 홈페이지·이미지·글을 바꾸는 되돌리기 (회원 없는 백업) 에도 영향을 받으므로
// 확정된 모든 되돌리기에서 올라가는 번호를 따로 둔다 (고침 11차). 파일을 받느라 기다리는 관리자 요청이 기다리기 전에 적어 두었다가 쓰기 바로 앞에서 확인한다.
const restoreEpochs = new WeakMap();
export const restoreEpoch = (db) => restoreEpochs.get(db) ?? 0;
export const bumpRestoreEpoch = (db) => { restoreEpochs.set(db, restoreEpoch(db) + 1); };
export function assertRestoreEpoch(db, epoch) {
  if (restoreEpoch(db) !== epoch) throw new HttpError(409, 'data_changed', '그 사이 데이터가 되돌려져서 이번 요청은 저장하지 않았어요. 잠시 뒤 다시 시도해 주세요.');
}

/** await 앞에서 적어 둔 세대 번호가 그대로인지 확인한다. 달라졌으면 409 (쓰지 않고 다시 시도하도록 안내). */
export function assertDbEpoch(db, epoch) {
  if (dbEpoch(db) !== epoch) throw new HttpError(409, 'data_changed', '그 사이 데이터가 되돌려져서 이번 요청은 저장하지 않았어요. 잠시 뒤 다시 시도해 주세요.');
}
