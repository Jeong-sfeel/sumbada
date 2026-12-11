// 지금 바로 회원 포함 JSON 백업 하나 만들기 (backups/ 폴더). 실행: npm run backup
import { loadConfig } from '../server/config.js';
import { openDb } from '../server/db.js';
import { autoBackup } from '../server/services/backup.js';

const cfg = loadConfig();
const db = openDb(cfg.dbPath);
const file = autoBackup(db, cfg.backupsDir, Date.now(), 14, cfg.uploadsDir, 'auto');
db.close();
console.log(`백업을 만들었어요: ${file}`);
