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
import { isAllowedImageSrc, IMAGE_SRC_MESSAGE } from '../lib/image-names.js';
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
    // 승인 대기 중인 요청의 확인값 (요청 하나를 가리키는 값). 승인 화면이 이 값을 기억했다가 승인·반려·취소 때 함께 보낸다 (그 사이 요청이 바뀌었는지 서버가 비교한다).
    requestHash: row.status === 'pending' ? requestTokenOf(row) : null,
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
// 주소 칸(이미지·링크·로고·파비콘·메뉴·버튼)은 모두 이 함수를 거친다. 이 서버의 /uploads/ 를 가리키는 변형 표기(/uploads/./media/…, 역슬래시, %2e 등)는 400 으로 거절한다 (server/lib/image-names.js 의 isAllowedImageSrc).
// 백업 되돌리기만 새 이미지 주소 규칙(isAllowedImageSrc)을 건너뛴다 (validateDoc 의 legacySrc 옵션). 이 규칙 전에 만든 백업을 되돌릴 수 없게 되면 복구 수단을 잃기 때문이다.
// 그런 값은 '사용 중' 검사가 파일 이름으로 잡고, 고쳐 저장하거나 승인 요청하면 새 규칙에 걸린다. 동기 함수라 try/finally 로 감싼 이 깃발은 다른 호출에 새지 않는다.
let skipImageSrcRule = false;
const link = (v, path) => {
  if (v === undefined || v === null || String(v).trim() === '') return '';
  if (!skipImageSrcRule && !isAllowedImageSrc(v)) throw bad(path, IMAGE_SRC_MESSAGE);
  return safeUrl(v);
};
const bool = (v) => v === true;

