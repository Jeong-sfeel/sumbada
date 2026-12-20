// 백업 복원 확인 도구 — 백업 파일을 임시 폴더의 새 빈 DB 에 실제로 되돌려 보고, 백업 파일의 표별 줄 수와 되돌린 DB 의 줄 수를 견줍니다.
// 서버에서 앱 사용자로 실행:
//   sudo -u sumbada /usr/local/bin/node /opt/sumbada/app/deploy/restore-check.mjs [백업 파일.json]
//   (파일을 안 적으면 BACKUPS_DIR 의 가장 새 백업)
//
// - 운영 데이터(DATA_DIR·UPLOADS_DIR·BACKUPS_DIR)는 읽지도 바꾸지도 않습니다. 백업 파일 하나만 읽습니다 (파일을 안 적었을 때는 BACKUPS_DIR 의 폴더 목록도 읽어요).
//   되돌리기 코드(server/services/backup.js 의 restoreBackup, 관리자 화면의 [백업으로 되돌리기] 가 부르는 같은 함수)는
//   쓰는 곳이 인자로 받은 DB·uploadsDir·backupsDir 뿐이라, 셋 모두 임시 폴더로 돌립니다. 끝나면 (성공·실패 모두) 임시 폴더를 지웁니다.
// - 출력: 표 이름, 줄 수, 같음/다름, 결과만 (이미지 이름도 개수만). 회원 데이터 값은 출력하지 않습니다. 하나라도 다르거나, 되돌리기가 거절되거나, 백업에 이미지가 빠져 있으면(filesSkipped 가 참이거나 missingImages 가 하나라도 있으면), 되돌린 표가 가리키는 이미지가 되돌린 폴더에 하나라도 없으면 종료 코드 1.
// - 이 도구가 보여 주는 것: 그 백업 파일이 이 서버의 Node·앱 코드로 오류 없이 되돌려지고, 되돌린 줄 수가 파일에 적힌 줄 수와 같다는 것.
//   백업 파일이 운영 데이터와 같은지는 비교하지 않습니다 (운영 데이터를 열지 않으므로).
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { openDb } from '../server/db.js';
import { seedIfEmpty } from '../server/seed/index.js';
import { restoreBackup, backupFileKind, compareBackupNames, referencedImages } from '../server/services/backup.js';
import { ADMIN_PASSWORD_ENV } from '../server/auth/admin-password-policy.js';
import { INQUIRY_RETENTION_MS } from '../server/services/inquiries.js';

const FILE_KEY_RE = /^(media|profile)\/[A-Za-z0-9._-]+$/;

// 되돌리기가 일부러 바꾸는 표 (기대 줄 수를 따로 계산하고, 다르면 이유를 출력에 붙인다).
// - site_state: 되돌리기가 '데이터 표시'(key=data_marker) 줄을 새 값으로 덮어쓴다 (server/services/data-marker.js). 백업의 그 줄을 빼고 새 줄 하나를 더한 만큼이 기대 줄 수다.
// - inquiries: 되돌리기가 처리 완료(done) 뒤 365일이 지난 문의를 지운다 (server/services/inquiries.js 의 purgeOldInquiries 와 같은 기준: status='done' 이고 updated_at < now - 365일).
const EXPECTED_AFTER_RESTORE = {
  site_state: { reason: '데이터 표시 줄을 새로 씀', count: (rows) => rows.filter((r) => r?.key !== 'data_marker').length + 1 },
  inquiries: { reason: '보관 기간이 지난 문의를 되돌리기가 지움', count: (rows, now) => rows.filter((r) => !(r?.status === 'done' && Number(r?.updated_at) < now - INQUIRY_RETENTION_MS)).length },
};

/** 줄 수를 견준다: names 의 각 표에 대해 백업 파일의 줄 수(inBackup), 되돌린 뒤 기대하는 줄 수(expected), 되돌린 DB 의 줄 수(restored). now 는 되돌리기에 넘긴 시각. */
export function compareCounts(names, backupTables, dbCounts, now = Date.now()) {
  return names.map((table) => {
    const inBackup = backupTables[table].length;
    const rule = EXPECTED_AFTER_RESTORE[table];
    const expected = rule ? rule.count(backupTables[table], now) : inBackup;
    const restored = dbCounts[table];
    return { table, inBackup, expected, restored, same: expected === restored, ...(expected !== inBackup ? { reason: rule.reason } : {}) };
  });
}

