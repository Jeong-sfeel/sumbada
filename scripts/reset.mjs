// 데이터 초기화 — DB 를 지우고 처음 상태(시드)로 되돌립니다. 지우기 전에 백업을 하나 남깁니다.
// 실행: npm run reset   (서버를 먼저 끄세요. 실행할 때와 지우기 직전에 서버가 응답하는지 확인하지만, 모든 경우를 잡지는 못해요)
import { createInterface } from 'node:readline/promises';
import { existsSync, rmSync } from 'node:fs';
import { loadConfig } from '../server/config.js';
import { serverIsUp } from './server-check.mjs';
import { openDb } from '../server/db.js';
import { autoBackup } from '../server/services/backup.js';
import { seedIfEmpty } from '../server/seed/index.js';
import { ADMIN_PASSWORD_ENV, AdminPasswordError, resolveAdminPasswords } from '../server/auth/admin-password-policy.js';

const cfg = loadConfig();

// 서버가 켜져 있으면 DB 파일을 지우는 순간 서버가 깨진 DB 를 잡고 있게 된다. 응답하는 서버가 있으면 아무것도 하지 않고 멈춘다.
// 127.0.0.1 과 설정한 HOST 둘 다 확인한다. 응답하지 않는 서버(다른 주소·다른 포트에서 듣는 것 등)까지는 잡지 못한다.
const STOP_MESSAGE = '서버가 켜져 있어요. 끈 뒤 다시 실행해 주세요.';
if (await serverIsUp(cfg.port, cfg.host)) {
  console.error(STOP_MESSAGE);
  process.exit(1);
}
// 비밀번호가 없으면 아무것도 지우지 않는다 (지운 뒤에는 새 계정을 만들 수 없으므로).
try {
  resolveAdminPasswords(cfg.adminPasswords, Object.keys(ADMIN_PASSWORD_ENV));
} catch (err) {
  if (!(err instanceof AdminPasswordError)) throw err;
  console.error(err.message);
  process.exit(1);
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
console.log(`\n이 작업은 ${cfg.dbPath} 의 회원·매칭·홈페이지 편집 내용과 관리자 계정·감사 로그를 모두 지우고 처음 상태로 되돌려요.`);
console.log('※ 서버를 먼저 꺼 주세요. 실행할 때와 지우기 직전에 서버가 응답하는지 확인하지만, 모든 경우를 잡지는 못해요.');
console.log('(올린 이미지 파일은 지우지 않아요. 지우기 직전 상태는 backups/ 에 백업해 두지만, 그 백업에는 관리자 계정·감사 로그가 들어가지 않아요.)\n');
const answer = (await rl.question('계속하려면 "초기화"라고 입력하세요: ')).trim();
rl.close();
if (answer !== '초기화') {
  console.log('취소했어요.');
  process.exit(0);
}
// 확인 단어를 입력받는 동안 서버가 켜졌을 수 있으니, 지우기 바로 앞에서 한 번 더 확인한다.
if (await serverIsUp(cfg.port, cfg.host)) {
  console.error(STOP_MESSAGE);
  process.exit(1);
}
if (existsSync(cfg.dbPath)) {
  const db = openDb(cfg.dbPath);
  console.log(`백업: ${autoBackup(db, cfg.backupsDir, Date.now(), Infinity, cfg.uploadsDir, 'pre-reset')}`);
  db.close();
  // 백업을 만드는 사이에도 서버가 켜졌을 수 있다. 파일을 지우기 바로 앞에서 한 번 더 확인한다 (지우지 않고 멈춰도 방금 만든 백업은 남는다).
  if (await serverIsUp(cfg.port, cfg.host)) {
    console.error(STOP_MESSAGE);
    process.exit(1);
  }
  for (const f of [cfg.dbPath, `${cfg.dbPath}-wal`, `${cfg.dbPath}-shm`]) if (existsSync(f)) rmSync(f);
}
const fresh = openDb(cfg.dbPath);
await seedIfEmpty(fresh, { adminPasswords: cfg.adminPasswords });
fresh.close();
console.log('처음 상태로 되돌렸어요. 관리자 비밀번호도 .env 에 적은 값으로 돌아갔어요.');
