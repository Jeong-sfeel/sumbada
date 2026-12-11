// 홈페이지 콘텐츠(CMS)
// - 읽기: 게시본·초안·버전
// - 승인 흐름: 편집(초안) → 승인 요청(스냅샷 잠금) → 승인·게시 / 반려 / 요청 취소
// - 버전: 목록·초안으로 불러오기·바로 복원 게시, 변경 경로 비교
import { createHash } from 'node:crypto';
import { HttpError } from '../lib/http.js';
import { j, pj, tx } from '../db.js';
import { dayKey } from '../lib/time.js';
import { can } from '../auth/roles.js';
import { safeUrl } from '../../public/shared/escape.js';
import { SECTION_TYPES, FONT_OPTIONS } from '../../public/shared/sections.js';
import { isHexColor } from '../../public/shared/theme.js';

// ----------------------------------------------------------------- 읽기

export function getPublished(db) {
  const v = Number(db.prepare("select value from site_state where key='published_version'").get()?.value || 0);
  const row = db.prepare('select * from content_versions where version_no=?').get(v);
  if (!row) throw new HttpError(500, 'no_published_content', '게시된 홈페이지가 없습니다.');
  return { version: v, doc: pj(row.doc, {}) };
}

export function getVersion(db, no) {
  const row = db.prepare('select * from content_versions where version_no=?').get(Number(no));
  if (!row) throw new HttpError(404, 'version_not_found', '해당 버전을 찾을 수 없어요.');
  return {
    version: row.version_no, doc: pj(row.doc, {}), memo: row.memo, requestedBy: row.requested_by, approvedBy: row.approved_by,
    publishedBy: row.published_by, restoredFrom: row.restored_from, createdAt: row.created_at,
  };
}

export function getDraft(db) {
  const row = db.prepare('select * from content_draft where id=1').get();
  if (!row) throw new HttpError(500, 'no_draft', '초안이 없습니다.');
  return {
    doc: pj(row.doc, {}), status: row.status, updatedBy: row.updated_by, updatedAt: row.updated_at, requestedBy: row.requested_by,
    requestMemo: row.request_memo, requestedAt: row.requested_at, reviewComment: row.review_comment,
  };
}

/** 공개 화면용: 숨긴 섹션·메뉴와 기간이 지난 띠 배너를 뺍니다. */
export function filterVisible(doc, now = Date.now()) {
  const today = dayKey(now);
  return {
    ...doc,
    menus: (doc.menus || []).filter((m) => m.visible !== false),
    sections: (doc.sections || []).filter((s) => {
      if (s.visible === false) return false;
      if (s.type === 'topbar' && s.data?.until && s.data.until < today) return false;
      return true;
    }),
  };
}

// ----------------------------------------------------------------- 검사

const TEXT_MAX = 2000;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const bad = (path, msg) => new HttpError(400, 'invalid_doc', `${path}: ${msg}`);

function text(v, path, max = TEXT_MAX, { min = 0 } = {}) {
  const s = v === undefined || v === null ? '' : v;
  if (typeof s !== 'string') throw bad(path, '글자여야 해요');
  const limit = Math.min(max || TEXT_MAX, TEXT_MAX);
  if ([...s].length > limit) throw bad(path, `${limit}자 이하로 써 주세요`);
  if ([...s.trim()].length < min) throw bad(path, '비워 둘 수 없어요');
  return s;
}
const link = (v) => (v === undefined || v === null || String(v).trim() === '' ? '' : safeUrl(v));
const bool = (v) => v === true;

