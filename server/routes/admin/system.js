// 설정·관리자 계정·감사 로그·백업·통계 API
import { Router } from 'express';
import multer from 'multer';
import { randomBytes } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { HttpError, int, str, oneOf, ah, cutChars } from '../../lib/http.js';
import { requireAdmin, recheckAdmin, recheckAdminOf } from '../../auth/middleware.js';
import { discardFile } from '../../lib/upload.js';
import { can, ROLES } from '../../auth/roles.js';
import { hashPassword } from '../../auth/password.js';
import { getAllSettings, getSetting, setSetting, validateSettingsPatch, assertSettingsSeen } from '../../services/settings.js';
import { enforceFeeOffRule } from '../../services/connections.js';
import { queryAudit } from '../../services/audit.js';
import { effectiveVerifyMode, deletePendingVerifications, clearPendingPlainCodes } from '../../services/verification.js';
import { tx } from '../../db.js';
import { buildBackup, restoreBackup, dbSnapshotPath, backupFileKind, compareBackupNames } from '../../services/backup.js';
import { getStats } from '../../services/stats.js';
import { adminView } from './auth.js';
import { audit } from './index.js';

const stamp = (now) => new Date(now + 9 * 3600000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const tempPassword = () => `${randomBytes(9).toString('base64url')}7a`;
const restoreUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 200 * 1024 * 1024, files: 1 } });

