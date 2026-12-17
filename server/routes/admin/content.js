// 홈페이지 편집·승인·버전 API
import { Router } from 'express';
import { HttpError, int } from '../../lib/http.js';
import { requireAdmin } from '../../auth/middleware.js';
import {
  getDraft, getPublished, getVersion, saveDraft, requestApproval, cancelRequest, approve, reject, listVersions,
  loadVersionToDraft, restoreVersion, diffDocs, requireBase, requireRequestHash,
} from '../../services/cms.js';
import { audit } from './index.js';

const nameOf = (db, id) => (id ? db.prepare('select display_name from admins where id=?').get(id)?.display_name || null : null);

export function contentRouter() {
  const r = Router();

  r.get('/content', requireAdmin('content.edit'), (req, res) => {
    const { db } = req.app.locals.ctx;
    const draft = getDraft(db);
    const published = getPublished(db);
    res.json({
      draft: { ...draft, updatedByName: nameOf(db, draft.updatedBy), requestedByName: nameOf(db, draft.requestedBy) },
      published,
      diff: diffDocs(published.doc, draft.doc),
    });
  });

  r.put('/content/draft', requireAdmin('content.edit'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const base = requireBase(req.body?.baseUpdatedAt); // 값 없이 덮어쓰지 않는다 (400 base_required)
    const before = getDraft(db).doc;
    const doc = saveDraft(db, req.admin.id, req.body?.doc, now(), base);
    audit(req, 'content.save', 'content', 'draft', { paths: diffDocs(before, doc).slice(0, 30) });
    res.json({ ok: true, doc, diff: diffDocs(getPublished(db).doc, doc), updatedAt: getDraft(db).updatedAt });
  });

  r.post('/content/request', requireAdmin('content.request'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const base = requireBase(req.body?.baseUpdatedAt); // 승인 화면이 본 초안의 수정 시각 (없으면 400, 지금 초안과 다르면 409)
    const { requestHash } = requestApproval(db, req.admin.id, req.body?.memo || '', now(), base);
    audit(req, 'content.request', 'content', 'draft', { memo: req.body?.memo || '' });
    res.json({ ok: true, requestHash });
  });

  r.post('/content/cancel', requireAdmin('content.request'), (req, res) => {
    const requestHash = requireRequestHash(req.body?.requestHash); // 화면이 본 요청의 확인값 (없으면 400, 지금 요청과 다르면 409)
    const { db, now } = req.app.locals.ctx;
    cancelRequest(db, req.admin, requestHash, now());
    audit(req, 'content.cancel', 'content', 'draft');
    res.json({ ok: true });
  });

  r.post('/content/approve', requireAdmin('content.publish'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const requestHash = requireRequestHash(req.body?.requestHash); // 승인자가 화면에서 본 요청의 확인값 (없으면 400, 지금 요청과 다르면 409)
    const { version } = approve(db, req.admin, req.body?.memo || '', now(), requestHash);
    audit(req, 'content.approve', 'content', version, { memo: req.body?.memo || '' });
    res.json({ ok: true, version });
  });

  r.post('/content/reject', requireAdmin('content.publish'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const requestHash = requireRequestHash(req.body?.requestHash);
    reject(db, req.admin, req.body?.comment, now(), requestHash);
    audit(req, 'content.reject', 'content', 'draft', { comment: req.body?.comment });
    res.json({ ok: true });
  });

  r.get('/content/versions', requireAdmin('content.edit'), (req, res) => {
    // items 와 publishedVersion(지금 게시 중인 버전 번호)은 한 응답이다. 화면은 표의 '게시 중' 표시와 복원 요청의 basePublishedVersion 을 이 값에서만 잡는다.
    const { db } = req.app.locals.ctx;
    res.json({ items: listVersions(db), publishedVersion: getPublished(db).version });
  });

  r.get('/content/versions/:no', requireAdmin('content.edit'), (req, res) => {
    res.json({ version: getVersion(req.app.locals.ctx.db, int(req.params.no, { min: 1, field: 'no' })) });
  });

  r.post('/content/versions/:no/load-draft', requireAdmin('content.edit'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const no = int(req.params.no, { min: 1, field: 'no' });
    const base = requireBase(req.body?.baseUpdatedAt); // 지금 초안을 통째로 덮으므로 저장과 같이 화면이 본 기준 시각이 꼭 있어야 한다
    const { updatedAt } = loadVersionToDraft(db, req.admin.id, no, now(), base);
    audit(req, 'content.load_version', 'content', no);
    res.json({ ok: true, updatedAt });
  });

  r.post('/content/versions/:no/restore', requireAdmin('content.publish'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const no = int(req.params.no, { min: 1, field: 'no' });
    // 화면이 본 지금 게시 버전 번호(basePublishedVersion)를 함께 받는다: 없거나 자연수가 아니면 400, 지금 게시 버전과 다르면 409 published_changed.
    const seenVersion = req.body?.basePublishedVersion;
    const seenNo = typeof seenVersion === 'number' ? seenVersion : (typeof seenVersion === 'string' && seenVersion.trim() !== '' ? Number(seenVersion) : NaN);
    if (!Number.isInteger(seenNo) || seenNo < 1) throw new HttpError(400, 'base_required', '화면을 새로 고친 뒤 다시 시도해 주세요.');
    const { version } = restoreVersion(db, req.admin, no, req.body?.memo || '', now(), seenNo);
    audit(req, 'content.restore', 'content', version, { from: no, memo: req.body?.memo || '' });
    res.json({ ok: true, version });
  });

  return r;
}