/** 폴더에서 서버가 만든 백업 파일 이름 가운데 가장 새것의 경로 (없으면 null). */
export function findLatestBackup(dir) {
  const names = readdirSync(dir).filter((f) => backupFileKind(f)).sort(compareBackupNames);
  return names.length ? join(dir, names[names.length - 1]) : null;
}

// 오류 글에는 이미지 이름이나 줄의 값이 섞일 수 있어서 출력하지 않고, 오류 종류(상태 코드·오류 코드)만 쓴다.
const errorKind = (err) => [err?.status, typeof err?.code === 'string' ? err.code : null].filter(Boolean).join(' ') || err?.name || '오류';
const fail = (error, extra = {}) => ({ ok: false, error, includesMembers: null, tables: [], files: null, ...extra });
const countFiles = (uploadsDir) => ['media', 'profile'].reduce((n, kind) => {
  try { return n + readdirSync(join(uploadsDir, kind), { withFileTypes: true }).filter((e) => e.isFile()).length; } catch { return n; }
}, 0);

/**
 * 백업 파일 하나를 임시 폴더의 빈 DB 에 되돌려 본다. 던지지 않고 { ok, error?, includesMembers, tables, files } 를 돌려준다.
 * tmpRoot 는 임시 폴더를 만들 위치 (시험에서 바꾼다).
 */
export async function checkRestore(file, { tmpRoot = tmpdir(), now = Date.now() } = {}) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (err) { return fail(`백업 파일을 읽지 못했어요 (${err.code || '오류'})`); }
  let backup;
  try { backup = JSON.parse(text); } catch { return fail('백업 파일이 JSON 이 아니에요'); }
  text = null;

  const work = mkdtempSync(join(tmpRoot, 'sumbada-restore-check-'));
  let db = null;
  try {
    const uploadsDir = join(work, 'uploads');
    const backupsDir = join(work, 'backups');
    mkdirSync(join(uploadsDir, 'media'), { recursive: true });
    mkdirSync(join(uploadsDir, 'profile'), { recursive: true });
    mkdirSync(backupsDir);
    db = openDb(join(work, 'restore.db'));
    // 새 빈 DB 를 앱이 처음 켜질 때와 같게 시작한다. 관리자 초기 비밀번호는 이 실행에서만 쓰는 무작위 값이고 출력하지 않는다.
    const adminPasswords = Object.fromEntries(Object.keys(ADMIN_PASSWORD_ENV).map((u) => [u, `Rc${randomBytes(12).toString('hex')}`]));
    await seedIfEmpty(db, { adminPasswords });

    let result;
    try {
      result = restoreBackup(db, backup, { uploadsDir, backupsDir }, now);
    } catch (err) {
      return fail(`되돌리기가 거절됐어요 (${errorKind(err)})`);
    }
    const dbCounts = Object.fromEntries(result.restoredTables.map((t) => [t, db.prepare(`select count(*) c from ${t}`).get().c]));
    const tables = compareCounts(result.restoredTables, backup.tables, dbCounts, now);
    const inBackup = Object.keys(backup.files && typeof backup.files === 'object' ? backup.files : {}).filter((k) => FILE_KEY_RE.test(k)).length;
    const restored = countFiles(uploadsDir);
    const files = { inBackup, restored, same: inBackup === restored };
    // 되돌린 DB 의 표가 가리키는 이미지(media.filename, 회원 표를 되돌렸으면 users.photo_path)가 임시 uploads 에 모두 있는지 본다.
    // 백업의 files 에 빠진 이미지가 있어도 표시(filesSkipped·missingImages)가 없으면 개수는 같게 나오기 때문이다. 이름 규칙은 backup.js 의 것을 그대로 쓴다.
    const restoredTables = {
      media: db.prepare('select filename from media').all(),
      users: result.restoredTables.includes('users') ? db.prepare('select photo_path from users').all() : [],
    };
    const unrestoredImages = referencedImages(restoredTables, result.restoredTables.includes('users'), uploadsDir).filter(({ path }) => !existsSync(path)).length;
    // 백업이 이미지를 모두 뺀 채 만들어졌으면 (이미지 합계가 50MB 를 넘을 때) 0개=0개 로 '같음' 이 나와 버리므로 성공으로 끝내지 않는다.
    const filesSkipped = backup.filesSkipped === true;
    const missingImages = Array.isArray(backup.missingImages) ? backup.missingImages.length : 0;
    // 백업을 만들 때 담지 못한 이미지(missingImages)가 하나라도 있어도, 백업 안의 수와 되돌린 수는 같게 나오므로 성공으로 끝내지 않는다.
    const problem = filesSkipped
      ? '이 백업에는 이미지가 빠져 있어요 (이미지 합계가 50MB 를 넘어 모두 뺐어요). 업로드 폴더를 따로 보관해야 해요.'
      : missingImages > 0 ? `이 백업에는 담지 못한 이미지가 ${missingImages}개 있어요. 이 백업만으로는 그 이미지를 되살릴 수 없어요.`
        : unrestoredImages > 0 ? `되돌린 표가 가리키는 이미지 가운데 ${unrestoredImages}개가 이 백업에 없어 되살아나지 않았어요.` : undefined;
    return { ok: tables.every((t) => t.same) && files.same && !filesSkipped && missingImages === 0 && unrestoredImages === 0, includesMembers: result.restoredTables.includes('users'), tables, files, filesSkipped, missingImages, unrestoredImages, ...(problem ? { problem } : {}) };
  } catch (err) {
    return fail(`확인 중 오류가 났어요 (${errorKind(err)})`);
  } finally {
    try { db?.close(); } catch { /* 이미 닫힘 */ }
    rmSync(work, { recursive: true, force: true });
  }
}

