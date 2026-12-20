// 백업·복원
// - 관리자 계정·세션·인증번호는 JSON 백업에는 넣지 않습니다. DB 스냅샷(.db)은 DB 전체 복사라 모두 들어 있습니다.
// - 복원할 때는 DB 를 건드리기 전의 검사를 지난 뒤 현재 상태를 backups/ 에 자동 저장합니다 (그 뒤에 되돌리기가 멈춰도 그 파일은 남습니다).
import { readdirSync, readFileSync, writeFileSync, statSync, unlinkSync, mkdirSync, existsSync, renameSync, openSync, fsyncSync, closeSync, linkSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { HttpError } from '../lib/http.js';
import { isImageName, profileNameOf, imageNameProblems } from '../lib/image-names.js';
import { j, pj, tx, bumpDbEpoch, bumpRestoreEpoch } from '../db.js';
import { renewDataMarker, readDataMarker } from './data-marker.js';
import { validateDoc, releaseBrokenRequest } from './cms.js';
import { purgeOldInquiries } from './inquiries.js';
import { effectiveVerifyMode, deletePendingVerifications, clearPendingPlainCodes } from './verification.js';
import { DEFAULT_SETTINGS, validateSettingsPatch } from './settings.js';
import { VENUE_SAME_KEYS } from './places.js';
import { enforceFeeOffRule } from './connections.js';

export const CONTENT_TABLES = ['content_draft', 'content_versions', 'site_state', 'venues', 'app_settings', 'media', 'posts', 'post_revisions'];
// 부모 → 자식 순서 (넣을 때 이 순서, 지울 때 반대 순서)
export const MEMBER_TABLES = ['users', 'pref_weights', 'interview_messages', 'learning_events', 'decisions', 'daily_picks', 'matches', 'messages',
  'appointments', 'feedback', 'reports', 'blocks', 'inquiries', 'demo_queue'];
// 연결 요금 표 둘: 회원 쪽 표지만 위 '모두 있거나 하나도 없거나' 검사에는 넣지 않는다 (이 표가 생기기 전에 만든 회원 백업도 되돌릴 수 있게).
// 회원 표와 함께만, 둘이 함께만 받는다. 회원 표를 되돌릴 때는 백업에 있든 없든 먼저 비운다.
export const OPTIONAL_MEMBER_TABLES = ['connections', 'connection_payments'];
// 회원 표를 넣는 순서: 연결 표 둘은 matches 바로 뒤
const MEMBER_ORDER = [...MEMBER_TABLES.slice(0, MEMBER_TABLES.indexOf('matches') + 1), ...OPTIONAL_MEMBER_TABLES, ...MEMBER_TABLES.slice(MEMBER_TABLES.indexOf('matches') + 1)];
const MAX_FILE_BYTES = 50 * 1024 * 1024;

function stamp(now) {
  return new Date(now + 9 * 3600000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15); // KST YYYYMMDD-HHmmss
}

// 서버가 backups/ 에 만드는 JSON 백업 파일 이름 (stamp() 형식). 같은 초에 또 만들면 -2, -3 … 이 붙는다 (최대 -999).
// 목록과 내려받기가 이 검사 하나를 함께 쓴다.
const BACKUP_FILE_RE = /^(auto|pre-restore|pre-reset)-(\d{8}-\d{6})(?:-(\d{1,3}))?\.json$/;
const MAX_NAME_SUFFIX = 999;
const BACKUP_KIND_LABELS = { auto: '자동', 'pre-restore': '복원 직전', 'pre-reset': '초기화 직전' };

/** 서버가 만든 백업 파일 이름이면 종류 이름('자동'·'복원 직전'·'초기화 직전')을, 아니면 null 을 돌려줍니다. */
export function backupFileKind(name) {
  const m = BACKUP_FILE_RE.exec(String(name));
  return m ? BACKUP_KIND_LABELS[m[1]] : null;
}

/** 백업 파일 이름을 오래된 것부터 세우는 비교 함수 (시각, 같은 시각이면 붙은 번호 순. 글자 순으로 세면 -10 이 -2 보다 앞서 버린다). */
export function compareBackupNames(a, b) {
  const ma = BACKUP_FILE_RE.exec(String(a));
  const mb = BACKUP_FILE_RE.exec(String(b));
  if (!ma || !mb) return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  if (ma[2] !== mb[2]) return ma[2] < mb[2] ? -1 : 1;
  return Number(ma[3] ?? 1) - Number(mb[3] ?? 1);
}

/**
 * 백업에 담을 이미지: 같은 스냅샷에서 읽은 표가 가리키는 파일만 (media.filename, 회원 포함이면 users.photo_path).
 * 폴더에 남아 있어도 표에 줄이 없는 파일(지우다 만 파일·옛 프로필 사진)은 담지 않는다. 되돌릴 수 없는 이름(한 칸짜리 이미지 이름이 아님)은 담지 않는다.
 * 그런 이름과 되돌리기가 거절할 다른 값(같은 이름이 두 줄 등)은 imageNameProblems 가 찾아 buildBackup 이 missingImages 로 알린다.
 */
export function referencedImages(tables, includeMembers, uploadsDir) {
  const out = new Map();
  const add = (kind, name) => { if (isImageName(name)) out.set(`${kind}/${name}`, join(uploadsDir, kind, name)); };
  for (const r of tables.media) add('media', r.filename);
  if (includeMembers) for (const u of tables.users) { const name = profileNameOf(u.photo_path); if (name) add('profile', name); }
  return [...out].map(([key, path]) => ({ key, path }));
}

const BUILD_ATTEMPTS = 3;

/** 표가 가리키는 이미지 파일 값 (users.photo_path·media.filename). 파일을 읽은 뒤 다시 읽어, 표를 읽은 때와 같은지 본다. */
function imageRefs(db, includeMembers) {
  const refs = db.prepare('select filename from media order by id').all().map((r) => `media:${r.filename}`);
  if (includeMembers) for (const r of db.prepare('select id, photo_path from users order by id').all()) refs.push(`user:${r.id}:${r.photo_path ?? ''}`);
  return JSON.stringify(refs);
}

export function buildBackup(db, { includeMembers = false, uploadsDir }, now = Date.now()) {
  const names = includeMembers ? [...CONTENT_TABLES, ...MEMBER_ORDER] : CONTENT_TABLES;
  // 표를 읽은 뒤 이미지 폴더를 읽는 사이에 다른 연결이 사진을 바꾸거나 이미지를 지우면, 표는 옛 파일을 가리키는데 파일은 새것만 남는다.
  // 그래서 파일을 다 읽은 뒤 표가 가리키는 값을 다시 읽어 보고, 달라졌으면 처음부터 다시 만든다 (최대 BUILD_ATTEMPTS 번).
  for (let attempt = 1; attempt <= BUILD_ATTEMPTS; attempt++) {
    const tables = {};
    let before;
    // 모든 표를 한 읽기 트랜잭션 안에서 읽는다. DB 는 WAL 방식(openDb)이라 읽기 트랜잭션은 첫 읽기 시점의 스냅샷을 끝까지 보므로,
    // 서버를 켠 채 다른 연결(npm run backup)이 중간에 쓰더라도 표들이 한 시점으로 맞는다.
    tx(db, () => {
      for (const t of names) tables[t] = db.prepare(`select * from ${t}`).all();
      before = imageRefs(db, includeMembers);
    });
    const wanted = referencedImages(tables, includeMembers, uploadsDir);
    // 되돌리기(restoreBackup)가 거절할 이름·경로: 되돌리기와 같은 imageNameProblems 로 찾는다. 이름이 틀려 담지 못한 것과, 담았어도 되돌릴 수 없는 것(같은 이름 두 줄 등)이 모두 들어 있다.
    const problems = imageNameProblems(tables);
    const notPacked = problems.filter((p) => p.reason === 'shape').map((p) => p.value);
    const files = {};
    const fileMissing = []; // 표는 가리키는데 서버에 파일이 없어 담지 못한 이미지. 값이 그대로면 원래부터 그런 것이고, 값이 바뀌었으면 아래에서 처음부터 다시 만든다.
    let filesSkipped = false;
    const sized = [];
    for (const f of wanted) {
      try { sized.push({ ...f, size: statSync(f.path).size }); } catch (err) {
        if (err?.code !== 'ENOENT') throw err;
        fileMissing.push(f.key);
      }
    }
    if (sized.reduce((s, f) => s + f.size, 0) <= MAX_FILE_BYTES) {
      for (const f of sized) {
        try { files[f.key] = readFileSync(f.path).toString('base64'); } catch (err) {
          if (err?.code !== 'ENOENT') throw err;
          fileMissing.push(f.key);
        }
      }
    } else filesSkipped = true;
    if (tx(db, () => imageRefs(db, includeMembers)) === before) {
      const unpacked = [...notPacked, ...fileMissing];
      if (unpacked.length) {
        console.error(`[백업] 파일이 없거나 이름이 맞지 않아 담지 못한 이미지 ${unpacked.length}개: ${unpacked.join(', ')}`);
      }
      if (filesSkipped) {
        console.error('[백업] 이미지 파일의 합계가 50MB 한도를 넘어 이미지를 모두 뺐어요 (표와 글은 모두 담겼어요). 이 백업만으로는 이미지를 되살릴 수 없으니 uploads 폴더를 따로 보관해 주세요.');
      }
      const unrestorable = problems.map((p) => p.value);
      if (unrestorable.length) {
        console.error(`[백업] 이 백업은 이미지 이름·사진 경로가 맞지 않는 줄이 있어 화면의 [백업으로 되돌리기] 로는 되돌릴 수 없어요: ${unrestorable.join(', ')}`);
      }
      const missing = [...new Set([...unrestorable, ...fileMissing])];
      return { format: 'sumbada-backup', version: 1, createdAt: now, includesMembers: includeMembers, tables, files, filesSkipped, missingImages: missing };
    }
  }
  throw new HttpError(409, 'backup_unstable', '백업을 만드는 동안 이미지가 계속 바뀌었어요. 잠시 뒤 다시 실행해 주세요.');
}

function columnsOf(db, table) {
  return new Set(db.prepare(`pragma table_info(${table})`).all().map((c) => c.name));
}

export { VENUE_SAME_KEYS };
const TABLE_LABELS = { appointments: '약속', venues: '장소', matches: '매칭', users: '회원', messages: '대화', feedback: '후기', posts: '게시글', post_revisions: '게시글 수정 기록', pref_weights: '취향 학습', interview_messages: '인터뷰 대화', learning_events: '학습 기록', decisions: '결정', daily_picks: '오늘의 추천', connections: '연결', connection_payments: '연결 결제' };

function brokenLinkMessage(rows) {
  const { table, parent } = rows[0];
  if (table === 'appointments' && parent === 'venues') return '이 백업으로 되돌리면 지금 약속에 쓰인 장소가 사라져요.';
  const t = TABLE_LABELS[table] || table;
  const p = TABLE_LABELS[parent] || parent;
  return `이 백업으로 되돌리면 지금 있는 ${t}에 연결된 ${p} 정보가 사라져요. 되돌리지 않았어요.`;
}

// 파일: media/ 와 profile/ 바로 아래의 이미지만 허용 (경로 조작 방지)
const FILE_KEY_RE = /^(media|profile)\/([A-Za-z0-9._-]+)$/;
const STRICT_BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
// 되돌리기가 쓰다 만 임시 파일(.restore-*.tmp)
const TEMP_NAME_RE = /^\.restore-.+\.tmp$/;
const BROKEN_IMAGE_MESSAGE = '이미지 값이 깨진 백업이라 되돌리지 않았어요.';
const BAD_IMAGE_NAME_MESSAGE = '이미지 이름이나 사진 경로가 맞지 않는 백업이라 되돌리지 않았어요.';

// 파일 쓰기 도구. 시험에서 바꿔 끼울 수 있게 restoreBackup 의 옵션 io 로 받는다.
const REAL_IO = { writeFileSync, renameSync, unlinkSync };

/** 되돌릴 수 있는 이미지 키(media/·profile/ 바로 아래의 이미지 확장자)면 [폴더, 파일 이름], 아니면 null. */
function imageTarget(key) {
  const m = FILE_KEY_RE.exec(key);
  return m && isImageName(m[2]) ? [m[1], m[2]] : null;
}

/** 허용된 키의 값이 모두 엄격한 Base64 이고 풀면 0바이트가 아닌지 DB 를 건드리기 전에 확인한다. 허용되지 않은 키는 쓰지 않으므로 보지 않는다. */
function checkRestoredImageValues(files) {
  for (const [key, value] of Object.entries(files || {})) {
    if (!imageTarget(key)) continue;
    if (typeof value !== 'string' || value.length % 4 !== 0 || !STRICT_BASE64.test(value) || Buffer.from(value, 'base64').length === 0) {
      throw new HttpError(400, 'invalid_backup', BROKEN_IMAGE_MESSAGE);
    }
  }
}

/**
 * DB 를 건드리기 전에 이미지 이름·경로가 앱이 스스로 쓰는 모양인지 확인한다 (아니면 400). 무엇이 거절되는지는 imageNameProblems 에 있다 — 백업을 만들 때도 같은 함수로 알린다.
 */
function checkRestoredImageNames(tables) {
  if (imageNameProblems(tables).length) throw new HttpError(400, 'invalid_backup', BAD_IMAGE_NAME_MESSAGE);
}

/**
 * 이미지를 uploads/ 에 씁니다. { created, leftover } 를 돌려줍니다.
 * created: 이번 호출이 새로 만든 파일 경로 목록 (이미 있어서 건너뛴 파일은 넣지 않는다).
 * leftover: 지우려다 지우지 못한 임시 파일 경로 목록 (시작할 때 옛 임시 파일, 공개 이름이 이미 있어서 지우는 임시 파일). 호출한 쪽이 뒤에 실패하면 오류 안내에 함께 넣고, 성공이어도 지우지 못한 때마다 console.error 로 남는다.
 * - 각 이미지는 같은 폴더의 숨김 임시 이름(.restore-….tmp — 표가 가리키는 이름이 아니라서 공개 주소로 열리지도, 백업에 담기지도 않는다)에 끝까지 쓴 다음,
 *   공개 이름이 아직 없을 때만 그 이름으로 바꾼다. 쓰다 만 파일이 공개 이름으로 남지 않는다.
 * - 업로드 파일 이름은 무작위 32자(server/lib/upload.js)라 같은 이름이면 같은 파일이다. 이미 있으면 임시 파일을 지우고 건너뛰어
 *   되돌리기가 지금 있는 파일을 절대 바꾸지 못하게 한다.
 * - 어느 단계든 실패하면 임시 파일과 이번 호출이 새로 만든 파일을 모두 지우고 오류를 낸다 (지우지 못한 임시 파일은 오류 안내에 이름이 붙는다).
 * - 시작할 때 두 폴더에 남은 옛 임시 파일(지난번에 강제로 꺼진 흔적)을 지운다.
 */
function writeRestoredFiles(files, uploadsDir, overrides) {
  const io = { ...REAL_IO, ...overrides };
  const created = [];
  const leftover = [];
  let temp = null;
  try {
    for (const kind of ['media', 'profile']) {
      const dir = join(uploadsDir, kind);
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir)) if (TEMP_NAME_RE.test(f)) leftover.push(...removeFiles([join(dir, f)], io));
    }
    for (const [key, b64] of Object.entries(files || {})) {
      const t = imageTarget(key);
      if (!t) continue;
      const dir = join(uploadsDir, t[0]);
      mkdirSync(dir, { recursive: true });
      const target = join(dir, t[1]); // t[1] 은 imageTarget 이 확인한 한 칸짜리 이름이다
      temp = join(dir, `.restore-${randomBytes(8).toString('hex')}.tmp`);
      io.writeFileSync(temp, Buffer.from(String(b64), 'base64'), { flag: 'wx' });
      if (existsSync(target)) {
        leftover.push(...removeFiles([temp], io));
      } else {
        io.renameSync(temp, target);
        created.push(target);
      }
      temp = null;
    }
  } catch (err) {
    const stuck = [...leftover, ...(temp ? removeFiles([temp], io) : []), ...removeFiles(created, io)];
    throw new HttpError(500, 'restore_files_failed', `이미지 파일을 쓰지 못해서 되돌리지 않았어요: ${err.code || '알 수 없는 오류'}${leftoverNote(stuck)}`);
  }
  return { created, leftover };
}

