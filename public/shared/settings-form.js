// 설정 화면의 순수 함수
import { commaNumber } from './pricing-text.js';

/** obj 에서 keys 에 든 키만 뽑는다 (없는 키는 건너뛴다). 저장할 때 보내는 값들의 '화면이 읽어 온 값'(base)을 만든다. */
export function pickKeys(obj, keys) {
  const out = {};
  for (const k of keys) if (obj && Object.hasOwn(obj, k)) out[k] = obj[k];
  return out;
}

const VERIFY_LABELS = { demo: '데모', admin: '관리자 확인', sms: '외부 SMS' };
/** 저장이 거절됐을 때 안내에 남길 '방금 적은 값' 줄들 (칸은 서버의 지금 값으로 다시 채워지므로, 적은 값을 읽을 수 있게 남긴다). */
export function describeSettings(values) {
  const v = values || {};
  const rows = [
    ['데모 모드', v.demo_mode === undefined ? undefined : (v.demo_mode ? '켬' : '끔')],
    ['데모 상대 최소 수락률', v.demo_accept_rate],
    ['하루 관심 표시 한도', v.interest_daily_limit],
    ['가입 가능 출생연도 (부터)', v.birth_year_min],
    ['가입 가능 출생연도 (까지)', v.birth_year_max],
    ['인증 방식', v.verify_mode === undefined ? undefined : (VERIFY_LABELS[v.verify_mode] || v.verify_mode)],
    ['연결 요금', v.connection_fee_enabled === undefined ? undefined : (v.connection_fee_enabled ? '켬' : '끔')],
    ['연결 요금 금액', v.connection_fee_amount === undefined ? undefined : `${commaNumber(v.connection_fee_amount)}원`],
    ['무료 연결 횟수', v.connection_free_count === undefined ? undefined : `${v.connection_free_count}회`],
    ['연결을 기다리는 기간', v.connection_wait_days === undefined ? undefined : `${v.connection_wait_days}일`],
  ];
  return rows.map(([label, value]) => `${label}: ${value === undefined ? '-' : value}`);
}

/** 칸에 적은 값(values) 가운데 화면이 읽어 온 값(base)과 다른 것만 돌려준다 (고치지 않은 칸은 보내지 않는다). base 에 없는 키는 바뀐 것으로 본다. */
export function changedSettings(values, base) {
  const out = {};
  for (const [k, v] of Object.entries(values || {})) {
    if (!base || !Object.hasOwn(base, k) || base[k] !== v) out[k] = v; // !== : -0 은 0 과 같고, NaN(빈 숫자 칸)은 늘 바뀐 것으로 본다
  }
  return out;
}

const SETTING_LABELS = {
  demo_mode: '데모 모드', demo_accept_rate: '데모 상대 최소 수락률', interest_daily_limit: '하루 관심 표시 한도',
  birth_year_min: '가입 가능 출생연도 (부터)', birth_year_max: '가입 가능 출생연도 (까지)', verify_mode: '인증 방식',
  connection_fee_enabled: '연결 요금', connection_fee_amount: '연결 요금 금액', connection_free_count: '무료 연결 횟수', connection_wait_days: '연결을 기다리는 기간',
};

/**
 * 저장에 성공했을 때: 다음 저장의 기준값(base)과 칸이 함께 따라갈 서버의 모든 설정, 그리고 '내가 보내지 않았는데 화면이 읽어 온 값(base)과 달라진' 설정을 돌려준다.
 * (그 사이 다른 최고관리자가 바꾼 칸이다. 기준값만 바꾸고 칸을 옛 값으로 두면 다음 저장 때 그 옛 값이 '내가 바꾼 칸' 으로 잡혀 되돌려 저장된다.)
 * sentKeys = 이번에 보낸 키들. 반환 { base, changedByOthers: 키들, labels: 칸 이름들 }.
 */
export function reconcileSaved(base, sentKeys, serverSettings) {
  const next = { ...(serverSettings || {}) };
  const sent = new Set(sentKeys || []);
  const changedByOthers = Object.keys(next).filter((k) => !sent.has(k) && (!base || !Object.hasOwn(base, k) || base[k] !== next[k]));
  return { base: next, changedByOthers, labels: changedByOthers.map((k) => SETTING_LABELS[k] || k) };
}

/** 숫자 칸의 글자를 숫자로 읽는다. 빈칸·공백·숫자가 아닌 글자는 0 이 아니라 '값 없음' (null). (Number('') 은 0 이라 빈칸이 0 으로 저장되던 길을 없앤다.) */
export function readNumberBox(raw) {
  const t = String(raw ?? '').trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const NUMBER_KEYS = ['demo_accept_rate', 'interest_daily_limit', 'birth_year_min', 'birth_year_max', 'connection_fee_amount', 'connection_free_count', 'connection_wait_days'];

/**
 * 설정 화면의 칸 글자(raw)를 값으로 읽는다. 숫자 칸이 비었으면 값은 null 이고 그 칸의 이름이 missing 에 든다 (화면은 보내기 전에 '값을 적어 주세요' 로 알린다).
 * raw: { demo_mode: boolean, demo_accept_rate: '글자', … , verify_mode: '글자', connection_fee_enabled: boolean, connection_fee_amount: '글자', … }
 */
export function readSettingsForm(raw) {
  const r = raw || {};
  const values = { demo_mode: Boolean(r.demo_mode), verify_mode: r.verify_mode, connection_fee_enabled: Boolean(r.connection_fee_enabled) };
  const missing = [];
  for (const k of NUMBER_KEYS) {
    values[k] = readNumberBox(r[k]);
    if (values[k] === null) missing.push(SETTING_LABELS[k]);
  }
  // 값의 순서를 화면 칸 순서로
  const ordered = {
    demo_mode: values.demo_mode, demo_accept_rate: values.demo_accept_rate, interest_daily_limit: values.interest_daily_limit, birth_year_min: values.birth_year_min, birth_year_max: values.birth_year_max, verify_mode: values.verify_mode,
    connection_fee_enabled: values.connection_fee_enabled, connection_fee_amount: values.connection_fee_amount, connection_free_count: values.connection_free_count, connection_wait_days: values.connection_wait_days,
  };
  return { values: ordered, missing };
}
