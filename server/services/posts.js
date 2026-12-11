// 게시판 — 공개 목록·상세 + 관리자 작성·승인·수정본 복원
// 규칙: 초안 → 승인 대기(수정 잠금) → 게시 / 반려.
//       게시된 글은 승인자·최고관리자만 고치거나 되돌리거나 지울 수 있어요 (편집자는 공개 화면을 바꿀 수 없음).
import { HttpError, str, oneOf } from '../lib/http.js';
import { j, pj, tx } from '../db.js';
import { can } from '../auth/roles.js';
import { safeUrl } from '../../public/shared/escape.js';

export const PAGE_SIZE = 10;
const CATEGORIES = ['notice', 'event', 'tip'];

function toPublic(row, { full = false } = {}) {
  const excerpt = row.body.replace(/\s+/g, ' ').slice(0, 90);
  return {
    id: row.id, category: row.category, title: row.title, pinned: Boolean(row.pinned), coverImage: row.cover_image || null,
    publishedAt: row.published_at, views: row.views, excerpt, ...(full ? { body: row.body } : {}),
  };
}

export function listPublishedPosts(db, { category = '', q = '', page = 1, pageSize = PAGE_SIZE } = {}) {
  const where = ["status='published'"];
  const args = [];
  if (category) { where.push('category=?'); args.push(category); }
  if (q) { where.push('(title like ? or body like ?)'); args.push(`%${q}%`, `%${q}%`); }
  const sqlWhere = where.join(' and ');
  const total = db.prepare(`select count(*) c from posts where ${sqlWhere}`).get(...args).c;
  const p = Math.max(1, Number(page) || 1);
  const rows = db.prepare(`select * from posts where ${sqlWhere} order by pinned desc, published_at desc, id desc limit ? offset ?`)
    .all(...args, pageSize, (p - 1) * pageSize);
  return { items: rows.map((r) => toPublic(r)), total, page: p, pageSize };
}

export function getPublishedPost(db, id, { countView = true } = {}) {
  const row = db.prepare("select * from posts where id=? and status='published'").get(Number(id));
  if (!row) throw new HttpError(404, 'post_not_found', '글을 찾을 수 없어요.');
  if (countView) db.prepare('update posts set views = views + 1 where id=?').run(row.id);
  return toPublic({ ...row, views: row.views + (countView ? 1 : 0) }, { full: true });
}

// ----------------------------------------------------------------- 관리자

