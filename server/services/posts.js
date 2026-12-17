// 게시판 — 공개 목록·상세 + 관리자 작성·승인·수정본 복원
// 규칙: 초안 → 승인 대기(수정 잠금) → 게시 / 반려.
//       게시된 글은 승인자·최고관리자만 고치거나 되돌리거나 지울 수 있어요 (편집자는 공개 화면을 바꿀 수 없음).
import { HttpError, str, oneOf } from '../lib/http.js';
import { isAllowedImageSrc, IMAGE_SRC_MESSAGE } from '../lib/image-names.js';
import { createHash } from 'node:crypto';
import { j, pj, tx } from '../db.js';
import { assertRequestSeen } from './cms.js';
import { can } from '../auth/roles.js';
import { safeUrl } from '../../public/shared/escape.js';

export const PAGE_SIZE = 10;
const CATEGORIES = ['notice', 'event', 'tip'];

function toPublic(row, { full = false } = {}) {
  const excerpt = [...row.body.replace(/\s+/g, ' ')].slice(0, 90).join('');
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

/**
 * 글의 확인값: 글 번호, 글의 상태(status), 승인자가 보게 되는 내용(분류·제목·본문·대표 이미지·고정), 요청자(requested_by), 마지막으로 바꾼 시각(updated_at)의 해시.
 * 글을 바꾸는 쓰기(저장·승인 요청·승인·반려·되돌리기)는 모두 updated_at 을 앞선 값보다 크게 쓴다 (nextStamp: 시계가 같은 ms 여도 늘 커진다).
 * 그래서 반려한 글을 같은 내용으로 바로 다시 요청해도 값이 달라지고, 낡은 화면의 승인·반려·저장을 서버가 막는다.
 * 상태도 담으므로, 초안 편집창을 열어 둔 사이 다른 관리자가 같은 내용을 게시했어도(초안 → 대기 → 게시) 옛 화면의 저장은 값이 달라서 막힌다.
 * 상태가 바뀌면 값이 바뀐다: 승인 요청의 응답에 든 새 값(requestHash)을 그대로 써야 바로 승인할 수 있다. 조회수만 바뀌는 읽기는 값을 바꾸지 않는다.
 */
function requestHashOf(row) {
  return createHash('sha256').update(j([row.id, row.status, row.category, row.title, row.body, row.cover_image || '', row.pinned ? 1 : 0, row.requested_by ?? null, row.updated_at])).digest('hex');
}

// 글을 바꿀 때마다 updated_at 은 앞선 값보다 반드시 커진다 (cms.js 의 nextStamp 와 같은 방식).
const nextStamp = (row, now) => Math.max(now, Number(row.updated_at) + 1);

function toAdmin(row) {
  return {
    id: row.id, category: row.category, title: row.title, body: row.body, coverImage: row.cover_image || '', pinned: Boolean(row.pinned),
    status: row.status, reviewComment: row.review_comment, authorId: row.author_id, requestedBy: row.requested_by, approvedBy: row.approved_by,
    views: row.views, publishedAt: row.published_at, createdAt: row.created_at, updatedAt: row.updated_at,
    // 화면이 본 글의 확인값. 어느 상태에서나 내려가고, 수정·승인 요청·되돌리기·삭제를 보낼 때 baseHash 로 함께 보낸다.
    contentHash: requestHashOf(row),
    requestHash: row.status === 'pending' ? requestHashOf(row) : null,
  };
}

/**
 * 글을 바꾸는 API(수정·승인 요청·되돌리기·삭제)가 받는 '화면이 본 글의 확인값'이 있는지 본다.
 * 없거나 글자가 아니면 400 base_required — 값 없이 덮어쓰는 길을 없앤다. 라우트가 서비스를 부르기 전에 쓴다.
 * (서비스 함수 자체는 값이 없어도 동작한다: 시험·시드처럼 서버 안에서 직접 부르는 곳이 있다.)
 */
export function requireBaseHash(value) {
  if (typeof value !== 'string' || !value) throw new HttpError(400, 'base_required', '화면을 새로 고친 뒤 다시 저장해 주세요.');
  return value;
}

// 값이 있고 지금 글의 확인값과 다르면 바꾸지 않고 409 (값이 없으면 비교하지 않는다 — 없는 것은 requireBaseHash 가 거절한다).
function assertPostSeen(row, baseHash) {
  if (baseHash !== undefined && baseHash !== null && baseHash !== requestHashOf(row)) {
    throw new HttpError(409, 'post_changed', '그 사이 글이 바뀌었어요. 새로 고친 뒤 내용을 다시 확인해 주세요.');
  }
}

function postRow(db, id) {
  const row = db.prepare('select * from posts where id=?').get(Number(id));
  if (!row) throw new HttpError(404, 'post_not_found', '글을 찾을 수 없어요.');
  return row;
}

/** 대표 이미지 주소: /uploads/ 를 가리키는 변형 표기는 400 invalid_coverImage (server/lib/image-names.js 의 isAllowedImageSrc). */
function coverOf(value) {
  if (!value) return '';
  if (!isAllowedImageSrc(value)) throw new HttpError(400, 'invalid_coverImage', IMAGE_SRC_MESSAGE);
  return safeUrl(value);
}

/**
 * 게시하거나 승인 요청하기 전에 저장된 대표 이미지 주소를 지금의 규칙(coverOf)으로 다시 본다. 백업 되돌리기는 글 행을 그대로 들여오므로 규칙 밖의 주소가 있을 수 있다.
 * 통과하지 못하면 409 post_invalid (verb: '게시하지' | '요청하지'). 저장(updatePost)은 clean() 이 400 으로 칸을 알려 준다.
 * 문장은 그 상태에서 실제로 할 수 있는 일만 말한다: 승인 대기 글은 수정할 수 없으므로(post_locked) 승인 길('게시하지')은 [반려] 먼저, 초안·반려 글('요청하지')은 저장이 되므로 고쳐 저장한 뒤 다시.
 */
function assertPostCover(row, verb) {
  try { coverOf(row.cover_image); } catch (err) {
    if (!(err instanceof HttpError) || err.code !== 'invalid_coverImage') throw err;
    const what = `이 글의 대표 이미지 주소는 지금의 입력 규칙에 맞지 않아서 ${verb} 않았어요.`;
    throw new HttpError(409, 'post_invalid', verb === '게시하지'
      ? `${what} 먼저 [반려]한 뒤, 작성자가 글을 열어 대표 이미지를 고쳐 저장하고 다시 승인 요청해 주세요.`
      : `${what} 글을 열어 대표 이미지를 고쳐 저장한 뒤 다시 해 주세요.`);
  }
}

function clean(input) {
  return {
    category: oneOf(input.category, CATEGORIES, 'category'),
    title: str(input.title, { min: 1, max: 100, field: 'title' }),
    body: str(input.body, { min: 1, max: 10000, field: 'body' }),
    cover_image: coverOf(input.coverImage),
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

/** baseHash: 화면이 본 글의 확인값(contentHash). 값이 있고 지금 글과 다르면 고치지 않고 409 post_changed. */
export function updatePost(db, admin, id, input, now = Date.now(), baseHash = undefined) {
  assertCan(admin, 'posts.edit');
  const row = postRow(db, id);
  if (row.status === 'pending') throw new HttpError(409, 'post_locked', '승인 대기 중인 글은 수정할 수 없어요.');
  assertPostSeen(row, baseHash); // 화면이 옛 상태인지 먼저 본다: 그 사이 게시된 글이면 403 이 아니라 409 로 다시 읽게 한다. 권한 검사(아래)는 그대로 남는다
  assertCanTouchPublished(admin, row);
  const c = clean(input || {});
  const status = row.status === 'rejected' ? 'draft' : row.status;
  return tx(db, () => {
    saveRevision(db, row, admin.id, now);
    db.prepare('update posts set category=?, title=?, body=?, cover_image=?, pinned=?, status=?, review_comment=null, updated_at=? where id=?')
      .run(c.category, c.title, c.body, c.cover_image, c.pinned, status, nextStamp(row, now), row.id);
    return toAdmin(postRow(db, row.id));
  });
}

export function deletePost(db, admin, id, baseHash = undefined) {
  assertCan(admin, 'posts.edit');
  const row = postRow(db, id);
  assertPostSeen(row, baseHash); // 화면이 옛 상태인지 먼저, 권한은 그다음 (둘 다 남는다)
  assertCanTouchPublished(admin, row);
  db.prepare('delete from posts where id=?').run(row.id);
}

/** baseHash: 승인 화면이 본 글의 확인값. 값이 있고 지금 글과 다르면 요청하지 않고 409 post_changed. */
export function requestPost(db, admin, id, now = Date.now(), baseHash = undefined) {
  assertCan(admin, 'posts.edit');
  const row = postRow(db, id);
  if (!['draft', 'rejected'].includes(row.status)) throw new HttpError(409, 'not_draft', '초안이나 반려된 글만 승인 요청할 수 있어요.');
  assertPostSeen(row, baseHash);
  return tx(db, () => {
    assertPostCover(row, '요청하지');
    db.prepare("update posts set status='pending', requested_by=?, review_comment=null, updated_at=? where id=?").run(admin.id, nextStamp(row, now), row.id);
    return toAdmin(postRow(db, row.id));
  });
}

/** requestHash: 승인 화면이 본 글의 확인값. 지금 대기 중인 요청과 다르면 게시하지 않고 409 request_changed (값이 없으면 비교하지 않는다). */
export function approvePost(db, admin, id, now = Date.now(), requestHash = undefined) {
  assertCan(admin, 'posts.publish');
  return tx(db, () => {
    const row = postRow(db, id);
    if (row.status !== 'pending') throw new HttpError(409, 'not_pending', '승인 대기 중인 글이 아니에요.');
    assertRequestSeen(requestHashOf(row), requestHash);
    assertPostCover(row, '게시하지'); // 지금의 대표 이미지 규칙: 규칙 밖이면 게시하지 않는다 (반려·삭제는 그대로 된다)
    db.prepare("update posts set status='published', approved_by=?, published_at=coalesce(published_at, ?), updated_at=? where id=?").run(admin.id, now, nextStamp(row, now), row.id);
    return toAdmin(postRow(db, row.id));
  });
}

export function rejectPost(db, admin, id, comment, now = Date.now(), requestHash = undefined) {
  assertCan(admin, 'posts.publish');
  const c = str(comment, { min: 1, max: 300, field: 'comment' });
  const row = postRow(db, id);
  if (row.status !== 'pending') throw new HttpError(409, 'not_pending', '승인 대기 중인 글이 아니에요.');
  assertRequestSeen(requestHashOf(row), requestHash);
  db.prepare("update posts set status='rejected', review_comment=?, updated_at=? where id=?").run(c, nextStamp(row, now), row.id);
  return toAdmin(postRow(db, row.id));
}

export function listRevisions(db, postId) {
  postRow(db, postId);
  return db.prepare(`select r.id, r.created_at, r.snapshot, a.display_name as author from post_revisions r left join admins a on a.id = r.created_by
    where r.post_id=? order by r.id desc`).all(Number(postId))
    .map((r) => ({ id: r.id, createdAt: r.created_at, author: r.author, title: pj(r.snapshot, {}).title, snapshot: pj(r.snapshot, {}) }));
}

export function restoreRevision(db, admin, postId, revId, now = Date.now(), baseHash = undefined) {
  assertCan(admin, 'posts.edit');
  const row = postRow(db, postId);
  if (row.status === 'pending') throw new HttpError(409, 'post_locked', '승인 대기 중인 글은 되돌릴 수 없어요.');
  assertPostSeen(row, baseHash); // 화면이 옛 상태인지 먼저, 권한은 그다음 (둘 다 남는다)
  assertCanTouchPublished(admin, row);
  const rev = db.prepare('select * from post_revisions where id=? and post_id=?').get(Number(revId), row.id);
  if (!rev) throw new HttpError(404, 'revision_not_found', '수정본을 찾을 수 없어요.');
  const s = pj(rev.snapshot, {});
  const cover = coverOf(s.cover_image); // 옛 수정본의 대표 이미지도 지금의 규칙을 거친다 (규칙이 생기기 전에 저장된 값이 되돌아오지 않게)
  return tx(db, () => {
    saveRevision(db, row, admin.id, now);
    const status = row.status === 'published' ? 'published' : 'draft'; // 승인자가 되돌리면 게시 유지
    db.prepare('update posts set category=?, title=?, body=?, cover_image=?, pinned=?, status=?, updated_at=? where id=?')
      .run(s.category, s.title, s.body, cover, s.pinned ? 1 : 0, status, nextStamp(row, now), row.id);
    return toAdmin(postRow(db, row.id));
  });
}
