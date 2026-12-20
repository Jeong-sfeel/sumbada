// 지금 바로 회원 포함 JSON 백업 하나 만들기 (backups/ 폴더). 실행: npm run backup
// 데이터베이스는 읽기 전용으로만 연다: 없는 파일이면 새로 만들지 않고 여는 데서 실패한다 (서버가 쓰는 openDb 는 없는 파일을 빈 데이터베이스로 만든다).
// WAL 방식의 데이터베이스면 SQLite 가 같은 폴더에 -wal·-shm 파일을 만들어 둘 수 있다.
// 열지 못하거나, 비어 있거나 이 코드보다 옛 모양이면 (PRAGMA user_version 이 SCHEMA_VERSION 보다 작으면) 백업을 만들지 않고 종료 코드 1 로 끝낸다.
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '../server/config.js';
import { SCHEMA_VERSION } from '../server/db.js';
import { autoBackup } from '../server/services/backup.js';

const cfg = loadConfig();
let db;
let version;
try {
  db = new DatabaseSync(cfg.dbPath, { readOnly: true });
  version = db.prepare('PRAGMA user_version').get().user_version;
} catch (err) {
  try { db?.close(); } catch { /* 이미 닫혔거나 열리지 않았다 */ }
  console.error(`데이터베이스 파일을 열지 못했어요: ${cfg.dbPath} (${err.message}). 백업을 만들지 않았어요 (DATA_DIR 과 데이터 디스크를 확인해 주세요).`);
  process.exit(1);
}
if (version < SCHEMA_VERSION) {
  db.close();
  console.error(`데이터베이스가 비어 있거나 이 코드보다 옛 모양이에요: ${cfg.dbPath}. 백업을 만들지 않았어요 (서버를 한 번 켜면 모양이 맞춰져요).`);
  process.exit(1);
}
const file = autoBackup(db, cfg.backupsDir, Date.now(), 14, cfg.uploadsDir, 'auto');
db.close();
console.log(`백업을 만들었어요: ${file}`);
