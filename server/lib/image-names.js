// 업로드 이미지의 이름·경로 모양. 앱이 스스로 쓰는 모양(폴더 구분자 없는 한 칸 이름)만 '맞는 이름'으로 본다.
// 백업에 담기, 되돌리기 검사, 파일 지우기가 모두 이 한 곳의 규칙을 쓴다.
const NAME_RE = /^[A-Za-z0-9._-]+$/;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif)$/i;
const PROFILE_PREFIX = '/uploads/profile/';

/**
 * 이름·경로를 '같은 파일인지' 비교할 때 쓰는 키: ASCII 대문자만 소문자로 바꾼다 (SQLite 의 lower() 와 똑같다 — 그래서 SQL 로 `lower(칸) = ?` 에 이 키를 넘겨도 JS 비교와 결과가 같다).
 * 윈도우·맥의 폴더에서는 대소문자만 다른 이름이 같은 파일이라, 되돌리기의 중복 검사와 파일 지우기 전의 '아직 쓰는 줄이 있는가' 가 모두 이 키를 쓴다.
 * (toLowerCase() 는 켈빈 기호 같은 ASCII 밖 글자도 바꿔서 SQLite 와 달라지므로 쓰지 않는다. 이미지 이름 규칙은 ASCII 만 받는다.)
 */
