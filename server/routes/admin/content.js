// 홈페이지 편집·승인·버전 API
import { Router } from 'express';
import { int } from '../../lib/http.js';
import { requireAdmin } from '../../auth/middleware.js';
import {
  getDraft, getPublished, getVersion, saveDraft, requestApproval, cancelRequest, approve, reject, listVersions,
  loadVersionToDraft, restoreVersion, diffDocs,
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
    const before = getDraft(db).doc;
    const doc = saveDraft(db, req.admin.id, req.body?.doc, now());
    audit(req, 'content.save', 'content', 'draft', { paths: diffDocs(before, doc).slice(0, 30) });
    res.json({ ok: true, doc, diff: diffDocs(getPublished(db).doc, doc) });
  });

  r.post('/content/request', requireAdmin('content.request'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    requestApproval(db, req.admin.id, req.body?.memo || '', now());
    audit(req, 'content.request', 'content', 'draft', { memo: req.body?.memo || '' });
    res.json({ ok: true });
  });

  r.post('/content/cancel', requireAdmin('content.request'), (req, res) => {
    cancelRequest(req.app.locals.ctx.db, req.admin);
    audit(req, 'content.cancel', 'content', 'draft');
    res.json({ ok: true });
  });

  r.post('/content/approve', requireAdmin('content.publish'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const { version } = approve(db, req.admin, req.body?.memo || '', now());
    audit(req, 'content.approve', 'content', version, { memo: req.body?.memo || '' });
    res.json({ ok: true, version });
  });

  r.post('/content/reject', requireAdmin('content.publish'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    reject(db, req.admin, req.body?.comment, now());
    audit(req, 'content.reject', 'content', 'draft', { comment: req.body?.comment });
    res.json({ ok: true });
  });

  r.get('/content/versions', requireAdmin('content.edit'), (req, res) => {
    res.json({ items: listVersions(req.app.locals.ctx.db) });
  });

  r.get('/content/versions/:no', requireAdmin('content.edit'), (req, res) => {
    res.json({ version: getVersion(req.app.locals.ctx.db, int(req.params.no, { min: 1, field: 'no' })) });
  });

  r.post('/content/versions/:no/load-draft', requireAdmin('content.edit'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const no = int(req.params.no, { min: 1, field: 'no' });
    loadVersionToDraft(db, req.admin.id, no, now());
    audit(req, 'content.load_version', 'content', no);
    res.json({ ok: true });
  });

  r.post('/content/versions/:no/restore', requireAdmin('content.publish'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const no = int(req.params.no, { min: 1, field: 'no' });
    const { version } = restoreVersion(db, req.admin, no, req.body?.memo || '', now());
    audit(req, 'content.restore', 'content', version, { from: no, memo: req.body?.memo || '' });
    res.json({ ok: true, version });
  });

  return r;
}
