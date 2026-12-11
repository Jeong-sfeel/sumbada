// 설정·관리자 계정·감사 로그·백업·통계 API
import { Router } from 'express';
import multer from 'multer';
import { randomBytes } from 'node:crypto';
import { readdirSync, statSync, unlinkSync } from 'node:fs';
import { join, basename } from 'node:path';
import { HttpError, int, str, oneOf, ah } from '../../lib/http.js';
import { requireAdmin } from '../../auth/middleware.js';
import { can, ROLES } from '../../auth/roles.js';
import { hashPassword } from '../../auth/password.js';
import { getAllSettings, setSetting, DEFAULT_SETTINGS } from '../../services/settings.js';
import { queryAudit } from '../../services/audit.js';
import { buildBackup, restoreBackup, dbSnapshotPath } from '../../services/backup.js';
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
    const { db } = req.app.locals.ctx;
    const patch = req.body || {};
    const merged = { ...getAllSettings(db), ...patch };
    if (merged.birth_year_min > merged.birth_year_max) throw new HttpError(400, 'invalid_setting', '출생연도 범위가 올바르지 않아요.');
    for (const [k, v] of Object.entries(patch)) {
      if (!(k in DEFAULT_SETTINGS)) throw new HttpError(400, 'invalid_setting', `알 수 없는 설정: ${k}`);
      setSetting(db, k, v);
    }
    audit(req, 'settings.update', 'settings', null, patch);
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
    const id = db.prepare('insert into admins(username, display_name, password_hash, role, must_change_pw, created_at) values (?,?,?,?,1,?)')
      .run(username, displayName, await hashPassword(pw), role, now()).lastInsertRowid;
    audit(req, 'admin.create', 'admin', Number(id), { username, role });
    res.status(201).json({ admin: adminView(db.prepare('select * from admins where id=?').get(id)), tempPassword: pw });
  }));
  r.put('/admins/:id', requireAdmin('admins.manage'), (req, res) => {
    const { db } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    const target = db.prepare('select * from admins where id=?').get(id);
    if (!target) throw new HttpError(404, 'admin_not_found', '관리자를 찾을 수 없어요.');
    const role = oneOf(req.body?.role ?? target.role, ROLES, 'role');
    const displayName = str(req.body?.displayName ?? target.display_name, { min: 1, max: 20, field: 'displayName' });
    if (target.role === 'owner' && role !== 'owner' && db.prepare("select count(*) c from admins where role='owner'").get().c <= 1) {
      throw new HttpError(409, 'last_owner', '최고관리자는 최소 한 명 있어야 해요.');
    }
    db.prepare('update admins set role=?, display_name=? where id=?').run(role, displayName, id);
    audit(req, 'admin.update', 'admin', id, { role });
    res.json({ admin: adminView(db.prepare('select * from admins where id=?').get(id)) });
  });
  r.post('/admins/:id/reset-password', requireAdmin('admins.manage'), ah(async (req, res) => {
    const { db } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    const pw = tempPassword();
    if (!db.prepare('update admins set password_hash=?, must_change_pw=1, failed_count=0, locked_until=null where id=?').run(await hashPassword(pw), id).changes) {
      throw new HttpError(404, 'admin_not_found', '관리자를 찾을 수 없어요.');
    }
    db.prepare('delete from admin_sessions where admin_id=?').run(id);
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
    res.json(queryAudit(req.app.locals.ctx.db, { q: String(q.q || '').slice(0, 50), actorId: q.actor || null, action: q.action || '', page: q.page }));
  });

  // ----- 백업 -----
  r.get('/backup', requireAdmin('backup.download'), (req, res) => {
    const { db, uploadsDir, now } = req.app.locals.ctx;
    const includeMembers = req.query.members === '1';
    if (includeMembers && !can(req.admin.role, 'backup.full')) throw new HttpError(403, 'forbidden', '회원 정보가 포함된 백업은 최고관리자만 받을 수 있어요.');
    const data = buildBackup(db, { includeMembers, uploadsDir }, now());
    audit(req, 'backup.download', 'backup', null, { includeMembers });
    res.set('Content-Disposition', `attachment; filename="sumbada-backup-${stamp(now())}.json"`).type('application/json').send(JSON.stringify(data));
  });
  r.get('/backup/db', requireAdmin('backup.full'), (req, res) => {
    const { db, backupsDir, now } = req.app.locals.ctx;
    const file = dbSnapshotPath(db, backupsDir, now());
    audit(req, 'backup.download_db', 'backup');
    res.download(file, `sumbada-db-${stamp(now())}.db`, () => { try { unlinkSync(file); } catch { /* 이미 지움 */ } });
  });
  r.get('/backup/files', requireAdmin('backup.download'), (req, res) => {
    const { backupsDir } = req.app.locals.ctx;
    const items = readdirSync(backupsDir).filter((f) => f.endsWith('.json')).sort().reverse()
      .map((f) => ({ name: f, size: statSync(join(backupsDir, f)).size, kind: f.startsWith('pre-restore-') ? '복원 직전' : '자동' }));
    res.json({ items });
  });
  r.get('/backup/files/:name', requireAdmin('backup.full'), (req, res) => {
    const name = basename(String(req.params.name));
    if (!/^(auto|pre-restore)-[0-9-]+\.json$/.test(name)) throw new HttpError(400, 'invalid_name', '백업 파일 이름이 올바르지 않아요.');
    res.download(join(req.app.locals.ctx.backupsDir, name), name);
  });
  r.post('/backup/restore', requireAdmin('backup.restore'), restoreUpload.single('file'), (req, res) => {
    const { db, uploadsDir, backupsDir, now } = req.app.locals.ctx;
    if (!req.file) throw new HttpError(400, 'invalid_backup', '백업 파일을 골라 주세요.');
    let data;
    try { data = JSON.parse(req.file.buffer.toString('utf8')); } catch { throw new HttpError(400, 'invalid_backup', 'JSON 백업 파일이 아니에요.'); }
    const result = restoreBackup(db, data, { uploadsDir, backupsDir }, now());
    audit(req, 'backup.restore', 'backup', null, { tables: result.restoredTables, preRestore: basename(result.preRestoreFile) });
    res.json({ ok: true, restoredTables: result.restoredTables, preRestoreFile: basename(result.preRestoreFile) });
  });

  // ----- 통계 -----
  r.get('/stats', requireAdmin('stats.view'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const recent = can(req.admin.role, 'audit.view') ? queryAudit(db, { pageSize: 6 }).items : [];
    res.json({ ...getStats(db, now()), recentAudit: recent });
  });

  return r;
}
