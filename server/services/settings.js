// 앱 설정 (관리자 '설정' 화면에서 최고관리자가 바꿉니다)
import { HttpError } from '../lib/http.js';

export const DEFAULT_SETTINGS = {
  demo_mode: true,            // 인증번호 화면 표시 · 하루 넘기기 · [만났어요] 조기 사용
  demo_accept_rate: 0.6,      // 데모 상대 최소 수락 확률
  interest_daily_limit: 3,    // 하루 관심 표시 한도
  birth_year_min: 1996,
  birth_year_max: 2007,
  verify_mode: 'demo',        // 'demo' | 'admin' | 'sms'(미구현)
};

const VALIDATORS = {
  demo_mode: (v) => typeof v === 'boolean',
  demo_accept_rate: (v) => typeof v === 'number' && v >= 0 && v <= 1,
  interest_daily_limit: (v) => Number.isInteger(v) && v >= 0 && v <= 20,
  birth_year_min: (v) => Number.isInteger(v) && v >= 1950 && v <= 2010,
  birth_year_max: (v) => Number.isInteger(v) && v >= 1950 && v <= 2010,
  verify_mode: (v) => ['demo', 'admin', 'sms'].includes(v),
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

export function getAllSettings(db) {
  const out = {};
  for (const k of Object.keys(DEFAULT_SETTINGS)) out[k] = getSetting(db, k);
  return out;
}