function field(f, v, path) {
  switch (f.kind) {
    case 'text': case 'textarea': return text(v, path, f.max);
    case 'image': case 'link': return link(v, path);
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

/**
 * 문서에서 validateDoc 이 '이미지 주소'로 검사하는 칸(image·link 종류: 로고·파비콘·메뉴·머리 버튼·섹션의 image/link 칸과 목록 안의 칸·바닥 링크·떠 있는 버튼)의 값을 모두 모은다.
 * 미디어 보관함이 '지금의 저장 규칙에 맞지 않는 옛 주소가 있는가'를 볼 때 쓴다. 어떤 모양의 문서가 와도 던지지 않는다 (배열이 아니거나 null 이어도 그 자리는 건너뛴다).
 * validateDoc 의 주소 칸과 어긋나지 않게 섹션 칸은 SECTION_TYPES 정의에서 뽑는다 (test/media-usage-value.test.js 가 둘이 같은지 본다).
 */
export function docAddressValues(doc) {
  const out = [];
  const arr = (x) => (Array.isArray(x) ? x : []);
  // 문자열이 아닌 값(객체·배열·숫자…)은 글자로 바꾸지 않고 그대로 둔다: 바꾸려다 던지는 값(예: toString 이 숫자인 객체, 원형 없는 객체)이 있어도 목록 읽기가 멈추지 않는다.
  // 부르는 쪽(미디어 보관함)이 문자열이 아닌 값을 '모르는 모양'으로 본다.
  const add = (v) => { if (v !== undefined && v !== null) out.push(v); };
  const fields = (defs, data) => {
    for (const f of arr(defs)) {
      if (f?.kind === 'image' || f?.kind === 'link') add(data?.[f.key]);
      else if (f?.kind === 'list') for (const item of arr(data?.[f.key])) fields(f.itemFields, item);
    }
  };
  add(doc?.settings?.logo);
  add(doc?.settings?.favicon);
  for (const m of arr(doc?.menus)) add(m?.href);
  add(doc?.header?.ctaPrimary?.href);
  add(doc?.header?.ctaSecondary?.href);
  for (const sec of arr(doc?.sections)) {
    const type = sec?.type;
    if (typeof type === 'string' && Object.hasOwn(SECTION_TYPES, type)) fields(SECTION_TYPES[type].fields, sec.data);
  }
  for (const l of arr(doc?.footer?.links)) add(l?.href);
  add(doc?.floatCta?.href);
  return out;
}

function uniqueIds(list, path) {
  const seen = new Set();
  for (const x of list) {
    if (seen.has(x.id)) throw bad(path, `id "${x.id}"가 겹쳐요`);
    seen.add(x.id);
  }
}

/** 저장할 문서를 검사하고 정리된 사본을 돌려줍니다. 정의에 없는 값은 버립니다. options.legacySrc: 이미지·링크 주소의 새 규칙만 건너뜀 (백업 되돌리기 전용). */
export function validateDoc(doc, { legacySrc = false } = {}) {
  const before = skipImageSrcRule;
  skipImageSrcRule = Boolean(legacySrc);
  try { return validateDocChecked(doc); } finally { skipImageSrcRule = before; }
}

function validateDocChecked(doc) {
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
    logo: link(s.logo, 'settings.logo'),
    favicon: link(s.favicon, 'settings.favicon'),
    theme,
    font: { family: s.font.family, baseSize },
  };

  const menusIn = Array.isArray(doc.menus) ? doc.menus : [];
  if (menusIn.length > 12) throw bad('menus', '메뉴는 12개까지예요');
  const menus = menusIn.map((m, i) => ({
    id: text(m?.id, `menus[${i}].id`, 40, { min: 1 }),
    label: text(m?.label, `menus[${i}].label`, 20, { min: 1 }),
    href: link(m?.href, `menus[${i}].href`) || '#',
    newTab: bool(m?.newTab),
    visible: m?.visible !== false,
  }));
  uniqueIds(menus, 'menus');

  const h = doc.header || {};
  const header = {
    ctaPrimary: { label: text(h.ctaPrimary?.label, 'header.ctaPrimary.label', 20), href: link(h.ctaPrimary?.href, 'header.ctaPrimary.href') },
    ctaSecondary: { label: text(h.ctaSecondary?.label, 'header.ctaSecondary.label', 20), href: link(h.ctaSecondary?.href, 'header.ctaSecondary.href') },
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
    links: linksIn.map((l, i) => ({ label: text(l?.label, `footer.links[${i}].label`, 20, { min: 1 }), href: link(l?.href, `footer.links[${i}].href`) || '#' })),
    copyright: text(ft.copyright, 'footer.copyright', 100),
    credit: text(ft.credit, 'footer.credit', 40),
  };
  const fc = doc.floatCta || {};
  const floatCta = { label: text(fc.label, 'floatCta.label', 20), href: link(fc.href, 'floatCta.href'), visible: fc.visible !== false };
  return { settings, menus, header, sections, footer, floatCta };
}

// ----------------------------------------------------------------- 승인 흐름

function draftRow(db) {
  return db.prepare('select * from content_draft where id=1').get();
}

function assertCan(admin, perm) {
  if (!admin || !can(admin.role, perm)) throw new HttpError(403, 'forbidden', '이 작업을 할 권한이 없습니다.');
}

/**
 * 승인 대기 요청 하나를 가리키는 확인값: 본문 해시(request_hash) + 요청자 + 요청 시각 + 메모를 한 번에 해시한다 (DB 열은 늘리지 않고 그때그때 계산).
 * 요청이 취소되고 같은 본문이 다른 메모·요청자·시각으로 다시 올라오면 값이 달라져서, 옛 화면의 [요청 취소]·[반려]·[승인] 이 새 요청에 먹히지 않는다.
 * 요청 시각은 nextStamp 로 매겨서 저장·요청·취소·승인·반려 어느 것보다도 늘 늦다. 그래서 같은 요청자가 같은 본문·같은 메모로 취소 뒤 바로 다시 올려도 값이 다르다.
 * DB 의 request_hash 는 본문이 맞는지 보는 값으로 그대로 둔다.
 */
function requestTokenOf(row) {
  return sha(j([row.request_hash, row.requested_by, row.requested_at, row.request_memo]));
}

const CLEAR_REQUEST = 'requested_by=null, request_memo=null, requested_at=null, request_snapshot=null, request_hash=null';

// 초안의 상태가 바뀔 때마다(저장·요청·취소·승인·반려·지난 버전 불러오기) updated_at 은 반드시 앞선 값보다 커진다 (같은 ms 에 일어난 두 번도 서로 다른 값이 되어, 화면이 가진 값과 비교할 수 있다).
// 승인 요청의 요청 시각(requested_at)도 이 값을 쓴다. 같이 updated_by 에도 그 일을 한 관리자를 적는다 (승인 화면의 '마지막 변경 <시각> <이름>').
const nextStamp = (row, now) => Math.max(now, Number(row.updated_at) + 1);

/**
 * 초안을 덮어쓰는 API(저장·지난 버전 불러오기)가 받는 '화면이 본 초안의 기준 시각'이 있는지 본다.
 * 없거나(undefined·null·빈 글자) 숫자로 읽을 수 없으면 400 base_required — 값 없이 덮어쓰는 길을 없앤다. 라우트가 서비스를 부르기 전에 쓴다.
 * (서비스 함수 자체는 값이 없어도 동작한다: 시드·시험처럼 서버 안에서 직접 부르는 곳이 있다.)
 */
export function requireBase(value) {
  const ok = (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)));
  if (!ok) throw new HttpError(400, 'base_required', '화면을 새로 고친 뒤 다시 저장해 주세요.');
  return Number(value);
}