function toAdmin(row) {
  return {
    id: row.id, category: row.category, title: row.title, body: row.body, coverImage: row.cover_image || '', pinned: Boolean(row.pinned),
    status: row.status, reviewComment: row.review_comment, authorId: row.author_id, requestedBy: row.requested_by, approvedBy: row.approved_by,
    views: row.views, publishedAt: row.published_at, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function postRow(db, id) {
  const row = db.prepare('select * from posts where id=?').get(Number(id));
  if (!row) throw new HttpError(404, 'post_not_found', '글을 찾을 수 없어요.');
  return row;
}

function clean(input) {
  return {
    category: oneOf(input.category, CATEGORIES, 'category'),
    title: str(input.title, { min: 1, max: 100, field: 'title' }),
    body: str(input.body, { min: 1, max: 10000, field: 'body' }),
    cover_image: input.coverImage ? safeUrl(input.coverImage) : '',
    pinned: input.pinned ? 1 : 0,
  };
}

function assertCan(admin, perm) {
  if (!admin || !can(admin.role, perm)) throw new HttpError(403, 'forbidden', '이 작업을 할 권한이 없습니다.');
}

function assertCanTouchPublished(admin, row) {
  if (row.status === 'published' && !can(admin.role, 'posts.publish')) {
    throw new HttpError(403, 'publisher_required', '게시된 글은 승인자만 고치거나 지울 수 있어요. 승인자에게 요청해 주세요.');
  }
}

function saveRevision(db, row, adminId, now) {
  const snapshot = { category: row.category, title: row.title, body: row.body, cover_image: row.cover_image, pinned: row.pinned, status: row.status };
  db.prepare('insert into post_revisions(post_id, snapshot, created_by, created_at) values (?,?,?,?)').run(row.id, j(snapshot), adminId, now);
}

export function getPostAdmin(db, id) {
  return toAdmin(postRow(db, id));
}

export function listPostsAdmin(db, { q = '', status = '', category = '', page = 1, pageSize = 20 } = {}) {
  const where = ['1=1'];
  const args = [];
  if (status) { where.push('status=?'); args.push(status); }
  if (category) { where.push('category=?'); args.push(category); }
  if (q) { where.push('(title like ? or body like ?)'); args.push(`%${q}%`, `%${q}%`); }
  const w = where.join(' and ');
  const total = db.prepare(`select count(*) c from posts where ${w}`).get(...args).c;
  const p = Math.max(1, Number(page) || 1);
  const rows = db.prepare(`select * from posts where ${w} order by updated_at desc, id desc limit ? offset ?`).all(...args, pageSize, (p - 1) * pageSize);
  return { items: rows.map(toAdmin), total, page: p, pageSize };
}

export function createPost(db, admin, input, now = Date.now()) {
  assertCan(admin, 'posts.edit');
  const c = clean(input || {});
  const r = db.prepare(`insert into posts(category, title, body, cover_image, pinned, status, author_id, created_at, updated_at)
    values (?,?,?,?,?,'draft',?,?,?)`).run(c.category, c.title, c.body, c.cover_image, c.pinned, admin.id, now, now);
  return toAdmin(postRow(db, r.lastInsertRowid));
}

export function updatePost(db, admin, id, input, now = Date.now()) {
  assertCan(admin, 'posts.edit');
  const row = postRow(db, id);
  if (row.status === 'pending') throw new HttpError(409, 'post_locked', '승인 대기 중인 글은 수정할 수 없어요.');
  assertCanTouchPublished(admin, row);
  const c = clean(input || {});
  const status = row.status === 'rejected' ? 'draft' : row.status;
  return tx(db, () => {
    saveRevision(db, row, admin.id, now);
    db.prepare('update posts set category=?, title=?, body=?, cover_image=?, pinned=?, status=?, review_comment=null, updated_at=? where id=?')
      .run(c.category, c.title, c.body, c.cover_image, c.pinned, status, now, row.id);
    return toAdmin(postRow(db, row.id));
  });
}

export function deletePost(db, admin, id) {
  assertCan(admin, 'posts.edit');
  const row = postRow(db, id);
  assertCanTouchPublished(admin, row);
  db.prepare('delete from posts where id=?').run(row.id);
}

export function requestPost(db, admin, id, now = Date.now()) {
  assertCan(admin, 'posts.edit');
  const row = postRow(db, id);
  if (!['draft', 'rejected'].includes(row.status)) throw new HttpError(409, 'not_draft', '초안이나 반려된 글만 승인 요청할 수 있어요.');
  db.prepare("update posts set status='pending', requested_by=?, review_comment=null, updated_at=? where id=?").run(admin.id, now, row.id);
  return toAdmin(postRow(db, row.id));
}

export function approvePost(db, admin, id, now = Date.now()) {
  assertCan(admin, 'posts.publish');
  const row = postRow(db, id);
  if (row.status !== 'pending') throw new HttpError(409, 'not_pending', '승인 대기 중인 글이 아니에요.');
  db.prepare("update posts set status='published', approved_by=?, published_at=coalesce(published_at, ?), updated_at=? where id=?").run(admin.id, now, now, row.id);
  return toAdmin(postRow(db, row.id));
}

export function rejectPost(db, admin, id, comment, now = Date.now()) {
  assertCan(admin, 'posts.publish');
  const c = str(comment, { min: 1, max: 300, field: 'comment' });
  const row = postRow(db, id);
  if (row.status !== 'pending') throw new HttpError(409, 'not_pending', '승인 대기 중인 글이 아니에요.');
  db.prepare("update posts set status='rejected', review_comment=?, updated_at=? where id=?").run(c, now, row.id);
  return toAdmin(postRow(db, row.id));
}

export function listRevisions(db, postId) {
  postRow(db, postId);
  return db.prepare(`select r.id, r.created_at, r.snapshot, a.display_name as author from post_revisions r left join admins a on a.id = r.created_by
    where r.post_id=? order by r.id desc`).all(Number(postId))
    .map((r) => ({ id: r.id, createdAt: r.created_at, author: r.author, title: pj(r.snapshot, {}).title, snapshot: pj(r.snapshot, {}) }));
}

export function restoreRevision(db, admin, postId, revId, now = Date.now()) {
  assertCan(admin, 'posts.edit');
  const row = postRow(db, postId);
  if (row.status === 'pending') throw new HttpError(409, 'post_locked', '승인 대기 중인 글은 되돌릴 수 없어요.');
  assertCanTouchPublished(admin, row);
  const rev = db.prepare('select * from post_revisions where id=? and post_id=?').get(Number(revId), row.id);
  if (!rev) throw new HttpError(404, 'revision_not_found', '수정본을 찾을 수 없어요.');
  const s = pj(rev.snapshot, {});
  return tx(db, () => {
    saveRevision(db, row, admin.id, now);
    const status = row.status === 'published' ? 'published' : 'draft'; // 승인자가 되돌리면 게시 유지
    db.prepare('update posts set category=?, title=?, body=?, cover_image=?, pinned=?, status=?, updated_at=? where id=?')
      .run(s.category, s.title, s.body, s.cover_image || '', s.pinned ? 1 : 0, status, now, row.id);
    return toAdmin(postRow(db, row.id));
  });
}