function field(f, v, path) {
  switch (f.kind) {
    case 'text': case 'textarea': return text(v, path, f.max);
    case 'image': case 'link': return link(v);
    case 'date': {
      const s = v ? String(v) : '';
      if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw bad(path, '날짜는 YYYY-MM-DD 형식이에요');
      return s;
    }
    case 'select': {
      const s = String(v ?? f.options[0]);
      if (!f.options.includes(s)) throw bad(path, '보기 중에서 골라 주세요');
      return s;
    }
    case 'toggle': return bool(v);
    case 'list': {
      const arr = Array.isArray(v) ? v : [];
      if (f.maxItems && arr.length > f.maxItems) throw bad(path, `최대 ${f.maxItems}개까지예요`);
      return arr.map((item, i) => {
        const out = {};
        for (const sub of f.itemFields) out[sub.key] = field(sub, item?.[sub.key], `${path}[${i}].${sub.key}`);
        return out;
      });
    }
    default: throw bad(path, '알 수 없는 입력 종류');
  }
}

function uniqueIds(list, path) {
  const seen = new Set();
  for (const x of list) {
    if (seen.has(x.id)) throw bad(path, `id "${x.id}"가 겹쳐요`);
    seen.add(x.id);
  }
}

/** 저장할 문서를 검사하고 정리된 사본을 돌려줍니다. 정의에 없는 값은 버립니다. */
export function validateDoc(doc) {
  if (!doc || typeof doc !== 'object') throw bad('doc', '문서 형식이 아니에요');
  const s = doc.settings || {};
  const theme = {};
  for (const k of ['accent', 'accentSoft', 'ink', 'tint', 'dark']) {
    if (!isHexColor(s.theme?.[k])) throw bad(`settings.theme.${k}`, '색은 #RRGGBB 형식이어야 해요');
    theme[k] = s.theme[k].toUpperCase();
  }
  if (!FONT_OPTIONS.some((f) => f.family === s.font?.family)) throw bad('settings.font.family', '지원하지 않는 글꼴이에요');
  const baseSize = Number(s.font?.baseSize);
  if (!Number.isInteger(baseSize) || baseSize < 15 || baseSize > 17) throw bad('settings.font.baseSize', '15~17 사이여야 해요');
  const settings = {
    siteName: text(s.siteName, 'settings.siteName', 30, { min: 1 }),
    tagline: text(s.tagline, 'settings.tagline', 80),
    description: text(s.description, 'settings.description', 200),
    logo: link(s.logo),
    favicon: link(s.favicon),
    theme,
    font: { family: s.font.family, baseSize },
  };

  const menusIn = Array.isArray(doc.menus) ? doc.menus : [];
  if (menusIn.length > 12) throw bad('menus', '메뉴는 12개까지예요');
  const menus = menusIn.map((m, i) => ({
    id: text(m?.id, `menus[${i}].id`, 40, { min: 1 }),
    label: text(m?.label, `menus[${i}].label`, 20, { min: 1 }),
    href: link(m?.href) || '#',
    newTab: bool(m?.newTab),
    visible: m?.visible !== false,
  }));
  uniqueIds(menus, 'menus');

  const h = doc.header || {};
  const header = {
    ctaPrimary: { label: text(h.ctaPrimary?.label, 'header.ctaPrimary.label', 20), href: link(h.ctaPrimary?.href) },
    ctaSecondary: { label: text(h.ctaSecondary?.label, 'header.ctaSecondary.label', 20), href: link(h.ctaSecondary?.href) },
  };

  const secIn = Array.isArray(doc.sections) ? doc.sections : [];
  if (secIn.length > 30) throw bad('sections', '섹션은 30개까지예요');
  const sections = secIn.map((sec, i) => {
    const type = sec?.type;
    const def = SECTION_TYPES[type];
    if (!def) throw bad(`sections[${i}].type`, `알 수 없는 섹션 종류 "${type}"`);
    const id = text(sec.id, `sections[${i}].id`, 40, { min: 1 });
    if (!/^[a-z0-9-]+$/.test(id)) throw bad(`sections[${i}].id`, '영문 소문자·숫자·- 만 쓸 수 있어요');
    const data = {};
    for (const f of def.fields) data[f.key] = field(f, sec.data?.[f.key], `sections[${id}].data.${f.key}`);
    return { id, type, visible: sec.visible !== false, data };
  });
  uniqueIds(sections, 'sections');

  const ft = doc.footer || {};
  const linksIn = Array.isArray(ft.links) ? ft.links : [];
  if (linksIn.length > 8) throw bad('footer.links', '링크는 8개까지예요');
  const footer = {
    about: text(ft.about, 'footer.about', 200),
    links: linksIn.map((l, i) => ({ label: text(l?.label, `footer.links[${i}].label`, 20, { min: 1 }), href: link(l?.href) || '#' })),
    copyright: text(ft.copyright, 'footer.copyright', 100),
    credit: text(ft.credit, 'footer.credit', 40),
  };
  const fc = doc.floatCta || {};
  const floatCta = { label: text(fc.label, 'floatCta.label', 20), href: link(fc.href), visible: fc.visible !== false };
  return { settings, menus, header, sections, footer, floatCta };
}

