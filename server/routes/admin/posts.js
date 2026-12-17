// 게시판 관리 API
import { Router } from 'express';
import { int, cutChars } from '../../lib/http.js';
import { requireAdmin } from '../../auth/middleware.js';
import {
  listPostsAdmin, getPostAdmin, createPost, updatePost, deletePost, requestPost, approvePost, rejectPost, listRevisions, restoreRevision, requireBaseHash,
} from '../../services/posts.js';
import { requireRequestHash } from '../../services/cms.js';
import { audit } from './index.js';

const pid = (req) => int(req.params.id, { min: 1, field: 'id' });

export function postsRouter() {
  const r = Router();
  r.get('/posts', requireAdmin('posts.edit'), (req, res) => {
    const q = req.query;
    res.json(listPostsAdmin(req.app.locals.ctx.db, { q: cutChars(q.q || '', 50), status: q.status || '', category: q.category || '', page: q.page }));
  });
  r.post('/posts', requireAdmin('posts.edit'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const post = createPost(db, req.admin, req.body || {}, now());
    audit(req, 'post.create', 'post', post.id, { title: post.title });
    res.status(201).json({ post });
  });
  r.get('/posts/:id', requireAdmin('posts.edit'), (req, res) => res.json({ post: getPostAdmin(req.app.locals.ctx.db, pid(req)) }));
  r.put('/posts/:id', requireAdmin('posts.edit'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const baseHash = requireBaseHash(req.body?.baseHash); // 화면이 본 글의 확인값 (없으면 400, 지금 글과 다르면 409)
    const post = updatePost(db, req.admin, pid(req), req.body || {}, now(), baseHash);
    audit(req, 'post.update', 'post', post.id, { title: post.title, status: post.status });
    res.json({ post });
  });
  r.delete('/posts/:id', requireAdmin('posts.edit'), (req, res) => {
    const baseHash = requireBaseHash(req.query.baseHash); // 지우는 글이 화면이 본 그대로인지 (DELETE 는 본문 대신 주소에 싣는다)
    deletePost(req.app.locals.ctx.db, req.admin, pid(req), baseHash);
    audit(req, 'post.delete', 'post', pid(req));
    res.json({ ok: true });
  });
  r.post('/posts/:id/request', requireAdmin('posts.edit'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const baseHash = requireBaseHash(req.body?.baseHash);
    const post = requestPost(db, req.admin, pid(req), now(), baseHash);
    audit(req, 'post.request', 'post', post.id);
    res.json({ post });
  });
  r.post('/posts/:id/approve', requireAdmin('posts.publish'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const requestHash = requireRequestHash(req.body?.requestHash); // 승인자가 화면에서 본 글의 확인값 (없으면 400, 지금 요청과 다르면 409)
    const post = approvePost(db, req.admin, pid(req), now(), requestHash);
    audit(req, 'post.approve', 'post', post.id);
    res.json({ post });
  });
  r.post('/posts/:id/reject', requireAdmin('posts.publish'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const requestHash = requireRequestHash(req.body?.requestHash);
    const post = rejectPost(db, req.admin, pid(req), req.body?.comment, now(), requestHash);
    audit(req, 'post.reject', 'post', post.id, { comment: req.body?.comment });
    res.json({ post });
  });
  r.get('/posts/:id/revisions', requireAdmin('posts.edit'), (req, res) => res.json({ items: listRevisions(req.app.locals.ctx.db, pid(req)) }));
  r.post('/posts/:id/revisions/:rev/restore', requireAdmin('posts.edit'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const baseHash = requireBaseHash(req.body?.baseHash);
    const post = restoreRevision(db, req.admin, pid(req), int(req.params.rev, { min: 1, field: 'rev' }), now(), baseHash);
    audit(req, 'post.restore_revision', 'post', post.id, { revision: req.params.rev });
    res.json({ post });
  });
  return r;
}
