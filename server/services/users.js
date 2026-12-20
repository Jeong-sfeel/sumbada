// 회원 가입·로그인·공개 프로필·프로필 수정
import { HttpError, str, int, oneOf } from '../lib/http.js';
import { DISTRICT_NAMES } from '../lib/geo.js';
import { profileNameOf, imageNameKey, sameImageName } from '../lib/image-names.js';
import { j, tx, dbEpoch, assertDbEpoch } from '../db.js';
import { hashPassword, verifyPassword, STAND_IN_HASH } from '../auth/password.js';
import { getSetting } from './settings.js';
import { peekToken, consumeToken, normalizeTarget, maskPhone, assertDemoPhoneAllowed } from './verification.js';
import { hydrateUser, ageOf } from './features.js';
import { cleanPattern } from './schedule.js';
import { KEYWORDS, VALUE_OPTIONS, LIFESTYLE_OPTIONS } from '../../public/shared/labels.js';
import { dayKey } from '../lib/time.js';
import { INTERVIEW_STEPS } from './interview.js';

function assertNicknameFree(db, nickname, exceptId = 0) {
  if (db.prepare('select 1 from users where nickname=? and id!=?').get(nickname, exceptId)) {
    throw new HttpError(409, 'nickname_taken', '이미 쓰고 있는 닉네임이에요.');
  }
}