/**
 * 파일을 지운다. '이미 없음'(ENOENT)은 괜찮은 것으로 보고, 그 밖의 이유로 지우지 못한 파일은 console.error 로 남기고 그 경로 목록을 돌려준다
 * (되돌리기 오류 안내에 이름을 붙여, 운영자가 uploads 폴더에서 직접 지울 수 있게 한다).
 */
function removeFiles(paths, io = REAL_IO) {
  const stuck = [];
  for (const f of paths) {
    try {
      (io.unlinkSync || unlinkSync)(f);
    } catch (err) {
      if (err?.code === 'ENOENT') continue;
      console.error(`[되돌리기 정리 실패] 이미지 파일을 지우지 못했어요: ${f} (${err?.code || err?.message || '알 수 없는 오류'})`);
      stuck.push(f);
    }
  }
  return stuck;
}

/** 지우지 못한 파일이 있으면 오류 메시지 끝에 붙일 안내 (없으면 빈 문자열). 이름은 uploads 아래의 '폴더/파일' 꼴. */
function leftoverNote(paths) {
  if (!paths.length) return '';
  const names = paths.map((p) => `${basename(dirname(p))}/${basename(p)}`);
  return ` (지우지 못한 이미지 ${names.length}개: ${names.join(', ')} — 서버의 uploads 폴더에서 직접 지워 주세요)`;
}

