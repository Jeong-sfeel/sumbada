// 앱 설정 (관리자 '설정' 화면에서 최고관리자가 바꿉니다)
import { HttpError } from '../lib/http.js';

export const DEFAULT_SETTINGS = {
  demo_mode: true,            // 인증번호 화면 표시 · 하루 넘기기 · [만났어요] 조기 사용
  demo_accept_rate: 0.6,      // 데모 상대 최소 수락 확률
  interest_daily_limit: 3,    // 하루 관심 표시 한도
  birth_year_min: 1996,
  birth_year_max: 2007,
  verify_mode: 'demo',        // 'demo' | 'admin' | 'sms'(미구현)
  connection_fee_enabled: false, // 연결 요금 (모의 결제). 켜져 있을 때 생기는 매칭만 두 사람이 [연결하기]를 눌러야 대화방이 열린다
  connection_fee_amount: 4900,   // 1인 연결 요금 (원)
  connection_free_count: 1,      // 1인 무료 연결 횟수
  connection_wait_days: 3,       // 연결을 기다리는 기간 (일, 실제 시간)
};

const VALIDATORS = {
  demo_mode: (v) => typeof v === 'boolean',
  demo_accept_rate: (v) => typeof v === 'number' && v >= 0 && v <= 1,
  interest_daily_limit: (v) => Number.isInteger(v) && v >= 0 && v <= 20,
  birth_year_min: (v) => Number.isInteger(v) && v >= 1950 && v <= 2010,
  birth_year_max: (v) => Number.isInteger(v) && v >= 1950 && v <= 2010,
  verify_mode: (v) => ['demo', 'admin', 'sms'].includes(v),
  connection_fee_enabled: (v) => typeof v === 'boolean',
  connection_fee_amount: (v) => Number.isInteger(v) && v >= 0 && v <= 100000,
  connection_free_count: (v) => Number.isInteger(v) && v >= 0 && v <= 10,
  connection_wait_days: (v) => Number.isInteger(v) && v >= 1 && v <= 14,
};

export function getSetting(db, key) {
  const row = db.prepare('select value from app_settings where key=?').get(key);
  return row ? JSON.parse(row.value) : DEFAULT_SETTINGS[key];
}

export function setSetting(db, key, value) {
  if (!(key in DEFAULT_SETTINGS)) throw new HttpError(400, 'invalid_setting', `알 수 없는 설정: ${key}`);
  if (!VALIDATORS[key](value)) throw new HttpError(400, 'invalid_setting', `${key} 값이 올바르지 않습니다.`);
  db.prepare('insert into app_settings(key, value) values (?, ?) on conflict(key) do update set value=excluded.value')
    .run(key, JSON.stringify(value));
}

/**
 * 저장하기 전에 설정 묶음(patch)을 검사만 합니다 (저장하지 않음). 하나라도 틀리면 HttpError(400)를 던집니다.
 * 모르는 키, 값 검사, 출생연도 범위(patch 를 base 에 합친 값으로 비교)를 본다. 여러 키를 한 번에 저장하는 곳은 이걸 먼저 부른다.
 */
export function validateSettingsPatch(patch, base = DEFAULT_SETTINGS) {
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(DEFAULT_SETTINGS, key)) throw new HttpError(400, 'invalid_setting', `알 수 없는 설정: ${key}`);
    if (!VALIDATORS[key](value)) throw new HttpError(400, 'invalid_setting', `${key} 값이 올바르지 않습니다.`);
  }
  const merged = { ...base, ...patch };
  if (merged.birth_year_min > merged.birth_year_max) throw new HttpError(400, 'invalid_setting', '출생연도 범위가 올바르지 않아요.');
}

/**
 * 화면이 읽어 온 값(base)이 서버의 지금 값(current)과 같은지 본다. base 는 이번에 보내는 키들의 값이다.
 * base 가 객체가 아니거나 보내는 키가 base 에 빠져 있으면 400 base_required, 보내는 키 가운데 하나라도 지금 값과 다르면 409 settings_changed.
 * 보내지 않는 키는 보지 않는다 (다른 사람이 그 키를 바꿔도 충돌하지 않는다). 읽고-비교하고-쓰는 일이 한 트랜잭션이도록 트랜잭션 안에서 부른다.
 */
export function assertSettingsSeen(current, patch, base) {
  if (base === null || typeof base !== 'object' || Array.isArray(base) || Object.keys(patch).some((k) => !Object.hasOwn(base, k))) {
    throw new HttpError(400, 'base_required', '화면을 새로 고친 뒤 다시 저장해 주세요.');
  }
  if (Object.keys(patch).some((k) => JSON.stringify(current[k]) !== JSON.stringify(base[k]))) {
    throw new HttpError(409, 'settings_changed', '그 사이 다른 곳에서 설정이 바뀌었어요. 값을 확인한 뒤 다시 저장해 주세요.');
  }
}

export function getAllSettings(db) {
  const out = {};
  for (const k of Object.keys(DEFAULT_SETTINGS)) out[k] = getSetting(db, k);
  return out;
}
