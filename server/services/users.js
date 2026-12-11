// 회원 가입·로그인·공개 프로필·프로필 수정
import { HttpError, str, int, oneOf } from '../lib/http.js';
import { DISTRICT_NAMES } from '../lib/geo.js';
import { j, tx } from '../db.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { getSetting } from './settings.js';
import { peekToken, consumeToken, normalizeTarget, maskPhone } from './verification.js';
import { hydrateUser, ageOf } from './features.js';
import { cleanPattern } from './schedule.js';
import { KEYWORDS } from '../../public/shared/labels.js';

function assertNicknameFree(db, nickname, exceptId = 0) {
  if (db.prepare('select 1 from users where nickname=? and id!=?').get(nickname, exceptId)) {
    throw new HttpError(409, 'nickname_taken', '이미 쓰고 있는 닉네임이에요.');
  }
}

export async function createUser(db, input, now = Date.now()) {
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
  if (db.prepare('select 1 from users where phone=?').get(phone)) throw new HttpError(409, 'phone_taken', '이미 가입한 휴대폰 번호예요. 로그인해 주세요.');
  const email = input.emailToken ? peekToken(db, input.emailToken, 'email', now) : null;
  const passwordHash = await hashPassword(password);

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
  if (!row || !(await verifyPassword(String(password ?? ''), row.password_hash))) {
    throw new HttpError(401, 'invalid_credentials', '휴대폰 번호 또는 비밀번호가 맞지 않아요.');
  }
  if (row.status !== 'active') throw new HttpError(403, 'suspended', '이용이 정지된 계정입니다.');
  return hydrateUser(row);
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

export function updateProfile(db, userId, patch = {}) {
  const sets = {};
  if (patch.nickname !== undefined) {
    sets.nickname = str(patch.nickname, { min: 2, max: 12, field: 'nickname' });
    assertNicknameFree(db, sets.nickname, userId);
  }
  if (patch.intro !== undefined) sets.intro = str(patch.intro, { max: 500, field: 'intro', optional: true });
  if (patch.idealType !== undefined) sets.ideal_type = str(patch.idealType, { max: 500, field: 'idealType', optional: true });
  if (patch.district !== undefined) sets.district = oneOf(patch.district, DISTRICT_NAMES, 'district');
  if (patch.keywords !== undefined) {
    const kw = Array.isArray(patch.keywords) ? [...new Set(patch.keywords)] : [];
    if (!kw.length || kw.length > 5 || !kw.every((k) => KEYWORDS.includes(k))) throw new HttpError(400, 'invalid_keywords', '관심사는 목록에서 1~5개를 골라 주세요.');
    sets.keywords = j(kw);
  }
  if (patch.availability !== undefined) sets.availability = j(cleanPattern(patch.availability));
  const keys = Object.keys(sets);
  if (!keys.length) return;
  db.prepare(`update users set ${keys.map((k) => `${k}=?`).join(', ')} where id=?`).run(...keys.map((k) => sets[k]), userId);
}

export function setPhoto(db, userId, path) {
  db.prepare('update users set photo_path=? where id=?').run(path, userId);
}