const BROKEN_SETTINGS_MESSAGE = '설정 값이 깨진 백업이라 되돌리지 않았어요.';
const BROKEN_TABLE_MESSAGE = '표 내용이 깨진 백업이라 되돌리지 않았어요.';
const KNOWN_TABLES = [...CONTENT_TABLES, ...MEMBER_TABLES, ...OPTIONAL_MEMBER_TABLES];
const BROKEN_CONNECTION_MESSAGE = '연결 기록이 어긋난 백업이라 되돌리지 않았어요.';
const UNREADABLE_ROW_MESSAGE = '읽을 수 없는 행이 든 백업이라 되돌리지 않았어요.';

/**
 * 회원 표를 되돌린 뒤 확정 전에 연결 줄·장부 줄을 본다. 아래에 맞지 않으면 400.
 * ⓪ 회원의 is_demo 는 정수 0 또는 1 이다 (아니면 '표 내용이 깨진' 문장). 이 검사의 SQL 은 is_demo = 0 을 실제 회원으로 보고 앱은 Boolean(is_demo) 로 본다.
 *    빈 글자 '' 처럼 둘이 갈리는 값이 남으면, 그 회원이 연결될 때 쓰는 장부가 이 검사의 계산과 달라진다.
 * ① 장부는 연결 줄에서 계산한 것과 정확히 같다 (id·created_at 은 견주지 않는다): connected 이고 두 누름이 다 있는 줄마다, 가상 프로필이 아닌 쪽마다
 *    한 줄 = (그 매칭, 그 회원, 그 쪽 견적의 종류·금액, 상대가 가상 프로필이면 trial 1 아니면 0, mock 1). 앱에서 장부를 쓰는 길은 pressConnect 하나이고
 *    두 누름이 다 모이는 순간 이렇게 쓴다. 요금을 꺼서 연 줄은 누름이 많아야 한쪽이라 계산한 장부가 없다. 장부가 어긋나면 무료 횟수가 틀리게 세지고
 *    (quoteFor 는 장부의 free 줄을 센다), 연결 전 줄의 장부는 연결되는 순간 UNIQUE(match_id, user_id) 에 걸려 대화방이 열리지 않는다.
 * ② 견적 금액이 있으면 0 이상의 정수이고, 종류가 free 면 0 이다 (장부의 금액은 ① 로 견적과 같으므로 따로 보지 않는다).
 * ③ waiting 줄에서 누른 쪽의 견적 (종류·금액) 이 비어 있지 않다 (비어 있으면 상대가 누를 때 장부를 쓰다 실패해 연결되지 않는다).
 * ④ connected 가 아닌 줄 (waiting·expired) 에 두 누름이 다 있지 않다 (앱은 두 누름이 모이는 순간 연결한다. 그런 줄은 요금을 끄면 장부 없이 연결되어 ① 에 어긋난다).
 * ⑤ 연결 줄의 수 열: 누름 수 (a_press_seq·b_press_seq) 는 0 이상의 정수, round 는 1 이상의 정수, deadline_at·created_at 은 정수,
 *    a_pressed_at·b_pressed_at·connected_at 은 비었거나 정수다 (예: 마감이 글자면 그 줄은 마감되지 않는다). 읽지 못할 만큼 큰 값은 checkReadable 이 거절한다.
 * 앞의 외래 키 검사를 지난 뒤에 부르므로 연결 줄의 매칭과 매칭의 두 회원은 있다. 요금 끄기 규칙 앞과 뒤에 한 번씩 부른다.
 */