// 값이 있고 지금 초안과 다르면 저장하지 않고 409 (값이 없으면 비교하지 않는다 — 없는 것을 거절하는 일은 requireBase 가 한다).
function assertBaseMatches(row, baseUpdatedAt) {
  if (baseUpdatedAt !== undefined && baseUpdatedAt !== null && Number(baseUpdatedAt) !== Number(row.updated_at)) {
    throw new HttpError(409, 'draft_changed', '그 사이 초안이나 승인 요청 상태가 바뀌었어요. 새로 고친 뒤 다시 시도해 주세요.');
  }
}

/** baseUpdatedAt: 편집 화면이 마지막으로 받은 초안의 updated_at. 값이 있고 지금 초안과 다르면 저장하지 않고 409. */
export function saveDraft(db, adminId, doc, now = Date.now(), baseUpdatedAt = undefined) {
  const row = draftRow(db);
  if (row.status === 'pending') throw new HttpError(409, 'draft_locked', '승인 대기 중이라 수정할 수 없어요. 요청을 취소하면 다시 수정할 수 있어요.');
  assertBaseMatches(row, baseUpdatedAt);
  const clean = validateDoc(doc);
  db.prepare("update content_draft set doc=?, status='editing', review_comment=null, updated_by=?, updated_at=? where id=1").run(j(clean), adminId, nextStamp(row, now));
  return clean;
}

/** 승인 요청에 보관하는 본문: 초안을 정리(validateDoc)해 글자로 만든 것. 요청할 때와 되돌린 뒤 확인할 때 같은 계산을 쓴다. */
function snapshotOf(doc, options) {
  return j(validateDoc(pj(doc, {}), options));
}

/** baseUpdatedAt: 승인 화면이 본 초안의 updated_at. 값이 있고 지금 초안과 다르면 요청하지 않고 409 draft_changed (saveDraft 와 같다). */
// 승인 요청·승인·복원의 메모는 화면의 입력 칸(approvals.js, maxlength 300)과 같은 300자까지 그대로 저장한다. 넘으면 말없이 자르지 않고 400 invalid_memo.
const MEMO_MAX = 300;
function cleanMemo(memo) {
  if (memo === undefined || memo === null || memo === '') return '';
  if (typeof memo !== 'string' || [...memo].length > MEMO_MAX) throw new HttpError(400, 'invalid_memo', `메모는 ${MEMO_MAX}자 안으로 적어 주세요.`);
  return memo;
}

export function requestApproval(db, adminId, memo = '', now = Date.now(), baseUpdatedAt = undefined) {
  const memoText = cleanMemo(memo);
  const row = draftRow(db);
  if (row.status === 'pending') throw new HttpError(409, 'already_pending', '이미 승인 대기 중이에요.');
  assertBaseMatches(row, baseUpdatedAt);
  const snapshot = snapshotOf(row.doc);
  // 게시본과 비교할 때: 게시본에 지금의 검사에 걸리는 옛 값이 있어도 새 요청이 영영 막히지 않게, 검사를 통과하지 못하는 게시본은 '다른 내용'으로 본다.
  let publishedClean = null;
  try { publishedClean = j(validateDoc(getPublished(db).doc)); } catch (err) { if (!(err instanceof HttpError) || err.code !== 'invalid_doc') throw err; }
  if (snapshot === publishedClean) throw new HttpError(409, 'no_changes', '게시된 홈페이지와 달라진 점이 없어요.');
  const hash = sha(snapshot);
  const at = nextStamp(row, now);
  db.prepare(`update content_draft set status='pending', requested_by=?, request_memo=?, requested_at=?, request_snapshot=?, request_hash=?, review_comment=null, updated_by=?, updated_at=? where id=1`)
    .run(adminId, memoText, at, snapshot, hash, adminId, at);
  return { requestHash: requestTokenOf(draftRow(db)) }; // 바로 승인하는 길(자체 승인)에서 화면이 이 값을 그대로 보낸다
}

