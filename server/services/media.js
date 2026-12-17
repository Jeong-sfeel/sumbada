// 미디어(이미지) 보관함 — 업로드 기록·대체 텍스트·사용 위치·삭제
import { unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { HttpError, str, cutChars } from '../lib/http.js';
import { tx } from '../db.js';
import { isImageName, imageNameKey, isAllowedImageSrc } from '../lib/image-names.js';
import { docAddressValues } from './cms.js';

const urlOf = (filename) => `/uploads/media/${filename}`;

function toMedia(row) {
  return { id: row.id, url: urlOf(row.filename), filename: row.filename, originalName: row.original_name, mime: row.mime, size: row.size, alt: row.alt, uploadedBy: row.uploaded_by, createdAt: row.created_at };
}

export function addMedia(db, { filename, originalName, mime, size, alt = '', uploadedBy = null }, now = Date.now()) {
  const r = db.prepare('insert into media(filename, original_name, mime, size, alt, uploaded_by, created_at) values (?,?,?,?,?,?,?)')
    .run(filename, cutChars(originalName || filename, 200), mime, size, cutChars(alt || '', 120), uploadedBy, now);
  return toMedia(db.prepare('select * from media where id=?').get(r.lastInsertRowid));
}

export function listMedia(db) {
  return db.prepare('select * from media order by id desc').all().map(toMedia);
}

/**
 * 대체 텍스트를 고친다. baseAlt = 화면이 읽어 온 대체 텍스트: 값이 있으면 (undefined 가 아니면) 지금 저장된 글과 같을 때만 쓰고, 다르면 409 media_changed.
 * 읽기·비교·쓰기는 한 트랜잭션이다. (라우트는 baseAlt 가 없으면 400 base_required 로 막는다. 서버 안에서 직접 부르는 곳은 없어도 된다.)
 */
export function updateMediaAlt(db, id, alt, baseAlt = undefined) {
  const a = str(alt, { max: 120, field: 'alt', optional: true });
  tx(db, () => {
    const row = db.prepare('select alt from media where id=?').get(Number(id));
    if (!row) throw new HttpError(404, 'media_not_found', '이미지를 찾을 수 없어요.');
    if (baseAlt !== undefined && row.alt !== baseAlt) throw new HttpError(409, 'media_changed', '그 사이 다른 곳에서 이 이미지의 대체 텍스트가 바뀌었어요. 다시 확인해 주세요.');
    db.prepare('update media set alt=? where id=?').run(a, Number(id));
  });
  return a; // 저장된 글 (앞뒤 공백을 뗀 값)
}

// '사용 중' 판단. 두 겹으로 본다 (고침 8차-b R1, 9차).
// (가) 문서·글을 글자 그대로가 아니라 **값으로** 훑는다. 옛 백업에서 되살린 주소는 저장 규칙(isAllowedImageSrc)을 거치지 않았고, 브라우저는 주소 안의 탭·줄바꿈을 빼고, %61 같은 퍼센트 표기를 풀고, \ 를 / 로 읽는다.
//   그래서 홈페이지 문서(초안·게시본·승인 대기 보관본)의 모든 문자열 값과 글의 대표 이미지·본문마다, 탭·줄바꿈을 빼고 → 퍼센트 표기를 (더 풀리지 않을 때까지, 잘못된 표기는 그대로) 풀고 → \ 를 / 로 바꾸고 → 소문자로 만든 뒤
//   이미지의 **파일 이름**(대소문자 무시)이 들어 있는지 본다. 경로 전체가 아니라 이름만 본다: /uploads/./media/<이름>, https://<우리 호스트>/uploads/media/<이름>, 대문자 폴더, 이미 저장된 옛 값, 되돌리기로 들어온 값이 모두 잡힌다.
//   이름은 32자 안팎의 무작위 글자라 우연히 같은 글자가 들어 있을 일은 드물고, 있더라도 경고가 한 번 더 뜰 뿐이다 (쓰이는 이미지가 경고 없이 지워지는 쪽으로는 틀리지 않는다).
//   비교는 글자 그대로의 부분 문자열이다 (_ 는 와일드카드가 아니다). 글의 대표 이미지도 같다: ?v=2 나 #x 가 붙어도 공개 화면에는 그 이미지가 그려지므로 사용 중이다.
//   HTML 문자 참조(&#x2e;)는 풀지 않는다: 화면은 모든 글자를 escapeHtml/esc 로 내보내 그려질 때 풀리지 않는다 (site/render.js 의 url(), site/board.js 의 bodyHtml()). 그리는 쪽이 바뀌면 여기도 같이 본다.
// (나) **모르는 모양은 쓰이는 것으로 본다.** 이미지 주소 칸(홈페이지 문서에서 validateDoc 이 이미지 주소로 검사하는 칸, 글의 대표 이미지)에 지금의 저장 규칙을 통과하지 못하는 값이 하나라도 있으면,
//   그 값이 어떤 이미지를 가리키는지 이름으로는 알 수 없다. 그러면 모든 미디어 삭제에 '사용 중일 수 있어요' 경고를 걸고, 그 값이 공개 중인 문서(게시본)·글(게시된 글)에 있으면 공개 중으로 보아 승인자 확인을 건다.
// 문서를 훑는 코드는 어떤 모양의 저장값이 와도 던지지 않는다 (GET /media 가 던지면 목록 전체가 500 이 된다). JSON 이 아니면 글자 전체를 한 값으로 본다.
// 옛 게시 버전과 글의 수정본은 보지 않는다 (지금 화면에 그려지지 않는 보관본이라서).

export const UNCERTAIN_NOTE = '규칙에 맞지 않는 옛 이미지 주소가 있어 어떤 이미지를 쓰는지 확인할 수 없어요';

// 한도 (고침 10차): 퍼센트 표기는 32겹까지 풀고, 문서 안의 값은 깊이 100 까지 본다. 한도에 걸린 값은 건너뛰지 않고 '모르는 모양' 으로 다룬다 (경고가 뜨는 안전한 쪽).
const MAX_DECODE_LAYERS = 32;
const MAX_DEPTH = 100;
const decodeOnce = (t) => t.replace(/%([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

/** 브라우저가 주소를 읽는 대로 글을 정리한다 (위 (가)). key = 소문자 열쇠 글, exhausted = 32겹을 풀고도 더 풀리는 글이라 끝까지 못 풀었다. */
function decodeForUsage(value) {
  let t = String(value).replace(/[\t\n\r]/g, '');
  let exhausted = false;
  for (let i = 0; ; i += 1) {
    const next = decodeOnce(t);
    if (next === t) break;
    if (i >= MAX_DECODE_LAYERS) { exhausted = true; break; }
    t = next;
  }
  return { key: imageNameKey(t.replace(/\\/g, '/')), exhausted };
}

/** 브라우저가 주소를 읽는 대로 글을 정리해 소문자 열쇠 글로 만든다 (위 (가)). 한도에 걸렸는지는 decodeForUsage 가 알려 준다. */
export const normalizeForUsage = (value) => decodeForUsage(value).key;

/** JSON 안의 모든 문자열 값 (키는 빼고). 어떤 모양이어도 던지지 않는다. 깊이 100 을 넘는 곳은 보지 못하므로 state.truncated 를 켠다. */
function stringsOf(value, state = { out: [], truncated: false }, depth = 0) {
  if (depth > MAX_DEPTH) { state.truncated = true; return state; } // 깊이를 먼저 본다: 깊이 100 을 넘는 곳에는 숫자·참거짓·null·빈 객체여도 무엇이 있는지 모르는 모양이다
  if (value === null || value === undefined || (typeof value !== 'string' && typeof value !== 'object')) return state;
  if (typeof value === 'string') state.out.push(value);
  else for (const v of Array.isArray(value) ? value : Object.values(value)) stringsOf(v, state, depth + 1);
  return state;
}

/** 저장된 문서 글자 하나를 훑을 수 있는 모양으로: { corpus: 값마다 정리해 줄바꿈으로 이은 글, unknown: 규칙에 맞지 않는 주소 칸이 있는가 } */
function docEntry(text) {
  if (typeof text !== 'string' || !text) return { corpus: '', unknown: false };
  let doc = null;
  let state;
  try { doc = JSON.parse(text); state = stringsOf(doc); } catch { state = { out: [text], truncated: false }; }
  const decoded = state.out.map(decodeForUsage);
  // 모르는 모양: ① 주소 칸의 값이 문자열이 아니거나 저장 규칙을 통과하지 못한다 ② 깊이 한도에 걸렸다 ③ 퍼센트 표기가 한도(32겹)까지 풀리고도 남았다
  let unknown = state.truncated || decoded.some((d) => d.exhausted);
  try { unknown = unknown || docAddressValues(doc).some((v) => typeof v !== 'string' || !isAllowedImageSrc(v)); } catch { unknown = true; }
  return { corpus: decoded.map((d) => d.key).join('\n'), unknown };
}

/** 한 번의 요청에서 쓰는 '훑을 거리'. 문서·글을 한 번만 읽고 정리한다 (GET /media 는 이미지마다 mediaUsage 를 부르므로 이 값을 함께 쓴다). */
export function usageIndex(db) {
  const draftRow = db.prepare('select doc, request_snapshot from content_draft where id=1').get();
  const v = Number(db.prepare("select value from site_state where key='published_version'").get()?.value || 0);
  const pubRow = db.prepare('select doc from content_versions where version_no=?').get(v);
  const posts = db.prepare('select id, title, status, cover_image, body from posts order by id').all().map((p) => {
    const cover = String(p.cover_image ?? '');
    const c = decodeForUsage(cover);
    const b = decodeForUsage(p.body ?? '');
    return { id: p.id, title: p.title, live: p.status === 'published', cover: c.key, body: b.key, unknown: (cover.trim() !== '' && !isAllowedImageSrc(cover)) || c.exhausted || b.exhausted };
  });
  return { draft: docEntry(draftRow?.doc), published: docEntry(pubRow?.doc), snapshot: docEntry(draftRow?.request_snapshot), posts };
}

/** 주소(또는 이름)에서 파일 이름만 뽑아 소문자 열쇠로 만든다. */
const keyOf = (url) => imageNameKey(String(url).split(/[?#]/)[0].split(/[/\\]/).pop());

/** 글의 위치 글자: 번호·제목·공개 여부 (공개 중인 글만 ' (공개 중)' 이 붙는다). 글이 공개되면 글자가 달라져 확인값(usageToken)도 달라진다. */
const postLabel = (p) => `게시글 #${p.id} ${p.title}${p.live ? ' (공개 중)' : ''}`;

// 위치는 칸이 나뉜 값 [종류, 번호, 제목, 공개 여부] 로 먼저 만들고 (확인값 usageToken 이 이것으로 만들어진다), 화면에 보이는 글자(usage·usageMaybe)는 그 값에서 만든다.
// 글자만으로 확인값을 만들면 제목 끝의 ' (공개 중)' 과 공개 표시가 구별되지 않는다.
const DOC_SLOTS = [['draft', '초안 홈페이지'], ['published', '게시된 홈페이지'], ['snapshot', '승인 대기 요청']]; // 승인 대기 요청: 초안에도 있어도 생략하지 않는다
const slotText = (s) => (s[0] === 'post' ? postLabel({ id: s[1], title: s[2], live: s[3] }) : DOC_SLOTS.find(([k]) => k === s[0])[1]);

function usageSlots(index, hit, flag) {
  const out = [];
  for (const [kind] of DOC_SLOTS) if (hit(index[kind])) out.push([kind]);
  for (const p of index.posts) if (flag(p)) out.push(['post', p.id, p.title, p.live]);
  return out;
}

/** 이미지 주소가 쓰인 곳 (초안·게시본·승인 대기 보관본·게시글). 확실히 쓰이는 곳만 말한다. 칸이 나뉜 값. */
function usageSure(index, url) {
  const key = keyOf(url);
  return usageSlots(index, (e) => e.corpus.includes(key), (p) => p.cover.includes(key) || p.body.includes(key));
}
/** 지금의 저장 규칙을 통과하지 못하는 이미지 주소가 든 곳 ((나): 어떤 이미지를 쓰는지 알 수 없는 곳). 칸이 나뉜 값. */
const usageUnsure = (index) => usageSlots(index, (e) => e.unknown, (p) => p.unknown);

export const mediaUsage = (db, url, index = usageIndex(db)) => usageSure(index, url).map(slotText);
export const mediaUsageMaybe = (db, index = usageIndex(db)) => usageUnsure(index).map(slotText);

/** 공개 중인 화면(게시된 홈페이지·게시된 글)에 쓰이는지. 규칙에 맞지 않는 주소가 공개 중인 곳에 있으면 (어떤 이미지인지 모르므로) 쓰이는 것으로 본다. */
export function usedOnLiveSite(db, url, index = usageIndex(db)) {
  const key = keyOf(url);
  if (index.published.corpus.includes(key) || index.published.unknown) return true;
  return index.posts.some((p) => p.live && (p.cover.includes(key) || p.body.includes(key) || p.unknown));
}

/**
 * 한 이미지의 '그 순간의 사용 상태'와 그 확인값 (고침 9차-b).
 * usageToken = 사용 위치 목록·모르는 모양(usageMaybe) 목록·공개 중인 화면에 쓰이는지를 묶어 만든 짧은 해시(16자). 화면이 경고를 띄운 순간의 값을 강제 삭제 때 되돌려 보내고, 서버는 지금 다시 계산한 값과 같은지 본다.
 */
export function usageState(db, url, index = usageIndex(db)) {
  const sure = usageSure(index, url);
  const unsure = usageUnsure(index);
  const usage = sure.map(slotText);
  const usageMaybe = unsure.map(slotText);
  const live = usedOnLiveSite(db, url, index);
  const usageToken = createHash('sha256').update(JSON.stringify([sure, unsure, live])).digest('hex').slice(0, 16); // 글자가 아니라 칸이 나뉜 값으로
  return { usage, usageMaybe, live, usageNote: usageMaybe.length ? UNCERTAIN_NOTE : null, usageToken };
}

// 파일 도구. 시험에서 바꿔 끼울 수 있게 deleteMedia 의 마지막 인자 io 로 받는다.
const REAL_IO = { unlinkSync };

/**
 * 이미지를 지운다. 순서: DB 줄을 먼저 지우고 (한 트랜잭션), 그 트랜잭션이 확정된 **뒤에** 파일을 지운다.
 * 두 단계로 나뉘어 있다: deleteMediaRow (표만 건드린다, 트랜잭션 안에서 부른다) → removeMediaFile (파일만 건드린다, 확정된 뒤에 부른다). deleteMedia 는 둘을 이어 주는 편의 함수다.
 * - 서버는 media 표에 줄이 있는 파일만 공개 주소로 내주고 백업에도 표가 가리키는 파일만 담는다. 그래서 줄이 지워진 순간부터 이 이미지는 더 열리지도, 백업에 들어가지도 않는다.
 * - DB 삭제가 실패하거나 확정이 실패하면 파일은 그대로 두고 오류를 낸다 (줄은 남고 파일만 없어지는 일이 없다).
 * - 대소문자만 다른 이름의 다른 줄이 남아 있으면 (같은 파일이다) 줄만 지우고 파일은 지우지 않는다 (file = null). 이 판단은 트랜잭션 안에서 한다. 로그 한 줄.
 * - 줄의 이름이 한 칸짜리 이미지 이름이 아니면 (이미 DB 에 이상한 값이 든 경우) 줄만 지우고 파일은 건드리지 않는다 (file = null). 저장된 이름과 다른 이름을 만들어 지우지 않는다.
 * - 파일 삭제가 실패하면 (이미 없는 경우는 빼고) 오류로 치지 않고 console.error 만 남긴다. 남은 파일은 서버가 내주지도 백업에 담지도 않는다.
 */
export function deleteMediaRow(db, id, force = false) {
  const row = db.prepare('select * from media where id=?').get(Number(id));
  if (!row) throw new HttpError(404, 'media_not_found', '이미지를 찾을 수 없어요.');
  const index = usageIndex(db);
  const { usage, usageMaybe, usageNote, usageToken } = usageState(db, urlOf(row.filename), index);
  if ((usage.length || usageMaybe.length) && !force) {
    // 확실히 쓰이는 곳이 있으면 '사용 중인 이미지예요', 모르는 모양만 있으면 '사용 중일 수 있어요'. 모르는 것을 쓰인다고 단정하지 않는다.
    const sure = usage.length ? `사용 중인 이미지예요: ${usage.join(', ')}` : '';
    const maybe = usageMaybe.length ? `${UNCERTAIN_NOTE} (${usageMaybe.join(', ')})` : '';
    const err = new HttpError(409, 'in_use', usage.length ? [sure, maybe].filter(Boolean).join('. 또한 ') : `사용 중일 수 있어요: ${maybe}`);
    err.usage = usage;
    err.usageMaybe = usageMaybe;
    err.usageNote = usageNote;
    err.usageToken = usageToken;
    throw err;
  }
  db.prepare('delete from media where id=?').run(row.id);
  // 대소문자만 다른 이름의 줄이 아직 남아 있으면 같은 파일이다 (윈도우·맥의 폴더). 그 줄이 쓰는 파일이므로 지우지 않는다. lower() 는 imageNameKey 와 같은 ASCII 소문자 변환이다.
  if (db.prepare('select 1 from media where lower(filename)=?').get(imageNameKey(row.filename))) {
    console.error(`[이미지 삭제] 이름이 대소문자만 다른 다른 줄이 같은 파일을 쓰고 있어 표의 줄만 지우고 파일은 지우지 않았어요: ${row.filename}`);
    return { usage, file: null };
  }
  if (!isImageName(row.filename)) {
    console.error(`[이미지 삭제] 이름이 이미지 이름 모양이 아니라 표의 줄만 지우고 파일은 건드리지 않았어요: ${row.filename}`);
    return { usage, file: null };
  }
  return { usage, file: row.filename };
}

/** 줄 삭제가 확정된 뒤에 파일을 지운다. file 이 null 이면 아무것도 하지 않는다. 실패는 (이미 없는 경우는 빼고) 로그만 남긴다. */
export function removeMediaFile(uploadsDir, file, io = {}) {
  if (!file) return;
  const fs = { ...REAL_IO, ...io };
  const path = join(uploadsDir, 'media', file);
  try {
    fs.unlinkSync(path);
  } catch (err) {
    if (err?.code !== 'ENOENT') console.error(`[이미지 삭제] 표에서는 지웠지만 파일을 지우지 못했어요 (공개 주소로는 열리지 않아요): ${path} (${err?.code || err?.message})`);
  }
}

export function deleteMedia(db, uploadsDir, id, force = false, io = {}) {
  const { usage, file } = tx(db, () => deleteMediaRow(db, id, force));
  removeMediaFile(uploadsDir, file, io);
  return { usage };
}
