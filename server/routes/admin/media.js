// 미디어(이미지) 관리 API
import { Router } from 'express';
import { join } from 'node:path';
import { HttpError, int } from '../../lib/http.js';
import { requireAdmin } from '../../auth/middleware.js';
import { imageUploader } from '../../lib/upload.js';
import { addMedia, listMedia, mediaUsage, deleteMedia, updateMediaAlt, usedOnLiveSite } from '../../services/media.js';
import { can } from '../../auth/roles.js';
import { audit } from './index.js';

export function mediaRouter() {
  const r = Router();
  r.get('/media', requireAdmin('media.manage'), (req, res) => {
    const { db } = req.app.locals.ctx;
    res.json({ items: listMedia(db).map((m) => ({ ...m, usage: mediaUsage(db, m.url) })) });
  });
  r.post('/media', requireAdmin('media.manage'), (req, res, next) => {
    const { db, uploadsDir, now } = req.app.locals.ctx;
    imageUploader(join(uploadsDir, 'media')).single('file')(req, res, (err) => {
      if (err) return next(err.code === 'LIMIT_FILE_SIZE' ? new HttpError(400, 'invalid_file', '5MB 이하 이미지만 올릴 수 있어요.') : err);
      if (!req.file) return next(new HttpError(400, 'invalid_file', '이미지 파일을 골라 주세요.'));
      const media = addMedia(db, {
        filename: req.file.filename, originalName: req.file.originalname, mime: req.file.mimetype, size: req.file.size,
        alt: String(req.body?.alt || '').slice(0, 120), uploadedBy: req.admin.id,
      }, now());
      audit(req, 'media.upload', 'media', media.id, { name: media.originalName });
      res.status(201).json({ media });
    });
  });
  r.put('/media/:id', requireAdmin('media.manage'), (req, res) => {
    const id = int(req.params.id, { min: 1, field: 'id' });
    updateMediaAlt(req.app.locals.ctx.db, id, req.body?.alt ?? '');
    audit(req, 'media.update', 'media', id);
    res.json({ ok: true });
  });
  r.get('/media/:id/usage', requireAdmin('media.manage'), (req, res) => {
    const { db } = req.app.locals.ctx;
    const m = listMedia(db).find((x) => x.id === Number(req.params.id));
    if (!m) throw new HttpError(404, 'media_not_found', '이미지를 찾을 수 없어요.');
    res.json({ usage: mediaUsage(db, m.url) });
  });
  r.delete('/media/:id', requireAdmin('media.manage'), (req, res) => {
    const { db, uploadsDir } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    const item = listMedia(db).find((x) => x.id === id);
    if (item && req.query.force === '1' && usedOnLiveSite(db, item.url) && !can(req.admin.role, 'content.publish')) {
      throw new HttpError(403, 'publisher_required', '공개 중인 화면에 쓰이는 이미지는 승인자만 지울 수 있어요.');
    }
    try {
      deleteMedia(db, uploadsDir, id, req.query.force === '1');
    } catch (err) {
      if (err.code === 'in_use') return res.status(409).json({ error: 'in_use', message: err.message, usage: err.usage });
      throw err;
    }
    audit(req, 'media.delete', 'media', id, { force: req.query.force === '1' });
    res.json({ ok: true });
  });
  return r;
}