/** 승인·반려·취소 요청에 화면이 본 요청의 확인값(requestHash)이 있는지 본다. 없으면 400 (라우트가 서비스를 부르기 전에 쓴다). */
export function requireRequestHash(value) {
  if (typeof value !== 'string' || !value) throw new HttpError(400, 'request_hash_required', '요청의 확인값이 없어요. 화면을 새로 고친 뒤 다시 시도해 주세요.');
  return value;
}

/** 화면이 본 요청의 확인값이 지금 대기 중인 요청의 것과 다르면 409 request_changed (게시·반려하지 않는다). 값이 없으면 비교하지 않는다 — 없는 것은 requireRequestHash 가 거절한다. */
export function assertRequestSeen(current, seen) {
  if (seen !== undefined && seen !== current) {
    throw new HttpError(409, 'request_changed', '그 사이 승인 요청이 바뀌었어요. 새로 고친 뒤 내용을 다시 확인해 주세요.');
  }
}

/**
 * 승인 대기 초안의 보관한 요청 본문이 초안을 정리한 것과 같고 해시가 맞는지 본다. 어긋났으면(백업 되돌리기가 어긋난 값을 들여왔을 수 있다)
 * 그 요청을 비우고 편집 상태로 돌린다 (cancelRequest 와 같은 열). 거절하지 않는다 — 초안 내용은 그대로 둔다. 돌렸으면 true.
 * 트랜잭션 안에서 부른다.
 */
export function releaseBrokenRequest(db, options = undefined) {
  const row = draftRow(db);
  if (!row || row.status !== 'pending') return false;
  const ok = typeof row.request_snapshot === 'string' && row.request_snapshot === snapshotOf(row.doc, options) && sha(row.request_snapshot) === row.request_hash;
  if (ok) return false;
  db.prepare(`update content_draft set status='editing', ${CLEAR_REQUEST} where id=1`).run();
  return true;
}