export function imageNameKey(name) {
  return String(name).replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/** 대소문자만 다른 이름도 같은 이름으로 본다. */
export function sameImageName(a, b) {
  return imageNameKey(a) === imageNameKey(b);
}

/** 영문·숫자·._- 만으로 된 한 칸짜리 이미지 이름(점으로 시작하지 않고 이미지 확장자)이면 true. */
export function isImageName(name) {
  return typeof name === 'string' && NAME_RE.test(name) && !name.startsWith('.') && IMAGE_EXT.test(name);
}

/** photo_path 가 정확히 /uploads/profile/<맞는 이름> 이면 그 이름, 아니면 null. */
export function profileNameOf(path) {
  if (typeof path !== 'string' || !path.startsWith(PROFILE_PREFIX)) return null;
  const name = path.slice(PROFILE_PREFIX.length);
  return isImageName(name) ? name : null;
}

const PROFILE_ONE_PIECE = /^\/uploads\/profile\/([^/]+)$/;

/**
 * 백업의 표(tables)에서 '화면의 백업 되돌리기가 거절할' 이미지 이름·사진 경로를 찾아 [{ value, reason }] 로 돌려줍니다. 비어 있으면 되돌릴 수 있는 백업입니다.
 * 백업을 만들 때(그 값을 missingImages 와 로그로 알림)와 되돌릴 때(하나라도 있으면 거절)가 이 함수 하나를 함께 씁니다.
 * - media.filename: 한 칸짜리 이미지 이름이 아니면 'shape', 같은 이름이 앞에 있으면 (대소문자만 달라도 같은 이름으로 본다 — 윈도우 폴더에서는 같은 파일이다) 'duplicate'.
 * - users.photo_path (회원 표가 든 표만): 비어 있지 않은데 정확히 /uploads/profile/<맞는 이름> 이 아니면 'shape', 앞의 회원과 같은 경로면 'duplicate'.
 * value 는 알릴 이름이다: media/<이름>, 이름만 틀린 /uploads/profile/<이름> 은 profile/<이름>, 그 밖의 사진 경로는 값 그대로.
 * 읽을 수 없는 행(객체가 아님)은 여기서 건너뛴다 (되돌리기의 행 검사가 따로 멈춘다).
 */
export function imageNameProblems(tables) {
  const out = [];
  const seenMedia = new Set();
  for (const row of Array.isArray(tables?.media) ? tables.media : []) {
    if (!row || typeof row !== 'object') continue;
    const value = `media/${String(row.filename ?? '')}`;
    if (!isImageName(row.filename)) { out.push({ value, reason: 'shape' }); continue; }
    const key = imageNameKey(row.filename);
    if (seenMedia.has(key)) out.push({ value, reason: 'duplicate' });
    else seenMedia.add(key);
  }
  if (!Array.isArray(tables?.users)) return out;
  const seenPhoto = new Set();
  for (const row of tables.users) {
    if (!row || typeof row !== 'object') continue;
    const path = row.photo_path;
    if (path === null || path === undefined || path === '') continue;
    if (!profileNameOf(path)) {
      const piece = typeof path === 'string' ? PROFILE_ONE_PIECE.exec(path) : null;
      out.push({ value: piece ? `profile/${piece[1]}` : String(path), reason: 'shape' });
      continue;
    }
    const key = imageNameKey(path);
    if (seenPhoto.has(key)) out.push({ value: path, reason: 'duplicate' });
    else seenPhoto.add(key);
  }
  return out;
}

// ----------------------------------------------------------------------------- 저장하는 이미지 주소의 모양
// 글의 대표 이미지, 홈페이지 문서의 이미지·링크 칸, 로고·파비콘처럼 '주소'가 저장되는 자리가 이 한 곳의 규칙을 쓴다.
// 미디어 보관함의 '사용 중' 판단은 저장된 글자 안에 /uploads/media/<이름> 이 그대로 들어 있는지를 본다. 그런데 브라우저는 /uploads/./media/<이름>, /uploads/media/../media/<이름>, 역슬래시, %2e, 글자 사이의 탭·줄바꿈을
// 요청하기 전에 풀어서 같은 주소로 만든다. 그런 표기가 저장되면 이미지가 쓰이는데 '사용 중' 판단이 놓친다. 그래서 저장할 때 그 길을 없앤다.
// 규칙: 브라우저가 풀고 나서 이 서버의 /uploads/ 아래를 가리키는 주소는, 적힌 글자가 **대소문자까지 정확히** /uploads/media/<한 칸짜리 이미지 이름> (뒤에 ?·# 꼬리만 허용) 일 때만 받는다.
// 그 밖의 주소(/assets/…, 다른 사이트의 http(s) 주소, #앵커)는 이 규칙이 보지 않는다. 다른 사이트의 주소는 이 서버의 /uploads/ 가 아니다 (서버는 자기 도메인 이름을 알지 못해, 자기 도메인의 절대 주소로 적은 /uploads/./media/… 는 막지 못한다).
const SRC_BASE = 'http://sumbada.invalid';
const UPLOADS_RESOLVED = /^\/uploads(?:\/|$)/i; // 서버는 폴더 이름의 대소문자를 가리지 않고 내준다 (/UPLOADS/MEDIA/<이름> 도 200). 그래서 '풀어 본 경로가 /uploads 인가'는 대소문자를 가리지 않고 본다
const MEDIA_SRC = /^\/uploads\/media\/([^/?#]+)(?:[?#].*)?$/; // 적힌 글자는 대소문자까지 정확히 (폴더 이름의 i 를 뗐다: /UPLOADS/MEDIA/… 는 거절). 파일 이름의 확장자만 isImageName 이 대소문자를 가린다

export const IMAGE_SRC_MESSAGE = '이미지 주소는 /uploads/media/<이미지 이름> 모양이어야 해요 (뒤에 ?v=2 나 #x 는 붙일 수 있어요). 미디어 보관함의 [주소 복사]로 받은 주소를 그대로 써 주세요.';

/** 저장해도 되는 주소면 true. 비어 있거나 이 서버의 /uploads/ 가 아니면 true, /uploads/ 를 가리키면 정확히 /uploads/media/<이미지 이름>(?…|#…) 일 때만 true. */
export function isAllowedImageSrc(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return true;
  let resolved;
  try { resolved = new URL(raw, SRC_BASE); } catch { return true; } // 주소로 읽을 수 없는 글자는 브라우저도 이 서버의 파일로 읽지 않는다
  if (resolved.origin !== SRC_BASE) return true; // 다른 사이트·다른 종류의 주소
  if (!UPLOADS_RESOLVED.test(resolved.pathname)) return true;
  const m = MEDIA_SRC.exec(raw);
  return Boolean(m) && isImageName(m[1]);
}