function checkRestoredConnections(db) {
  const demoBroken = db.prepare("select exists (select 1 from users where typeof(is_demo) != 'integer' or is_demo not in (0, 1)) as bad").get().bad;
  if (demoBroken) throw new HttpError(400, 'invalid_backup', BROKEN_TABLE_MESSAGE);
  const bad = db.prepare(`with pairs as (
      select c.*, m.user_a, m.user_b, ua.is_demo as a_demo, ub.is_demo as b_demo
      from connections c join matches m on m.id = c.match_id join users ua on ua.id = m.user_a join users ub on ub.id = m.user_b
      where c.status = 'connected' and c.a_pressed_at is not null and c.b_pressed_at is not null
    ), expected as (
      select match_id, user_a as user_id, a_quote_kind as kind, a_quote_amount as amount, case when b_demo = 0 then 0 else 1 end as trial, 1 as mock from pairs where a_demo = 0
      union all
      select match_id, user_b, b_quote_kind, b_quote_amount, case when a_demo = 0 then 0 else 1 end, 1 from pairs where b_demo = 0
    ), actual as (
      select match_id, user_id, kind, amount, trial, mock from connection_payments
    )
    select exists (select * from expected except select * from actual)
      or exists (select * from actual except select * from expected)
      or exists (select 1 from connections where
        (a_quote_amount is not null and (typeof(a_quote_amount) != 'integer' or a_quote_amount < 0 or (a_quote_kind = 'free' and a_quote_amount != 0)))
        or (b_quote_amount is not null and (typeof(b_quote_amount) != 'integer' or b_quote_amount < 0 or (b_quote_kind = 'free' and b_quote_amount != 0)))
        or (status = 'waiting' and ((a_pressed_at is not null and (a_quote_kind is null or a_quote_amount is null))
          or (b_pressed_at is not null and (b_quote_kind is null or b_quote_amount is null))))
        or (status != 'connected' and a_pressed_at is not null and b_pressed_at is not null)
        or typeof(a_press_seq) != 'integer' or a_press_seq < 0 or typeof(b_press_seq) != 'integer' or b_press_seq < 0
        or typeof(round) != 'integer' or round < 1 or typeof(deadline_at) != 'integer' or typeof(created_at) != 'integer'
        or (a_pressed_at is not null and typeof(a_pressed_at) != 'integer') or (b_pressed_at is not null and typeof(b_pressed_at) != 'integer')
        or (connected_at is not null and typeof(connected_at) != 'integer')) as bad`).get().bad;
  if (bad) throw new HttpError(400, 'invalid_backup', BROKEN_CONNECTION_MESSAGE);
}