/** requestHash: 화면이 본 요청의 확인값. 값이 있고 지금 대기 중인 요청과 다르면 취소하지 않고 409 request_changed (값이 없으면 비교하지 않는다 — 없는 것은 라우트의 requireRequestHash 가 거절한다). */
export function cancelRequest(db, admin, requestHash = undefined, now = Date.now()) {
  const row = draftRow(db);
  if (row.status !== 'pending') throw new HttpError(409, 'not_pending', '승인 대기 중인 요청이 없어요.');
  assertRequestSeen(requestTokenOf(row), requestHash); // 화면이 옛 요청을 보고 있는지 먼저 본다 (그 사이 요청자가 바뀌었으면 403 이 아니라 409 로 다시 읽게 한다). 아래 권한 검사는 그대로 남는다
  if (admin.id !== row.requested_by && !can(admin.role, 'content.publish')) throw new HttpError(403, 'forbidden', '요청한 사람이나 승인자만 취소할 수 있어요.');
  db.prepare(`update content_draft set status='editing', ${CLEAR_REQUEST}, updated_by=?, updated_at=? where id=1`).run(admin.id, nextStamp(row, now));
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

/** requestHash: 승인 화면이 본 요청의 확인값. 지금 대기 중인 요청과 다르면 게시하지 않고 409 request_changed (값이 없으면 비교하지 않는다). */
export function approve(db, admin, memo = '', now = Date.now(), requestHash = undefined) {
  assertCan(admin, 'content.publish');
  const memoText = cleanMemo(memo);
  return tx(db, () => {
    const row = draftRow(db);
    if (row.status !== 'pending') throw new HttpError(409, 'not_pending', '승인 대기 중인 요청이 없어요.');
    assertRequestSeen(requestTokenOf(row), requestHash);
    if (!row.request_snapshot || sha(row.request_snapshot) !== row.request_hash) {
      throw new HttpError(409, 'snapshot_mismatch', '요청된 내용이 바뀌었어요. 요청을 다시 받아 주세요.');
    }
    // 보관 본문을 지금의 입력 규칙(새 이미지 주소 규칙 포함)으로 다시 본다. 백업 되돌리기는 옛 주소를 받아 주므로, 되돌린 대기 요청이 규칙 밖의 값을 들고 있을 수 있다.
    // 통과하지 못하면 게시하지 않는다 (반려·취소는 그대로 된다).
    try { validateDoc(pj(row.request_snapshot, null)); } catch (err) {
      if (!(err instanceof HttpError) || err.code !== 'invalid_doc') throw err;
      throw new HttpError(409, 'request_invalid', `이 요청의 내용은 지금의 입력 규칙에 맞지 않아서 게시하지 않았어요 (${err.message}). [반려]하거나 요청을 취소한 뒤 고쳐서 다시 요청해 주세요.`);
    }
    const self = row.requested_by === admin.id;
    const note = [memoText || row.request_memo || '', self ? '(자체 승인)' : ''].filter(Boolean).join(' ');
    const version = publishSnapshot(db, { snapshot: row.request_snapshot, memo: note, requestedBy: row.requested_by, approvedBy: admin.id }, now);
    db.prepare(`update content_draft set status='editing', review_comment=null, ${CLEAR_REQUEST}, updated_by=?, updated_at=? where id=1`).run(admin.id, nextStamp(row, now));
    return { version };
  });
}

export function reject(db, admin, comment, now = Date.now(), requestHash = undefined) {
  assertCan(admin, 'content.publish');
  const c = String(comment ?? '').trim();
  if (!c || c.length > 300) throw new HttpError(400, 'invalid_comment', '반려 사유를 300자 안으로 적어 주세요.');
  const row = draftRow(db);
  if (row.status !== 'pending') throw new HttpError(409, 'not_pending', '승인 대기 중인 요청이 없어요.');
  assertRequestSeen(requestTokenOf(row), requestHash);
  db.prepare("update content_draft set status='rejected', review_comment=?, request_snapshot=null, request_hash=null, updated_by=?, updated_at=? where id=1").run(c, admin.id, nextStamp(row, now));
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

/** 지난 버전을 초안으로 불러온다 (지금 초안을 통째로 덮는다). baseUpdatedAt 은 saveDraft 와 같다. 새 updatedAt 을 돌려준다. */
export function loadVersionToDraft(db, adminId, no, now = Date.now(), baseUpdatedAt = undefined) {
  const row = draftRow(db);
  if (row.status === 'pending') throw new HttpError(409, 'draft_locked', '승인 대기 중이라 초안을 바꿀 수 없어요.');
  assertBaseMatches(row, baseUpdatedAt);
  const { doc } = getVersion(db, no);
  const updatedAt = nextStamp(row, now);
  db.prepare("update content_draft set doc=?, status='editing', updated_by=?, updated_at=? where id=1").run(j(doc), adminId, updatedAt);
  return { updatedAt };
}

/** basePublishedVersion: 화면이 본 지금 게시 버전 번호. 값이 있으면 지금 게시 버전과 같을 때만 게시하고 (한 트랜잭션), 다르면 409 published_changed. */
export function restoreVersion(db, admin, no, memo = '', now = Date.now(), basePublishedVersion = undefined) {
  assertCan(admin, 'content.publish');
  const memoText = cleanMemo(memo);
  const { doc, version: from } = getVersion(db, no);
  // 지난 버전도 게시 전에 지금의 검사를 거친다 (규칙이 생기기 전에 저장된 값이 공개 화면으로 되돌아오지 않게). 통과하지 못하면 게시하지 않는다.
  let clean;
  try { clean = validateDoc(doc); } catch (err) {
    if (err instanceof HttpError && err.code === 'invalid_doc') {
      throw new HttpError(400, 'version_invalid', `v${from} 은 지금의 입력 규칙에 맞지 않아서 게시하지 않았어요 (${err.message}). [초안으로 불러오기]로 고친 뒤 승인 요청해 주세요.`);
    }
    throw err;
  }
  return tx(db, () => {
    if (basePublishedVersion !== undefined && basePublishedVersion !== getPublished(db).version) {
      throw new HttpError(409, 'published_changed', '그 사이 게시된 버전이 바뀌었어요. 다시 확인해 주세요.');
    }
    return {
      version: publishSnapshot(db, {
        snapshot: j(clean), memo: [`v${from} 복원`, memoText].filter(Boolean).join(' · '), requestedBy: admin.id, approvedBy: admin.id, restoredFrom: from,
      }, now),
    };
  });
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
