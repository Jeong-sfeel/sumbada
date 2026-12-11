// 미디어(이미지) 보관함 — 업로드 기록·대체 텍스트·사용 위치·삭제
import { unlinkSync } from 'node:fs';
import { join, basename } from 'node:path';
import { HttpError, str } from '../lib/http.js';
import { getDraft, getPublished } from './cms.js';

const urlOf = (filename) => `/uploads/media/${filename}`;

function toMedia(row) {
  return { id: row.id, url: urlOf(row.filename), filename: row.filename, originalName: row.original_name, mime: row.mime, size: row.size, alt: row.alt, uploadedBy: row.uploaded_by, createdAt: row.created_at };
}

export function addMedia(db, { filename, originalName, mime, size, alt = '', uploadedBy = null }, now = Date.now()) {
  const r = db.prepare('insert into media(filename, original_name, mime, size, alt, uploaded_by, created_at) values (?,?,?,?,?,?,?)')
    .run(filename, String(originalName || filename).slice(0, 200), mime, size, String(alt || '').slice(0, 120), uploadedBy, now);
  return toMedia(db.prepare('select * from media where id=?').get(r.lastInsertRowid));
}

export function listMedia(db) {
  return db.prepare('select * from media order by id desc').all().map(toMedia);
}

export function updateMediaAlt(db, id, alt) {
  const a = str(alt, { max: 120, field: 'alt', optional: true });
  const r = db.prepare('update media set alt=? where id=?').run(a, Number(id));
  if (!r.changes) throw new HttpError(404, 'media_not_found', '이미지를 찾을 수 없어요.');
}

/** 이미지 주소가 쓰인 곳 (초안·게시본·게시글) */
export function mediaUsage(db, url) {
  const where = [];
  if (JSON.stringify(getDraft(db).doc).includes(url)) where.push('초안 홈페이지');
  if (JSON.stringify(getPublished(db).doc).includes(url)) where.push('게시된 홈페이지');
  for (const p of db.prepare('select id, title from posts where cover_image=? or body like ?').all(url, `%${url}%`)) where.push(`게시글 #${p.id} ${p.title}`);
  return where;
}

/** 공개 중인 화면(게시된 홈페이지·게시된 글)에 쓰이는지 */
export function usedOnLiveSite(db, url) {
  if (JSON.stringify(getPublished(db).doc).includes(url)) return true;
  return Boolean(db.prepare("select 1 from posts where status='published' and (cover_image=? or body like ?)").get(url, `%${url}%`));
}

export function deleteMedia(db, uploadsDir, id, force = false) {
  const row = db.prepare('select * from media where id=?').get(Number(id));
  if (!row) throw new HttpError(404, 'media_not_found', '이미지를 찾을 수 없어요.');
  const usage = mediaUsage(db, urlOf(row.filename));
  if (usage.length && !force) {
    const err = new HttpError(409, 'in_use', `사용 중인 이미지예요: ${usage.join(', ')}`);
    err.usage = usage;
    throw err;
  }
  try { unlinkSync(join(uploadsDir, 'media', basename(row.filename))); } catch { /* 파일이 이미 없음 */ }
  db.prepare('delete from media where id=?').run(row.id);
  return { usage };
}