export function systemRouter() {
  const r = Router();

  // ----- 설정 -----
  r.get('/settings', requireAdmin('settings.manage'), (req, res) => res.json({ settings: getAllSettings(req.app.locals.ctx.db) }));
  r.put('/settings', requireAdmin('settings.manage'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    // base: 화면이 읽어 온 값 가운데 이번에 보내는 키들의 값. 설정 키가 아니므로 검사·저장 전에 뗀다.
    const { base, ...patch } = req.body || {};
    // 읽기·검사·비교·저장은 한 트랜잭션이다. 저장하기 전에 모든 키를 검사한다: 하나라도 틀리면 아무것도 저장하지 않고 400 (일부만 저장되는 일이 없다).
    // 그다음 화면이 읽어 온 값(base)이 서버의 지금 값과 같은지 본다 (없으면 400 base_required, 다르면 409 settings_changed).
    // 저장과 '이전 방식으로 받은 코드·토큰 삭제'도 같은 트랜잭션이다. 실제로 적용되는 인증 방식('데모'는 데모 모드를 끄면 '관리자 확인'이 된다)이 바뀔 때만 지운다.
    // 저장한 뒤 연결 요금이 꺼져 있으면 같은 트랜잭션에서 연결 전인 줄을 모두 연다 (enforceFeeOffRule, 장부 줄 없음).
    // 감사 기록의 opened (연 줄 수) 는 이번 저장이 요금을 켬 → 끔으로 바꿨거나 연 줄이 있을 때만 붙인다.
    let modeChanged = false;
    let opened = null;
    tx(db, () => {
      const current = getAllSettings(db);
      validateSettingsPatch(patch, current);
      assertSettingsSeen(current, patch, base);
      const modeBefore = effectiveVerifyMode(db);
      for (const [k, v] of Object.entries(patch)) setSetting(db, k, v);
      modeChanged = effectiveVerifyMode(db) !== modeBefore;
      if (modeChanged) deletePendingVerifications(db);
      const n = enforceFeeOffRule(db, now());
      if (n > 0 || (current.connection_fee_enabled === true && getSetting(db, 'connection_fee_enabled') === false)) opened = n;
    });
    // 메모리의 평문 코드는 확정된 뒤에 비운다 (취소됐는데 비우지 않도록).
    if (modeChanged) clearPendingPlainCodes();
    audit(req, 'settings.update', 'settings', null, opened === null ? patch : { ...patch, opened });
    res.json({ settings: getAllSettings(db) });
  });

  // ----- 관리자 계정 -----
  r.get('/admins', requireAdmin('admins.manage'), (req, res) => {
    const rows = req.app.locals.ctx.db.prepare('select * from admins order by id').all();
    res.json({ items: rows.map((a) => ({ ...adminView(a), mustChangePassword: Boolean(a.must_change_pw), locked: Boolean(a.locked_until && a.locked_until > Date.now()), lastLoginAt: a.last_login_at })) });
  });
  r.post('/admins', requireAdmin('admins.manage'), ah(async (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const username = String(req.body?.username || '').trim();
    if (!/^[a-z0-9_]{3,20}$/.test(username)) throw new HttpError(400, 'invalid_username', '아이디는 영문 소문자·숫자·_ 3~20자예요.');
    if (db.prepare('select 1 from admins where username=?').get(username)) throw new HttpError(409, 'username_taken', '이미 있는 아이디예요.');
    const displayName = str(req.body?.displayName, { min: 1, max: 20, field: 'displayName' });
    const role = oneOf(req.body?.role, ROLES, 'role');
    const pw = tempPassword();
    const hash = await hashPassword(pw);
    recheckAdminOf(req); // 해시를 기다린 뒤, 쓰기 바로 앞: 역할이 낮아졌거나 세션이 끊겼으면 만들지 않는다
    const id = db.prepare('insert into admins(username, display_name, password_hash, role, must_change_pw, created_at) values (?,?,?,?,1,?)')
      .run(username, displayName, hash, role, now()).lastInsertRowid;
    audit(req, 'admin.create', 'admin', Number(id), { username, role });
    res.status(201).json({ admin: adminView(db.prepare('select * from admins where id=?').get(id)), tempPassword: pw });
  }));
  r.put('/admins/:id', requireAdmin('admins.manage'), (req, res) => {
    const { db } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    // 보낸 칸만 고친다 (role 만 오면 이름은 건드리지 않는다). 값 검사는 읽기 전에, 읽기·확인·쓰기는 한 트랜잭션이다.
    const sets = {};
    // 역할을 바꿀 때는 화면이 읽어 온 역할(baseRole)을 함께 받는다: 없으면 400 base_required, 지금 역할과 다르면 409 admin_changed.
    let baseRole;
    if (req.body?.role !== undefined) {
      sets.role = oneOf(req.body.role, ROLES, 'role');
      baseRole = req.body?.baseRole;
      if (typeof baseRole !== 'string') throw new HttpError(400, 'base_required', '화면을 새로 고친 뒤 다시 저장해 주세요.');
    }
    if (req.body?.displayName !== undefined) sets.display_name = str(req.body.displayName, { min: 1, max: 20, field: 'displayName' });
    const admin = tx(db, () => {
      const target = db.prepare('select * from admins where id=?').get(id);
      if (!target) throw new HttpError(404, 'admin_not_found', '관리자를 찾을 수 없어요.');
      if (sets.role !== undefined && target.role !== baseRole) throw new HttpError(409, 'admin_changed', '그 사이 다른 곳에서 이 관리자의 역할이 바뀌었어요. 다시 확인해 주세요.');
      if (sets.role !== undefined && target.role === 'owner' && sets.role !== 'owner' && db.prepare("select count(*) c from admins where role='owner'").get().c <= 1) {
        throw new HttpError(409, 'last_owner', '최고관리자는 최소 한 명 있어야 해요.');
      }
      const keys = Object.keys(sets);
      if (keys.length) db.prepare(`update admins set ${keys.map((k) => `${k}=?`).join(', ')} where id=?`).run(...keys.map((k) => sets[k]), id);
      return db.prepare('select * from admins where id=?').get(id);
    });
    audit(req, 'admin.update', 'admin', id, { role: admin.role });
    res.json({ admin: adminView(admin) });
  });
  r.post('/admins/:id/reset-password', requireAdmin('admins.manage'), ah(async (req, res) => {
    const { db } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    const pw = tempPassword();
    const hash = await hashPassword(pw); // 해시는 트랜잭션 앞에서 미리 만든다 (트랜잭션 안에는 await 를 두지 않는다)
    recheckAdminOf(req); // 해시를 기다린 뒤, 쓰기 바로 앞에서 로그인·권한 전체를 다시 검사한다 (이 뒤 tx 까지 기다림 없음)
    // 비밀번호를 바꾸는 문장과 그 계정의 세션을 모두 끊는 문장은 한 번에 확정한다.
    tx(db, () => {
      if (!db.prepare('update admins set password_hash=?, must_change_pw=1, failed_count=0, locked_until=null where id=?').run(hash, id).changes) {
        throw new HttpError(404, 'admin_not_found', '관리자를 찾을 수 없어요.');
      }
      db.prepare('delete from admin_sessions where admin_id=?').run(id);
    });
    audit(req, 'admin.reset_password', 'admin', id);
    res.json({ tempPassword: pw });
  }));
  r.post('/admins/:id/unlock', requireAdmin('admins.manage'), (req, res) => {
    const id = int(req.params.id, { min: 1, field: 'id' });
    req.app.locals.ctx.db.prepare('update admins set failed_count=0, locked_until=null where id=?').run(id);
    audit(req, 'admin.unlock', 'admin', id);
    res.json({ ok: true });
  });

  // ----- 감사 로그 -----
  r.get('/audit', requireAdmin('audit.view'), (req, res) => {
    const q = req.query;
    res.json(queryAudit(req.app.locals.ctx.db, { q: cutChars(q.q || '', 50), actorId: q.actor || null, action: q.action || '', page: q.page }));
  });

  // ----- 백업 -----
  r.get('/backup', requireAdmin('backup.download'), (req, res) => {
    const { db, uploadsDir, now } = req.app.locals.ctx;
    const includeMembers = req.query.members === '1';
    if (includeMembers && !can(req.admin.role, 'backup.full')) throw new HttpError(403, 'forbidden', '회원 정보가 포함된 백업은 최고관리자만 받을 수 있어요.');
    const data = buildBackup(db, { includeMembers, uploadsDir }, now());
    // missingImages(파일이 없거나 이름이 맞지 않아 담지 못한 이미지, 되돌리기가 거절할 이름·사진 경로)가 있으면 그 개수를 기록에 남긴다 (이름은 내려받은 파일의 missingImages 와 서버 로그에 있다).
    audit(req, 'backup.download', 'backup', null, { includeMembers, ...(data.missingImages?.length ? { missingImages: data.missingImages.length } : {}), ...(data.filesSkipped ? { filesSkipped: true } : {}) });
    res.set('Content-Disposition', `attachment; filename="sumbada-backup-${stamp(now())}.json"`).type('application/json').send(JSON.stringify(data));
  });
  r.get('/backup/db', requireAdmin('backup.full'), (req, res) => {
    const { db, backupsDir, now } = req.app.locals.ctx;
    const file = dbSnapshotPath(db, backupsDir, now());
    audit(req, 'backup.download_db', 'backup');
    res.download(file, `sumbada-db-${stamp(now())}.db`, () => { discardFile(file, '백업 내려받기 임시 파일'); });
  });
  r.get('/backup/files', requireAdmin('backup.download'), (req, res) => {
    const { backupsDir } = req.app.locals.ctx;
    const items = readdirSync(backupsDir).filter((f) => backupFileKind(f)).sort(compareBackupNames).reverse()
      .map((f) => ({ name: f, size: statSync(join(backupsDir, f)).size, kind: backupFileKind(f) }));
    res.json({ items });
  });
  r.get('/backup/files/:name', requireAdmin('backup.full'), (req, res) => {
    const name = basename(String(req.params.name));
    if (!backupFileKind(name)) throw new HttpError(400, 'invalid_name', '백업 파일 이름이 올바르지 않아요.');
    res.download(join(req.app.locals.ctx.backupsDir, name), name);
  });
  r.post('/backup/restore', requireAdmin('backup.restore'), restoreUpload.single('file'), recheckAdmin, (req, res) => { // recheckAdmin: 파일을 받은 뒤, 되돌리기 바로 앞에서 로그인·권한 전체를 다시 검사 (되돌리기는 이 뒤 확정까지 기다림이 없다)
    const { db, uploadsDir, backupsDir, now } = req.app.locals.ctx;
    if (!req.file) throw new HttpError(400, 'invalid_backup', '백업 파일을 골라 주세요.');
    let data;
    try { data = JSON.parse(req.file.buffer.toString('utf8')); } catch { throw new HttpError(400, 'invalid_backup', 'JSON 백업 파일이 아니에요.'); }
    const result = restoreBackup(db, data, { uploadsDir, backupsDir }, now());
    audit(req, 'backup.restore', 'backup', null, { tables: result.restoredTables, preRestore: basename(result.preRestoreFile), ...(result.preRestoreFilesSkipped ? { preRestoreFilesSkipped: true } : {}), ...(result.opened > 0 ? { opened: result.opened } : {}) });
    res.json({ ok: true, restoredTables: result.restoredTables, preRestoreFile: basename(result.preRestoreFile), opened: result.opened });
  });

  // ----- 통계 -----
  r.get('/stats', requireAdmin('stats.view'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const recent = can(req.admin.role, 'audit.view') ? queryAudit(db, { pageSize: 6 }).items : [];
    res.json({ ...getStats(db, now()), recentAudit: recent });
  });

  return r;
}