/** 결과를 글로 만든다 (표 이름·줄 수·같음/다름·결과만). */
export function formatRestoreReport(r) {
  const lines = [];
  if (r.error) lines.push(`오류: ${r.error}`);
  const width = Math.max(0, ...r.tables.map((t) => t.table.length));
  for (const t of r.tables) lines.push(`${t.table.padEnd(width)}  백업 ${t.inBackup}줄 / 되돌림 ${t.restored}줄${t.expected !== undefined && t.expected !== t.inBackup ? ` (기대 ${t.expected}줄: ${t.reason})` : ''}  ${t.same ? '같음' : '다름'}`);
  if (r.files) lines.push(`이미지 파일  백업 ${r.files.inBackup}개 / 되돌림 ${r.files.restored}개  ${r.files.same ? '같음' : '다름'}`);
  if (r.problem) lines.push(`문제: ${r.problem}`);
  if (r.missingImages && r.filesSkipped) lines.push(`백업에 담지 못한 이미지(missingImages): ${r.missingImages}개`);
  if (r.tables.length) lines.push(`회원 정보 ${r.includesMembers ? '포함' : '없음'}`);
  lines.push(r.ok ? '결과: 성공 (임시 폴더는 지웠어요)' : '결과: 실패 (임시 폴더는 지웠어요)');
  return lines.join('\n');
}

// 직접 실행: node deploy/restore-check.mjs [백업 파일.json]
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let file = process.argv[2];
  if (!file) {
    const { loadConfig } = await import('../server/config.js');
    const dir = loadConfig().backupsDir;
    try { file = findLatestBackup(dir); } catch { file = null; }
    if (!file) {
      console.error('백업 파일을 찾지 못했어요 (BACKUPS_DIR 폴더). 파일 경로를 적어 주세요.');
      process.exit(1);
    }
    console.log(`확인할 백업: ${basename(file)}`);
  }
  const result = await checkRestore(file);
  console.log(formatRestoreReport(result));
  process.exit(result.ok ? 0 : 1);
}