/**
 * 되돌려 넣은 표를 확정 전에 끝까지 한 번 읽는다. node:sqlite 는 2^53 - 1 보다 큰 정수 (음수는 -(2^53 - 1) 보다 작은 정수) 를 읽지 못하고
 * ERR_OUT_OF_RANGE 를 던진다. 그런 값이 확정되면 그 줄을 읽는 화면과 그 뒤의 백업 만들기 (되돌리기 직전 백업 포함) 가 실패하므로, 400 으로 되돌린다.
 */
function checkReadable(db, tables) {
  for (const t of tables) {
    try {
      for (const _row of db.prepare(`select * from ${t}`).iterate()) { /* 읽기만 한다 */ }
    } catch (err) {
      if (err?.code === 'ERR_OUT_OF_RANGE') throw new HttpError(400, 'invalid_backup', UNREADABLE_ROW_MESSAGE);
      throw err;
    }
  }
}

/** 되돌려 넣은 설정(app_settings)을 확정 전에 검사합니다. 아는 키의 값이 JSON 으로 읽히지 않거나 설정 검사에 걸리면 400 (모르는 키는 보지 않는다). */
function checkRestoredSettings(db) {
  const restored = {};
  for (const { key, value } of db.prepare('select key, value from app_settings').all()) {
    if (!Object.hasOwn(DEFAULT_SETTINGS, key)) continue;
    try { restored[key] = JSON.parse(value); } catch { throw new HttpError(400, 'invalid_backup', BROKEN_SETTINGS_MESSAGE); }
  }
  try { validateSettingsPatch(restored); } catch { throw new HttpError(400, 'invalid_backup', BROKEN_SETTINGS_MESSAGE); }
}