// ----------------------------------------------------------------- 승인 흐름

function draftRow(db) {
  return db.prepare('select * from content_draft where id=1').get();
}

function assertCan(admin, perm) {
  if (!admin || !can(admin.role, perm)) throw new HttpError(403, 'forbidden', '이 작업을 할 권한이 없습니다.');
}

const CLEAR_REQUEST = 'requested_by=null, request_memo=null, requested_at=null, request_snapshot=null, request_hash=null';

export function saveDraft(db, adminId, doc, now = Date.now()) {
  if (draftRow(db).status === 'pending') throw new HttpError(409, 'draft_locked', '승인 대기 중이라 수정할 수 없어요. 요청을 취소하면 다시 수정할 수 있어요.');
  const clean = validateDoc(doc);
  db.prepare("update content_draft set doc=?, status='editing', review_comment=null, updated_by=?, updated_at=? where id=1").run(j(clean), adminId, now);
  return clean;
}

export function requestApproval(db, adminId, memo = '', now = Date.now()) {
  const row = draftRow(db);
  if (row.status === 'pending') throw new HttpError(409, 'already_pending', '이미 승인 대기 중이에요.');
  const snapshot = j(validateDoc(pj(row.doc, {})));
  if (snapshot === j(validateDoc(getPublished(db).doc))) throw new HttpError(409, 'no_changes', '게시된 홈페이지와 달라진 점이 없어요.');
  db.prepare(`update content_draft set status='pending', requested_by=?, request_memo=?, requested_at=?, request_snapshot=?, request_hash=?, review_comment=null where id=1`)
    .run(adminId, String(memo || '').slice(0, 200), now, snapshot, sha(snapshot));
}

export function cancelRequest(db, admin) {
  const row = draftRow(db);
  if (row.status !== 'pending') throw new HttpError(409, 'not_pending', '승인 대기 중인 요청이 없어요.');
  if (admin.id !== row.requested_by && !can(admin.role, 'content.publish')) throw new HttpError(403, 'forbidden', '요청한 사람이나 승인자만 취소할 수 있어요.');
  db.prepare(`update content_draft set status='editing', ${CLEAR_REQUEST} where id=1`).run();
}

function nextVersion(db) {
  return (db.prepare('select max(version_no) v from content_versions').get().v || 0) + 1;
}

function publishSnapshot(db, { snapshot, memo, requestedBy, approvedBy, restoredFrom = null }, now) {
  const version = nextVersion(db);
  db.prepare(`insert into content_versions(version_no, doc, memo, requested_by, approved_by, published_by, restored_from, created_at)
    values (?,?,?,?,?,?,?,?)`).run(version, snapshot, memo, requestedBy, approvedBy, approvedBy, restoredFrom, now);
  db.prepare("insert into site_state(key, value) values ('published_version', ?) on conflict(key) do update set value=excluded.value").run(String(version));
  return version;
}