export async function createUser(db, input, now = Date.now(), { demoPhoneOnly = false } = {}) {
  const epoch = dbEpoch(db); // 비밀번호 해시를 기다리는 사이 백업 되돌리기가 확정되면, 앞에서 확인한 번호·닉네임·토큰을 믿을 수 없다
  const realName = str(input.realName, { min: 1, max: 20, field: 'realName' });
  const nickname = str(input.nickname, { min: 2, max: 12, field: 'nickname' });
  const gender = oneOf(input.gender, ['M', 'F'], 'gender');
  const seeking = oneOf(input.seeking, ['M', 'F', 'ANY'], 'seeking');
  const birthYear = int(input.birthYear, { min: getSetting(db, 'birth_year_min'), max: getSetting(db, 'birth_year_max'), field: 'birthYear' });
  const district = oneOf(input.district, DISTRICT_NAMES, 'district');
  const jobType = oneOf(input.jobType, ['student', 'worker'], 'jobType');
  const password = str(input.password, { min: 8, max: 64, field: 'password' });
  if (input.busanConfirm !== true) throw new HttpError(400, 'busan_confirm_required', '부산에서 활동하는지 확인해 주세요.');
  assertNicknameFree(db, nickname);

  const phone = peekToken(db, input.phoneToken, 'phone', now);
  assertDemoPhoneAllowed(db, phone, demoPhoneOnly); // 가입 여부 검사보다 먼저 (범위 밖 번호는 가입 여부와 관계없이 같은 응답)
  if (db.prepare('select 1 from users where phone=?').get(phone)) throw new HttpError(409, 'phone_taken', '이미 가입한 휴대폰 번호예요. 로그인해 주세요.');
  const email = input.emailToken ? peekToken(db, input.emailToken, 'email', now) : null;
  const passwordHash = await hashPassword(password);
  assertDbEpoch(db, epoch);

  return tx(db, () => {
    consumeToken(db, input.phoneToken, 'phone', now);
    if (email) consumeToken(db, input.emailToken, 'email', now);
    const badgeType = email ? (/\.ac\.kr$/i.test(email) ? 'school' : 'company') : null;
    const r = db.prepare(`insert into users(phone, password_hash, real_name, nickname, gender, seeking, birth_year, district, job_type, org,
      badge_type, badge_verified, created_at, last_active_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(phone, passwordHash, realName, nickname, gender, seeking, birthYear, district, jobType, email, badgeType, email ? 1 : 0, now, now);
    return hydrateUser(db.prepare('select * from users where id=?').get(r.lastInsertRowid));
  });
}

export async function loginUser(db, phone, password) {
  let digits;
  try { digits = normalizeTarget(phone, 'phone'); } catch { throw new HttpError(401, 'invalid_credentials', '휴대폰 번호 또는 비밀번호가 맞지 않아요.'); }
  const row = db.prepare('select * from users where phone=?').get(digits);
  // 회원이 없거나 비밀번호가 없는 줄이어도 대신 해시로 같은 검사를 한 번 한다 (가입 여부에 따라 하는 일이 달라지지 않게). 그때 결과는 쓰지 않는다.
  const matches = await verifyPassword(String(password ?? ''), row?.password_hash || STAND_IN_HASH);
  if (!row || !row.password_hash || !matches) {
    throw new HttpError(401, 'invalid_credentials', '휴대폰 번호 또는 비밀번호가 맞지 않아요.');
  }
  // 비밀번호를 검사하는 동안 그 회원의 번호나 비밀번호가 바뀌었을 수 있으니 같은 id 로 다시 읽어, 검사 전과 같을 때만 통과시킨다.
  const fresh = db.prepare('select * from users where id=?').get(row.id);
  if (!fresh || fresh.phone !== row.phone || fresh.password_hash !== row.password_hash) {
    throw new HttpError(401, 'invalid_credentials', '휴대폰 번호 또는 비밀번호가 맞지 않아요.');
  }
  if (fresh.status !== 'active') throw new HttpError(403, 'suspended', '이용이 정지된 계정입니다.');
  return hydrateUser(fresh);
}

/** 다른 회원에게 보여 줄 프로필. 실명·휴대폰·이메일·비밀번호는 절대 넣지 않습니다. */
export function publicView(user, { matched = false, self = false } = {}) {
  const u = hydrateUser(user);
  const view = {
    id: u.id, nickname: u.nickname, gender: u.gender, age: ageOf(u.birth_year), district: u.district, jobType: u.job_type,
    badge: u.badge_verified ? u.badge_type : null, intro: u.intro || '', idealType: u.ideal_type || '', keywords: u.keywords,
    traits: u.traits, values: u.values, lifestyle: u.lifestyle, isDemo: Boolean(u.is_demo),
    photoUrl: u.photo_path || null, avatarUrl: `/avatar/${u.id}.svg`, matched: Boolean(matched),
  };
  if (self) {
    Object.assign(view, {
      seeking: u.seeking, birthYear: u.birth_year, pref: u.pref, availability: u.availability,
      interviewDone: Boolean(u.interview_done), demoDayOffset: u.demo_day_offset, phoneMasked: maskPhone(u.phone),
    });
  }
  return view;
}

/**
 * [마이페이지] 에서 고르는 선호 나이의 범위: 가입할 수 있는 출생연도(설정 birth_year_min·birth_year_max)에서 나오는 나이 [최소, 최대].
 * 나이는 후보 순위를 매길 때와 같은 방법으로 센다 (한국 날짜 기준 올해 - 출생연도). GET /api/app/me 가 그대로 내려 주고, PUT 의 pref 검사도 같은 값을 쓴다.
 */
export function prefAgeRange(db, now = Date.now()) {
  const year = Number(dayKey(now).slice(0, 4));
  return [year - getSetting(db, 'birth_year_max'), year - getSetting(db, 'birth_year_min')];
}

// 추천 조건 네 묶음의 허용 값. 인터뷰가 저장하는 값과 같다 (INTERVIEW_STEPS 의 보기, labels.js 의 VALUE_OPTIONS·LIFESTYLE_OPTIONS).
const TRAIT_KEYS = ['ei', 'jp', 'ft', 'hs'];
const traitChoices = (key) => Object.values(INTERVIEW_STEPS.find((s) => s.key === key).map);
const BUNDLES = {
  traits: { keys: TRAIT_KEYS, allowed: (k) => traitChoices(k), message: '성향은 네 가지(외향·내향, 계획형·즉흥형, 감성·이성, 집순·활동파)를 모두 골라 주세요.' },
  values: { keys: Object.keys(VALUE_OPTIONS), allowed: (k) => Object.keys(VALUE_OPTIONS[k]), message: '가치관은 연락 빈도와 데이트 스타일을 모두 골라 주세요.' },
  lifestyle: { keys: Object.keys(LIFESTYLE_OPTIONS), allowed: (k) => Object.keys(LIFESTYLE_OPTIONS[k]), message: '생활 습관은 음주와 흡연을 모두 골라 주세요.' },
};
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** 묶음의 칸이 모두 있고 (모르는 칸은 없고) 값이 허용된 것이면 정리한 사본, 아니면 400 invalid_<묶음 이름>. */
function cleanBundle(name, value) {
  const { keys, allowed, message } = BUNDLES[name];
  const bad = () => new HttpError(400, `invalid_${name}`, message);
  if (!isPlainObject(value)) throw bad();
  if (Object.keys(value).some((k) => !keys.includes(k))) throw bad();
  const out = {};
  for (const k of keys) {
    if (typeof value[k] !== 'string' || !Object.hasOwn(value, k) || !allowed(k).includes(value[k])) throw bad();
    out[k] = value[k];
  }
  return out;
}

function cleanPref(db, value, now) {
  const [lo, hi] = prefAgeRange(db, now);
  const bad = () => new HttpError(400, 'invalid_pref', `선호 나이는 ${lo}살부터 ${hi}살 사이의 정수로, 최소가 최대보다 크지 않게 정해 주세요.`);
  if (!isPlainObject(value) || Object.keys(value).some((k) => k !== 'ageMin' && k !== 'ageMax')) throw bad();
  const { ageMin, ageMax } = value;
  if (!Number.isInteger(ageMin) || !Number.isInteger(ageMax) || ageMin > ageMax || ageMin < lo || ageMax > hi) throw bad();
  return { ageMin, ageMax };
}

// 화면이 읽어 온 값(base)과 지금 저장된 값을 비교할 칸. GET /api/app/me 가 내려 주는 모양(publicView self)과 같은 이름이다.
const BASE_FIELDS = ['nickname', 'intro', 'idealType', 'keywords', 'district', 'traits', 'values', 'lifestyle', 'pref', 'availability'];
const PROFILE_CHANGED = '그 사이 다른 창에서 내 정보가 바뀌었어요. 화면을 새로 고쳐 주세요.';
const AVAILABILITY_CHANGED = '그 사이 다른 창에서 가능한 시간이 바뀌었어요. 화면을 새로 고쳐 주세요.';

/** 값이 같은지 본다: 객체는 열쇠 순서와 관계없이, 배열은 순서까지. (JSON 글자 비교는 열쇠 순서에 흔들려서 쓰지 않는다.) */
function sameValue(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && sameValue(a[k], b[k]));
}

/**
 * 뜻이 같은 값으로 만들어 비교한다 (화면이 기준값을 폼 상태에서 다시 만들어도 거짓 409 가 나지 않게):
 * 시간표는 cleanPattern(알 수 없는 요일·슬롯·빈 요일 버림, 중복 제거)을 거쳐 요일마다 슬롯을 정렬하고, 키워드는 중복을 없애고 정렬한다 (관심사는 집합이다).
 * 모양이 틀리면 undefined (저장된 값과 같지 않다). 그 밖의 칸은 값 그대로.
 */
const CANON = {
  availability: (v) => (isPlainObject(v) ? Object.fromEntries(Object.entries(cleanPattern(v)).map(([d, list]) => [d, [...list].sort()])) : undefined),
  keywords: (v) => (Array.isArray(v) ? [...new Set(v)].sort() : undefined),
};
const canon = (k, v) => (CANON[k] ? CANON[k](v) : v);

/**
 * 프로필 고치기. patch 의 칸은 모두 선택이다 (있는 칸만 바꾼다).
 * traits·values·lifestyle·pref 는 추천 점수에 쓰이는 조건이다: 묶음을 보내면 그 묶음의 칸이 모두 있고 값이 맞아야 한다 (아니면 400 invalid_<묶음>).
 * 인터뷰를 마치지 않은 회원이 이 네 묶음 중 하나라도 보내면 409 interview_required (인터뷰의 마지막 저장이 이 값을 덮어쓰기 때문).
 * base: 화면이 읽어 온 값 ({ <칸 이름>: 읽은 값 }). 값이 있으면 보내는 칸마다 base 의 같은 이름 칸이 있어야 하고 (없으면 400 base_required),
 * 저장된 값과 다르면 아무것도 쓰지 않고 409 profile_changed (시간표는 availability_changed). 시간표·키워드는 뜻이 같으면 같은 값이다 (순서·빈 요일 무시). base 를 주지 않으면(시드·시험처럼 서버 안에서 직접 부르는 곳) 비교하지 않는다. 길(라우트)은 늘 준다.
 * 검사 순서: base_required → 값 검사(invalid_*) → interview_required → profile_changed → nickname_taken.
 * 읽기·검사·쓰기는 한 트랜잭션이라, 일부 칸만 저장되는 일이 없다. now 는 선호 나이 범위(올해 기준)를 셀 때 쓴다.
 */
export function updateProfile(db, userId, patch = {}, { now = Date.now(), base = undefined } = {}) {
  const sent = BASE_FIELDS.filter((k) => patch[k] !== undefined);
  if (base !== undefined && sent.some((k) => !isPlainObject(base) || !Object.hasOwn(base, k))) {
    throw new HttpError(400, 'base_required', '화면을 새로 고친 뒤 다시 저장해 주세요.');
  }
  return tx(db, () => updateProfileInTx(db, userId, patch, now, base, sent));
}

function updateProfileInTx(db, userId, patch, now, base, sent) {
  const sets = {};
  const conditionKeys = ['traits', 'values', 'lifestyle', 'pref'].filter((k) => patch[k] !== undefined);
  const cleaned = {};
  for (const k of conditionKeys) cleaned[k] = k === 'pref' ? cleanPref(db, patch.pref, now) : cleanBundle(k, patch[k]);
  if (patch.nickname !== undefined) sets.nickname = str(patch.nickname, { min: 2, max: 12, field: 'nickname' });
  if (patch.intro !== undefined) sets.intro = str(patch.intro, { max: 500, field: 'intro', optional: true });
  if (patch.idealType !== undefined) sets.ideal_type = str(patch.idealType, { max: 500, field: 'idealType', optional: true });
  if (patch.district !== undefined) sets.district = oneOf(patch.district, DISTRICT_NAMES, 'district');
  if (patch.keywords !== undefined) {
    const kw = Array.isArray(patch.keywords) ? [...new Set(patch.keywords)] : [];
    if (!kw.length || kw.length > 5 || !kw.every((k) => KEYWORDS.includes(k))) throw new HttpError(400, 'invalid_keywords', '관심사는 목록에서 1~5개를 골라 주세요.');
    sets.keywords = j(kw);
  }
  if (patch.availability !== undefined) sets.availability = j(cleanPattern(patch.availability));
  const row = db.prepare('select * from users where id=?').get(userId);
  if (conditionKeys.length && !row?.interview_done) throw new HttpError(409, 'interview_required', '인터뷰를 마친 뒤에 고칠 수 있어요.');
  if (base !== undefined && row) {
    // 지금 저장된 값을 화면이 받은 모양(publicView self)으로 만들어 칸마다 비교한다. 선호 나이는 범위 검사를 거치지 않은 저장된 값 그대로 비교한다.
    const saved = publicView(row, { self: true });
    for (const k of sent) {
      if (!sameValue(canon(k, base[k]), canon(k, saved[k]))) throw new HttpError(409, k === 'availability' ? 'availability_changed' : 'profile_changed', k === 'availability' ? AVAILABILITY_CHANGED : PROFILE_CHANGED);
    }
  }
  if (sets.nickname !== undefined) assertNicknameFree(db, sets.nickname, userId);
  if (cleaned.traits) sets.traits = j(cleaned.traits);
  if (cleaned.values) sets.vals = j(cleaned.values);
  if (cleaned.lifestyle) sets.lifestyle = j(cleaned.lifestyle);
  if (cleaned.pref) sets.pref = j(cleaned.pref);
  const keys = Object.keys(sets);
  if (!keys.length) return;
  db.prepare(`update users set ${keys.map((k) => `${k}=?`).join(', ')} where id=?`).run(...keys.map((k) => sets[k]), userId);
}

/**
 * 새 사진 경로를 저장하고, 지울 옛 사진 파일 이름을 돌려줍니다 (지울 것이 없으면 null).
 * 읽기·확인·쓰기를 한 트랜잭션에서 하므로, 사진을 동시에 올린 두 요청이 같은 옛 경로를 지우려 하지 않고 각자 '바로 앞 사진'만 지웁니다.
 * 옛 경로가 정확히 /uploads/profile/<이미지 이름> 이고 (새 경로와 대소문자까지 포함해 다르고) 다른 회원이 그 경로를 쓰지 않을 때만 (대소문자만 다른 경로도 같은 경로로 본다) 이름을 돌려줍니다.
 */
export function setPhoto(db, userId, path) {
  return tx(db, () => {
    const before = db.prepare('select photo_path from users where id=?').get(userId)?.photo_path ?? null;
    db.prepare('update users set photo_path=? where id=?').run(path, userId);
    const name = profileNameOf(before);
    if (!name || sameImageName(before, path)) return null; // 새 경로가 옛 경로와 같거나 대소문자만 다르면 같은 파일이다
    // 대소문자만 다른 경로를 쓰는 회원이 있어도 같은 파일이다 (윈도우·맥의 폴더). lower() 는 imageNameKey 와 같은 ASCII 소문자 변환이다.
    return db.prepare('select 1 from users where lower(photo_path)=?').get(imageNameKey(before)) ? null : name;
  });
}
