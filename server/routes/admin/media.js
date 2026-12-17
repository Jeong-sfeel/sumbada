// 미디어(이미지) 관리 API
import { Router } from 'express';
import { join } from 'node:path';
import { HttpError, int } from '../../lib/http.js';
import { tx } from '../../db.js';
import { requireAdmin, recheckAdminOf } from '../../auth/middleware.js';
import { imageUploader, discardFile } from '../../lib/upload.js';
import { addMedia, listMedia, mediaUsageMaybe, usageIndex, usageState, deleteMediaRow, removeMediaFile, updateMediaAlt, UNCERTAIN_NOTE } from '../../services/media.js';
import { can } from '../../auth/roles.js';
import { audit } from './index.js';

export function mediaRouter() {
  const r = Router();
  r.get('/media', requireAdmin('media.manage'), (req, res) => {
    const { db } = req.app.locals.ctx;
    // 문서·글은 한 번만 읽어 정리하고 이미지마다 같은 훑을 거리를 쓴다. usage = 확실히 쓰이는 곳, usageMaybe = 규칙에 맞지 않는 옛 이미지 주소가 있어 어떤 이미지를 쓰는지 알 수 없는 곳 (모든 이미지에 같다).
    const index = usageIndex(db);
    // usageToken = 그 순간의 사용 위치·모르는 모양·공개 중 여부를 묶은 확인값. 강제 삭제 때 화면이 그대로 되돌려 보낸다.
    const items = listMedia(db).map((m) => { const { usage, usageMaybe, usageToken } = usageState(db, m.url, index); return { ...m, usage, usageMaybe, usageToken }; });
    res.json({ items, usageNote: mediaUsageMaybe(db, index).length ? UNCERTAIN_NOTE : null });
  });
  r.post('/media', requireAdmin('media.manage'), (req, res, next) => {
    const { db, uploadsDir, now } = req.app.locals.ctx;
    imageUploader(join(uploadsDir, 'media')).single('file')(req, res, (err) => {
      if (err) return next(err.code === 'LIMIT_FILE_SIZE' ? new HttpError(400, 'invalid_file', '5MB 이하 이미지만 올릴 수 있어요.') : err);
      if (!req.file) return next(new HttpError(400, 'invalid_file', '이미지 파일을 골라 주세요.'));
      // 파일을 받는 동안 되돌리기가 확정되거나 이 관리자의 역할·세션이 바뀌었을 수 있다: 쓰기 바로 앞에서 다시 검사하고, 거절되면 이미 디스크에 쓴 파일을 지운다.
      // 아래 addMedia 까지 기다림이 없다.
      let media;
      try {
        recheckAdminOf(req); // 로그인·권한 전체를 같은 함수로 다시 (역할이 낮아졌거나 세션이 끊겼으면 같은 코드로 거절)
        media = addMedia(db, {
          filename: req.file.filename, originalName: req.file.originalname, mime: req.file.mimetype, size: req.file.size,
          alt: String(req.body?.alt || ''), uploadedBy: req.admin.id, // 자르기는 addMedia 가 글자 단위로 한다
        }, now());
      } catch (e) {
        discardFile(join(uploadsDir, 'media', req.file.filename), '이미지 올리기 거절'); // 실패하면 로그만 남기고 응답은 원래 거절 그대로
        return next(e);
      }
      audit(req, 'media.upload', 'media', media.id, { name: media.originalName });
      res.status(201).json({ media });
    });
  });
  r.put('/media/:id', requireAdmin('media.manage'), (req, res) => {
    const id = int(req.params.id, { min: 1, field: 'id' });
    // 화면이 읽어 온 대체 텍스트(baseAlt, 빈 글자도 값이다)를 함께 받는다: 없으면 400, 지금 글과 다르면 409 media_changed (다른 관리자가 먼저 고친 글을 덮지 않는다).
    const baseAlt = req.body?.baseAlt;
    if (typeof baseAlt !== 'string') throw new HttpError(400, 'base_required', '화면을 새로 고친 뒤 다시 저장해 주세요.');
    const alt = updateMediaAlt(req.app.locals.ctx.db, id, req.body?.alt ?? '', baseAlt);
    audit(req, 'media.update', 'media', id);
    res.json({ ok: true, alt }); // 저장된 글: 화면은 이 값을 다음 저장의 기준값(baseAlt)으로 쓴다
  });
  r.get('/media/:id/usage', requireAdmin('media.manage'), (req, res) => {
    const { db } = req.app.locals.ctx;
    const m = listMedia(db).find((x) => x.id === Number(req.params.id));
    if (!m) throw new HttpError(404, 'media_not_found', '이미지를 찾을 수 없어요.');
    const index = usageIndex(db);
    const { usage, usageMaybe, usageNote, usageToken } = usageState(db, m.url, index);
    res.json({ usage, usageMaybe, usageNote, usageToken });
  });
  r.delete('/media/:id', requireAdmin('media.manage'), (req, res) => {
    const { db, uploadsDir } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    const force = req.query.force === '1';
    // 강제 삭제는 화면이 경고를 띄운 순간의 사용 위치 확인값(usageToken)을 함께 보낸다. 없으면 받지 않는다.
    const seen = typeof req.query.usageToken === 'string' ? req.query.usageToken : '';
    if (force && !seen) throw new HttpError(400, 'usage_token_required', '강제로 지우려면 화면이 본 사용 위치 확인값(usageToken)이 필요해요. 화면을 새로 고쳐 다시 시도해 주세요.');
    let file;
    try {
      // 읽기·확인값 비교·승인자 확인·줄 삭제를 한 거래로 한다 (그 사이 쓰임이 바뀌는 틈이 없다). 순서: 확인값(409) → 승인자(403). 파일은 이 거래가 확정된 뒤에 지운다.
      file = tx(db, () => {
        const item = listMedia(db).find((x) => x.id === id);
        if (item && force) {
          const now = usageState(db, item.url);
          if (now.usageToken !== seen) {
            const err = new HttpError(409, 'usage_changed', '그 사이 이 이미지를 쓰는 곳이 바뀌었어요. 다시 확인해 주세요.');
            err.fresh = now;
            throw err;
          }
          if (now.live && !can(req.admin.role, 'content.publish')) {
            throw new HttpError(403, 'publisher_required', '공개 중인 화면에 쓰이는 이미지는 승인자만 지울 수 있어요.');
          }
        }
        return deleteMediaRow(db, id, force).file;
      });
    } catch (err) {
      if (err.code === 'in_use') return res.status(409).json({ error: 'in_use', message: err.message, usage: err.usage, usageMaybe: err.usageMaybe, note: err.usageNote, usageNote: err.usageNote, usageToken: err.usageToken });
      if (err.code === 'usage_changed') {
        const { usage, usageMaybe, usageNote, usageToken } = err.fresh;
        return res.status(409).json({ error: 'usage_changed', message: err.message, usage, usageMaybe, usageNote, usageToken });
      }
      throw err;
    }
    removeMediaFile(uploadsDir, file); // 줄 삭제가 확정된 뒤: 확정이 실패했으면 여기까지 오지 않아 파일은 그대로다
    audit(req, 'media.delete', 'media', id, { force });
    res.json({ ok: true });
  });
  return r;
}