export function restoreBackup(db, backup, { uploadsDir, backupsDir, io, pickMarker }, now = Date.now()) {
  if (!backup || backup.format !== 'sumbada-backup' || backup.version !== 1 || typeof backup.tables !== 'object' || backup.tables === null) {
    throw new HttpError(400, 'invalid_backup', '썸바다 백업 파일이 아니에요.');
  }
  // 아는 표의 자기 속성 (Object.hasOwn) 만 한 번 뽑아, 이 뒤로는 이것만 읽는다. 열쇠가 없는 것만 '없는 표'다.
  // 열쇠가 있는데 값이 목록이 아니면 거절한다 (null 을 '없음'으로 보면 회원 표나 연결 표를 비우고 아무것도 넣지 않게 된다).
  const tables = Object.fromEntries(KNOWN_TABLES.filter((t) => Object.hasOwn(backup.tables, t)).map((t) => [t, backup.tables[t]]));
  if (Object.values(tables).some((v) => !Array.isArray(v))) throw new HttpError(400, 'invalid_backup', BROKEN_TABLE_MESSAGE);
  const order = [...CONTENT_TABLES, ...MEMBER_ORDER].filter((t) => Array.isArray(tables[t]));
  if (!order.length) throw new HttpError(400, 'invalid_backup', '복원할 내용이 없어요.');
  // buildBackup 은 콘텐츠 표를 늘 모두 넣고, 회원 표는 모두 넣거나 하나도 넣지 않는다. 일부만 든 파일은 연결이 어긋나므로 아무것도 바꾸지 않고 돌려보낸다.
  if (CONTENT_TABLES.some((t) => !Array.isArray(tables[t]))) throw new HttpError(400, 'invalid_backup', '홈페이지·콘텐츠 정보가 일부만 든 백업이라 되돌리지 않았어요.');
  const memberCount = MEMBER_TABLES.filter((t) => Array.isArray(tables[t])).length;
  if (memberCount > 0 && memberCount < MEMBER_TABLES.length) throw new HttpError(400, 'invalid_backup', '회원 정보가 일부만 든 백업이라 되돌리지 않았어요.');
  // 연결 표는 회원 표와 함께, 둘이 함께만 받는다 (하나만 있거나 회원 표 없이 있으면 지금 매칭 번호에 다른 쌍의 줄이 붙을 수 있다).
  const optionalCount = OPTIONAL_MEMBER_TABLES.filter((t) => Array.isArray(tables[t])).length;
  if (optionalCount > 0 && (memberCount === 0 || optionalCount < OPTIONAL_MEMBER_TABLES.length)) throw new HttpError(400, 'invalid_backup', '회원 정보가 일부만 든 백업이라 되돌리지 않았어요.');
  checkRestoredImageNames(tables); // 이미지 이름·경로가 앱이 쓰는 모양인지 (DB 를 건드리기 전)
  checkRestoredImageValues(backup.files); // DB 를 건드리기 전에 이미지 값부터 확인한다 (되돌리기 직전 백업도 만들지 않는다)
  const preRestoreReport = {};
  const preRestoreFile = autoBackup(db, backupsDir, now, Infinity, uploadsDir, 'pre-restore', preRestoreReport);

  // 설정 표(app_settings)도 되돌려지므로 인증 방식(demo_mode·verify_mode)이 바뀔 수 있다. 되돌리기 전의 방식을 적어 두고 확정 전에 비교한다.
  // 지금 DB 의 설정이 깨져 읽히지 않으면 '모름'(null)으로 두고 — 깨진 DB 도 정상 백업으로 되돌릴 수 있어야 한다 — 되돌린 뒤에는 옛 인증 기록을 지운다.
  let verifyModeBefore = null;
  try { verifyModeBefore = effectiveVerifyMode(db); } catch { /* 모름 */ }
  let modeChanged = false;
  let createdFiles = [];
  let leftoverTemps = []; // 지우지 못한 임시 파일 (확정이 실패하면 오류 안내에 이름을 붙인다)
  let opened = 0; // 되돌린 설정에서 연결 요금이 꺼져 있어 연 연결 줄 수
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN');
    try {
      // 회원 없는 백업이면 지금 약속이 그대로 남는다. 약속이 가리키는 장소를 미리 적어 두었다가, 같은 번호의 장소가 같은 곳인지 확정 전에 비교한다.
      // 표를 지우기 전에 지금(되돌리기 직전)의 데이터 표시를 적어 둔다: 열려 있는 화면이 쥔 값이다. 지우고 넣고 나면 site_state 는 백업에 든 값이 된다.
      const markerBefore = readDataMarker(db);
      const pinnedVenues = order.includes('users') ? [] : db.prepare(`select distinct v.id, ${VENUE_SAME_KEYS.map((k) => `v.${k}`).join(', ')}
        from venues v join appointments a on a.venue_id = v.id`).all();
      // 회원 표를 되돌리면 연결 표 둘도 비운다 (백업에 없어도: 옛 백업의 매칭 번호에 지금 다른 쌍의 줄이 붙지 않게). 비운 뒤 백업에 있으면 넣는다.
      const cleared = [...CONTENT_TABLES, ...MEMBER_ORDER].filter((t) => order.includes(t) || (order.includes('users') && OPTIONAL_MEMBER_TABLES.includes(t)));
      for (const t of [...cleared].reverse()) db.prepare(`delete from ${t}`).run();
      for (const t of order) {
        const cols = columnsOf(db, t);
        for (const row of tables[t]) {
          // 객체가 아니거나 아는 열이 하나도 없는 행은 건너뛰지 않고 되돌리기를 멈춘다 (아는 열과 모르는 열이 섞인 행은 아는 열만 넣는다).
          const keys = row && typeof row === 'object' && !Array.isArray(row) ? Object.keys(row).filter((k) => cols.has(k)) : [];
          if (!keys.length) throw new HttpError(400, 'invalid_backup', UNREADABLE_ROW_MESSAGE);
          db.prepare(`insert into ${t}(${keys.join(',')}) values (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
        }
      }
      // 복원 후에도 홈페이지가 열리는지 확인한 다음에만 확정합니다.
      const pub = db.prepare("select value from site_state where key='published_version'").get();
      const ver = pub && db.prepare('select doc from content_versions where version_no=?').get(Number(pub.value));
      const draft = db.prepare('select doc from content_draft where id=1').get();
      if (!ver || !draft) throw new Error('게시된 홈페이지나 초안이 없는 백업이에요');
      // 이미지·링크 주소의 새 규칙(변형 표기 거절)은 건너뛴다: 그 규칙 전에 만든 백업을 되돌릴 수 없게 되면 안 된다 (그 밖의 검사는 그대로).
      validateDoc(pj(ver.doc, null), { legacySrc: true });
      validateDoc(pj(draft.doc, null), { legacySrc: true });
      // 승인 대기로 되돌려진 초안은 보관한 요청 본문이 초안을 정리한 것과 같고 해시가 맞을 때만 대기로 둔다. 어긋났으면 그 요청을 비우고 편집 상태로 돌린다 (거절하지 않는다).
      releaseBrokenRequest(db, { legacySrc: true });
      if (order.includes('users')) {
        // 회원을 바꿔 넣었으면 예전 로그인·인증번호는 다른 사람을 가리킬 수 있어서 모두 지웁니다.
        db.prepare('delete from user_sessions').run();
        db.prepare('delete from verifications').run();
      }
      // 외래 키 검사는 위에서 껐으니, 확정하기 직전에 연결이 끊긴 곳이 없는지 확인합니다 (예: 회원 없는 백업으로 장소만 바뀌어 지금 약속의 장소가 사라지는 경우).
      const broken = db.prepare('PRAGMA foreign_key_check').all();
      if (broken.length) throw new HttpError(400, 'invalid_backup', brokenLinkMessage(broken));
      // 회원 표를 되돌렸으면 연결 줄·장부 줄도 백업의 것이다 (비우고 넣었다). 앱이 쓰지 않는 모양이 있으면 확정하지 않는다 (요금 끄기 규칙 뒤에 한 번 더 본다).
      if (order.includes('users')) checkRestoredConnections(db);
      // 번호가 이어져도 그 번호의 장소가 다른 곳이면 지금 약속이 엉뚱한 곳을 가리키게 된다.
      for (const v of pinnedVenues) {
        const after = db.prepare('select * from venues where id=?').get(v.id);
        if (!after || VENUE_SAME_KEYS.some((k) => after[k] !== v[k])) throw new HttpError(400, 'invalid_backup', '이 백업으로 되돌리면 지금 약속의 장소가 다른 곳으로 바뀌어요.');
      }
      // 되돌린 설정 값이 읽히고 검사를 통과하는지 확인한다 (깨진 설정이 확정되면 그 뒤 인증·설정 읽기가 모두 실패한다).
      checkRestoredSettings(db);
      // 실제 인증 방식이 되돌리기 전과 다르면 이전 방식으로 받은 코드·토큰을 지운다. 설정과 함께 확정되거나 함께 취소되도록 확정 앞(트랜잭션 안)에서 한다.
      modeChanged = verifyModeBefore === null || effectiveVerifyMode(db) !== verifyModeBefore;
      if (modeChanged) deletePendingVerifications(db);
      // 회원 포함 백업을 되돌리면 이미 지운 오래된 문의가 다시 들어올 수 있다. 같은 거래 안에서 바로 정리한다 (실패하면 되돌리기 전체가 취소된다. 로그만 남기고 성공으로 알리지 않는다).
      if (order.includes('inquiries')) purgeOldInquiries(db, now);
      // 규칙 "요금이 꺼져 있으면 연결 전인 줄이 없다": 되돌린 설정에서 요금이 꺼져 있으면 연결되지 않은 줄을 연결됨으로 바꾼다 (장부 줄 없음. 회원 없는 백업도).
      opened = enforceFeeOffRule(db, now);
      // 요금 끄기 규칙이 바꾼 뒤의 마지막 상태를 확정 전에 한 번 더 본다. 첫 호출을 지난 상태에서는 걸리지 않는다
      // (④ 로 연결 전 줄의 누름은 많아야 하나라서, 그 줄이 연결됨이 되어도 계산한 장부가 늘지 않는다).
      if (order.includes('users')) checkRestoredConnections(db);
      // 넣은 표를 끝까지 한 번 읽는다 (읽지 못하는 큰 정수가 있으면 400). 이 뒤로 확정 전에 바뀌는 값은 데이터 표시뿐이다.
      checkReadable(db, order);
      // 되돌리기가 확정될 때마다 데이터 표시를 새 값으로 바꾼다 (같은 거래 안: 확정되면 함께, 취소되면 함께 취소). 백업 파일에 든 옛 표시가 되살아나지 않는다.
      renewDataMarker(db, { avoid: [markerBefore], ...(pickMarker ? { pick: pickMarker } : {}) });
      // 이미지 파일은 모든 검사를 통과한 뒤, 확정 바로 앞에서 쓴다. 거절된 되돌리기는 uploads/ 에 아무것도 남기지 않는다.
      // 쓰다가 실패하거나 확정이 실패하면 DB 를 취소하고 이번 호출이 새로 만든 파일만 지운다 (이미 있던 파일은 건드리지 않는다).
      ({ created: createdFiles, leftover: leftoverTemps } = writeRestoredFiles(backup.files, uploadsDir, io));
      db.exec('COMMIT');
    } catch (err) {
      let stuck = [];
      try { if (db.isTransaction) db.exec('ROLLBACK'); } finally { stuck = [...leftoverTemps, ...removeFiles(createdFiles, { ...REAL_IO, ...io })]; }
      if (err instanceof HttpError) {
        err.message += leftoverNote(stuck); // 상태 코드와 오류 코드는 그대로 두고 안내만 덧붙인다
        throw err;
      }
      throw new HttpError(400, 'invalid_backup', `복원하지 못했어요: ${err.message}${leftoverNote(stuck)}`);
    }
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }

  // 여기까지 왔으면 되돌리기가 확정된 것이다 (실패하면 위에서 오류로 빠져나간다).
  // 세대 번호는 회원 표가 든 백업을 되돌렸을 때만 올린다. 기다리는 중이던 요청이 쥐고 있는 번호(회원·대화방·매칭·약속 id)는 회원 표를 바꿔 넣을 때만 다른 곳을 가리키게 된다.
  // 회원 없는 백업은 회원 표를 바꾸지 않으므로, 회원 번호를 쥔 요청이 엉뚱한 곳에 쓸 일은 없다 (그래서 이 번호로는 막지 않는다).
  // 다만 되돌리기는 데이터 표시도 바꾸므로 (renewDataMarker), 계정 표시를 실은 회원 요청은 이 번호와 상관없이 다음 검사에서 409 data_restored 로 거절된다.
  if (order.includes('users')) bumpDbEpoch(db);
  bumpRestoreEpoch(db); // 모든 확정된 되돌리기: 파일을 받느라 기다리던 관리자 요청이 쓰기 앞에서 알아챈다 (middleware.js 의 recheckAdminOf)

  // 확정된 뒤에 메모리의 평문 코드('관리자 확인' 방식)를 비운다. 인증 방식이 바뀌었거나, 회원을 바꿔 넣었으면 (방식이 그대로여도) 예전 코드는 다른 사람을 가리킬 수 있다.
  if (modeChanged || order.includes('users')) clearPendingPlainCodes();

  return { restoredTables: order, preRestoreFile, preRestoreFilesSkipped: Boolean(preRestoreReport.filesSkipped), opened };
}

// autoBackup 이 쓰는 파일 함수 묶음 (시험에서 쓰기·fsync·이름 붙이기 실패를 넣을 수 있게 마지막 매개변수로 바꿀 수 있다)
const BACKUP_IO = { openSync, writeFileSync, fsyncSync, closeSync, linkSync, unlinkSync };

/**
 * 회원 포함 JSON 백업을 backups/ 에 파일로 남기고, 같은 종류는 최근 keep 개만 둡니다.
 * 내용은 먼저 백업 이름이 아닌 임시 이름(.writing-….part)으로 끝까지 쓰고 fsync 한 뒤, 그 파일에 백업 이름을 하드 링크로 붙입니다.
 * 쓰기·fsync·이름 붙이기가 실패하면 백업 이름의 파일을 만들지 않고 임시 파일을 지웁니다. 옛 파일 지우기(최근 keep 개 남기기)는 이름 붙이기가 성공한 뒤에만 합니다.
 * 프로세스가 도중에 죽거나 임시 파일을 지우지 못하면 .part 파일이 남을 수 있습니다 (이 함수는 남은 .part 를 지우지 않고, 백업 목록과 순환에 세지 않습니다).
 * 이름이 이미 있으면 덮어쓰지 않고 다음 번호(-2, -3 …)로 다시 붙입니다.
 */
export function autoBackup(db, backupsDir, now = Date.now(), keep = 14, uploadsDir = null, prefix = 'auto', report = null, io = BACKUP_IO) {
  mkdirSync(backupsDir, { recursive: true });
  const data = buildBackup(db, { includeMembers: true, uploadsDir: uploadsDir || join(backupsDir, '__none__') }, now);
  if (report) report.filesSkipped = Boolean(data.filesSkipped); // 부르는 쪽이 감사 기록에 '이미지를 모두 뺐다'를 남길 수 있게 알린다 (반환값은 파일 경로 그대로)
  // 같은 이름이 있으면 덮어쓰지 않고 -2, -3 … 을 붙인다. 번호는 같은 시각 파일 중 가장 큰 번호의 다음부터 센다
  // (비어 있는 앞 번호를 다시 쓰면, 방금 만든 파일이 가장 오래된 것으로 보여 바로 지워진다).
  const at = stamp(now);
  const sameStamp = readdirSync(backupsDir).map((f) => BACKUP_FILE_RE.exec(f)).filter((m) => m && m[1] === prefix && m[2] === at);
  const temp = join(backupsDir, `.writing-${prefix}-${at}-${process.pid}-${randomBytes(4).toString('hex')}.part`); // BACKUP_FILE_RE 에 걸리지 않는 이름이라 목록·순환에 나오지 않는다
  let file = null;
  let tempMade = false;
  try {
    // 임시 파일은 소유자만 읽고 쓰는 권한(0o600)을 주어 만든다 (백업 이름은 같은 파일의 하드 링크라 권한이 같다. 윈도우는 이 권한 값을 따르지 않는다)
    const fd = io.openSync(temp, 'wx', 0o600);
    tempMade = true;
    try {
      io.writeFileSync(fd, j(data));
      io.fsyncSync(fd);
    } catch (err) {
      try { io.closeSync(fd); } catch { /* 원래 오류를 그대로 던진다 */ }
      throw err;
    }
    io.closeSync(fd);
    // linkSync 는 그 이름이 이미 있으면 덮어쓰지 않고 EEXIST 를 낸다 (확인과 이름 붙이기가 한 번에 이뤄진다)
    for (let n = sameStamp.length ? Math.max(...sameStamp.map((m) => Number(m[3] ?? 1))) + 1 : 1; n <= MAX_NAME_SUFFIX && !file; n++) {
      const candidate = join(backupsDir, `${prefix}-${at}${n > 1 ? `-${n}` : ''}.json`);
      try {
        io.linkSync(temp, candidate);
        file = candidate;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
    }
  } finally {
    // 임시 파일을 지운다 (지우지 못해도 원래 오류나 성공을 가리지 않는다. 남은 .part 는 백업 목록과 순환에 나오지 않는다)
    if (tempMade) { try { io.unlinkSync(temp); } catch { /* 남아도 백업 목록에 나오지 않는다 */ } }
  }
  if (!file) throw new Error('같은 시각의 백업 이름이 모두 쓰였어요');
  if (Number.isFinite(keep)) {
    const mine = readdirSync(backupsDir).filter((f) => BACKUP_FILE_RE.exec(f)?.[1] === prefix).sort(compareBackupNames);
    for (const old of mine.slice(0, Math.max(0, mine.length - keep))) io.unlinkSync(join(backupsDir, old));
  }
  return file;
}

/** 지금 DB 를 하나의 SQLite 파일로 복사해 경로를 돌려줍니다. */
export function dbSnapshotPath(db, dir, now = Date.now()) {
  mkdirSync(dir, { recursive: true });
  // 이름 끝의 무작위 값 덕분에 같은 초의 다른 요청과 이름이 겹치지 않는다 (겹치면 남의 파일을 지우거나 덮게 된다). 같은 이름이 이미 있으면 VACUUM INTO 가 실패한다.
  const file = join(dir, `snapshot-${stamp(now)}-${process.pid}-${randomBytes(6).toString('hex')}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  return file;
}