export function approve(db, admin, memo = '', now = Date.now()) {
  assertCan(admin, 'content.publish');
  return tx(db, () => {
    const row = draftRow(db);
    if (row.status !== 'pending') throw new HttpError(409, 'not_pending', '승인 대기 중인 요청이 없어요.');
    if (!row.request_snapshot || sha(row.request_snapshot) !== row.request_hash) {
      throw new HttpError(409, 'snapshot_mismatch', '요청된 내용이 바뀌었어요. 요청을 다시 받아 주세요.');
    }
    const self = row.requested_by === admin.id;
    const note = [memo || row.request_memo || '', self ? '(자체 승인)' : ''].filter(Boolean).join(' ');
    const version = publishSnapshot(db, { snapshot: row.request_snapshot, memo: note, requestedBy: row.requested_by, approvedBy: admin.id }, now);
    db.prepare(`update content_draft set status='editing', review_comment=null, ${CLEAR_REQUEST} where id=1`).run();
    return { version };
  });
}

export function reject(db, admin, comment, now = Date.now()) {
  assertCan(admin, 'content.publish');
  const c = String(comment ?? '').trim();
  if (!c || c.length > 300) throw new HttpError(400, 'invalid_comment', '반려 사유를 300자 안으로 적어 주세요.');
  if (draftRow(db).status !== 'pending') throw new HttpError(409, 'not_pending', '승인 대기 중인 요청이 없어요.');
  db.prepare("update content_draft set status='rejected', review_comment=?, request_snapshot=null, request_hash=null, updated_at=? where id=1").run(c, now);
}

// ----------------------------------------------------------------- 버전

export function listVersions(db) {
  return db.prepare(`select v.*, a1.display_name as approver, a2.display_name as requester from content_versions v
    left join admins a1 on a1.id = v.approved_by left join admins a2 on a2.id = v.requested_by order by v.version_no desc`).all()
    .map((r) => ({
      version: r.version_no, memo: r.memo, requestedBy: r.requested_by, approvedBy: r.approved_by, requester: r.requester, approver: r.approver,
      restoredFrom: r.restored_from, createdAt: r.created_at,
    }));
}

export function loadVersionToDraft(db, adminId, no, now = Date.now()) {
  if (draftRow(db).status === 'pending') throw new HttpError(409, 'draft_locked', '승인 대기 중이라 초안을 바꿀 수 없어요.');
  const { doc } = getVersion(db, no);
  db.prepare("update content_draft set doc=?, status='editing', updated_by=?, updated_at=? where id=1").run(j(doc), adminId, now);
}

export function restoreVersion(db, admin, no, memo = '', now = Date.now()) {
  assertCan(admin, 'content.publish');
  const { doc, version: from } = getVersion(db, no);
  return tx(db, () => ({
    version: publishSnapshot(db, {
      snapshot: j(doc), memo: [`v${from} 복원`, memo].filter(Boolean).join(' · '), requestedBy: admin.id, approvedBy: admin.id, restoredFrom: from,
    }, now),
  }));
}

function flatten(v, path, out) {
  if (Array.isArray(v)) {
    if (v.length && v.every((x) => x && typeof x === 'object' && 'id' in x)) {
      out[`${path}(순서)`] = v.map((x) => x.id).join(',');
      for (const x of v) flatten(x, `${path}[${x.id}]`, out);
    } else if (v.length && v.every((x) => x && typeof x === 'object')) {
      out[`${path}(개수)`] = v.length;
      v.forEach((x, i) => flatten(x, `${path}[${i}]`, out));
    } else {
      out[path] = JSON.stringify(v);
    }
  } else if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) flatten(v[k], path ? `${path}.${k}` : k, out);
  } else {
    out[path] = v;
  }
}

/** 두 문서의 달라진 잎 경로 목록 (배열 원소는 id 로 대응) */
export function diffDocs(a, b) {
  const fa = {};
  const fb = {};
  flatten(a, '', fa);
  flatten(b, '', fb);
  const keys = [...new Set([...Object.keys(fb), ...Object.keys(fa)])];
  return keys.filter((k) => fa[k] !== fb[k]);
}
