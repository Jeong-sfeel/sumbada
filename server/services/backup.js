// 백업·복원
// - 관리자 계정·세션·인증번호는 JSON 백업에는 넣지 않습니다. DB 스냅샷(.db)은 DB 전체 복사라 모두 들어 있습니다.
// - 복원 직전에는 항상 현재 상태를 backups/ 에 자동 저장합니다.
import { readdirSync, readFileSync, writeFileSync, statSync, unlinkSync, mkdirSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { HttpError } from '../lib/http.js';
import { j, pj } from '../db.js';
import { validateDoc } from './cms.js';
import { purgeOldInquiries } from './inquiries.js';

const IMAGE_EXT = /\.(jpe?g|png|webp|gif)$/i;

export const CONTENT_TABLES = ['content_draft', 'content_versions', 'site_state', 'venues', 'app_settings', 'media', 'posts', 'post_revisions'];
// 부모 → 자식 순서 (넣을 때 이 순서, 지울 때 반대 순서)
export const MEMBER_TABLES = ['users', 'pref_weights', 'interview_messages', 'learning_events', 'decisions', 'daily_picks', 'matches', 'messages',
  'appointments', 'feedback', 'reports', 'blocks', 'inquiries', 'demo_queue'];
const MAX_FILE_BYTES = 50 * 1024 * 1024;

function stamp(now) {
  return new Date(now + 9 * 3600000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15); // KST YYYYMMDD-HHmmss
}

function listFiles(dir, prefix) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f !== '.gitkeep' && !f.startsWith('.')).map((f) => ({ key: `${prefix}/${f}`, path: join(dir, f) }));
}

export function buildBackup(db, { includeMembers = false, uploadsDir }, now = Date.now()) {
  const names = includeMembers ? [...CONTENT_TABLES, ...MEMBER_TABLES] : CONTENT_TABLES;
  const tables = {};
  for (const t of names) tables[t] = db.prepare(`select * from ${t}`).all();
  const candidates = [...listFiles(join(uploadsDir, 'media'), 'media'), ...(includeMembers ? listFiles(join(uploadsDir, 'profile'), 'profile') : [])];
  const total = candidates.reduce((s, f) => s + statSync(f.path).size, 0);
  const files = {};
  let filesSkipped = false;
  if (total <= MAX_FILE_BYTES) for (const f of candidates) files[f.key] = readFileSync(f.path).toString('base64');
  else filesSkipped = true;
  return { format: 'sumbada-backup', version: 1, createdAt: now, includesMembers: includeMembers, tables, files, filesSkipped };
}

function columnsOf(db, table) {
  return new Set(db.prepare(`pragma table_info(${table})`).all().map((c) => c.name));
}

export function restoreBackup(db, backup, { uploadsDir, backupsDir }, now = Date.now()) {
  if (!backup || backup.format !== 'sumbada-backup' || backup.version !== 1 || typeof backup.tables !== 'object') {
    throw new HttpError(400, 'invalid_backup', '썸바다 백업 파일이 아니에요.');
  }
  const order = [...CONTENT_TABLES, ...MEMBER_TABLES].filter((t) => Array.isArray(backup.tables[t]));
  if (!order.length) throw new HttpError(400, 'invalid_backup', '복원할 내용이 없어요.');
  const preRestoreFile = autoBackup(db, backupsDir, now, Infinity, uploadsDir, 'pre-restore');

  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN');
    try {
      for (const t of [...order].reverse()) db.prepare(`delete from ${t}`).run();
      for (const t of order) {
        const cols = columnsOf(db, t);
        for (const row of backup.tables[t]) {
          const keys = Object.keys(row).filter((k) => cols.has(k));
          if (!keys.length) continue;
          db.prepare(`insert into ${t}(${keys.join(',')}) values (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
        }
      }
      // 복원 후에도 홈페이지가 열리는지 확인한 다음에만 확정합니다.
      const pub = db.prepare("select value from site_state where key='published_version'").get();
      const ver = pub && db.prepare('select doc from content_versions where version_no=?').get(Number(pub.value));
      const draft = db.prepare('select doc from content_draft where id=1').get();
      if (!ver || !draft) throw new Error('게시된 홈페이지나 초안이 없는 백업이에요');
      validateDoc(pj(ver.doc, null));
      validateDoc(pj(draft.doc, null));
      if (order.includes('users')) {
        // 회원을 바꿔 넣었으면 예전 로그인·인증번호는 다른 사람을 가리킬 수 있어서 모두 지웁니다.
        db.prepare('delete from user_sessions').run();
        db.prepare('delete from verifications').run();
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw new HttpError(400, 'invalid_backup', `복원하지 못했어요: ${err.message}`);
    }
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }

  // 파일: media/ 와 profile/ 바로 아래만 허용 (경로 조작 방지)
  for (const [key, b64] of Object.entries(backup.files || {})) {
    const m = /^(media|profile)\/([A-Za-z0-9._-]+)$/.exec(key);
    if (!m || m[2].startsWith('.') || !IMAGE_EXT.test(m[2])) continue;
    const dir = join(uploadsDir, m[1]);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, basename(m[2])), Buffer.from(String(b64), 'base64'));
  }
  // 회원 포함 백업을 되돌리면 이미 지운 오래된 문의가 다시 들어올 수 있어서, 바로 한 번 정리합니다 (다음 정리는 최대 24시간 뒤).
  if (order.includes('inquiries')) {
    try { purgeOldInquiries(db, now); } catch (err) { console.error('[문의 정리 실패]', err.message); }
  }
  return { restoredTables: order, preRestoreFile };
}

/** 회원 포함 JSON 백업을 backups/ 에 파일로 남기고, 같은 종류는 최근 keep 개만 둡니다. */
export function autoBackup(db, backupsDir, now = Date.now(), keep = 14, uploadsDir = null, prefix = 'auto') {
  mkdirSync(backupsDir, { recursive: true });
  const data = buildBackup(db, { includeMembers: true, uploadsDir: uploadsDir || join(backupsDir, '__none__') }, now);
  const file = join(backupsDir, `${prefix}-${stamp(now)}.json`);
  writeFileSync(file, j(data));
  if (Number.isFinite(keep)) {
    const mine = readdirSync(backupsDir).filter((f) => f.startsWith(`${prefix}-`) && f.endsWith('.json')).sort();
    for (const old of mine.slice(0, Math.max(0, mine.length - keep))) unlinkSync(join(backupsDir, old));
  }
  return file;
}

/** 지금 DB 를 하나의 SQLite 파일로 복사해 경로를 돌려줍니다. */
export function dbSnapshotPath(db, dir, now = Date.now()) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `snapshot-${stamp(now)}-${process.pid}.db`);
  if (existsSync(file)) unlinkSync(file);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  return file;
}
