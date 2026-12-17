// 회원 화면의 '추천 조건' 묶음과 '서로 소개하기' 표시에 쓰는 순수 함수·문장 (브라우저 API 를 쓰지 않아 node:test 로 시험한다)
import { TRAIT_AXES, VALUE_OPTIONS, LIFESTYLE_OPTIONS } from './labels.js';

export const PREF_AFTER_NOTE = '바꾼 조건은 [후보 리스트] 순위에 바로 반영돼요. 오늘의 추천은 하루 한 명이라 이미 도착한 추천은 바뀌지 않고, 다음 추천을 고를 때부터 바뀐 조건으로 계산해요 (나에게 먼저 호감을 보낸 분이 있으면 그분이 먼저 소개돼요).';
export const IDEAL_NOTE = '이상형 글은 [후보 리스트]에서 내 프로필을 열어 본 분이 읽는 소개예요. 추천 순서를 정하는 데는 쓰이지 않아요.';
export const INTERVIEW_FIRST_NOTE = '추천 조건은 AI 인터뷰를 마치면 여기서 고칠 수 있어요.';
export const PREF_SAVED_NOTICE = '추천 조건을 저장했어요.';
export const INTERVIEW_REQUIRED_FALLBACK = '인터뷰를 마친 뒤에 고칠 수 있어요.';
export const PREF_UNCHANGED_NOTICE = '바뀐 것이 없어요.';

/** 나이 칸 아래 안내. 범위는 글로만 알리고 입력칸에 min·max 를 넣지 않는다 (인터뷰가 저장한 나이가 범위 밖일 수 있어, 브라우저 검사가 다른 묶음의 저장까지 막으면 안 된다). */
export function ageRangeNote(bounds) {
  return bounds ? `상대 나이를 바꿔 저장할 때는 ${bounds.min}~${bounds.max}세 안에서 골라 주세요. 지금 저장된 나이가 이 범위 밖이어도 나이를 바꾸지 않으면 다른 조건은 저장돼요.` : '';
}

/** 오늘의 추천 카드: 상대에게도 내가 소개됐을 때만 보여 주는 한 줄. */
export const MUTUAL_NOTICE = '바다가 두 분을 서로에게 소개했어요. 이 분의 오늘의 추천에도 내 프로필이 올라가 있어요.';
export function mutualNotice(pick) {
  return pick?.mutual === true ? MUTUAL_NOTICE : '';
}

const GROUPS = [
  { name: 'traits', word: '성격', options: Object.fromEntries(Object.entries(TRAIT_AXES).map(([k, v]) => [k, v.options])) },
  { name: 'values', word: '연락·데이트 방식', options: VALUE_OPTIONS },
  { name: 'lifestyle', word: '음주·흡연', options: LIFESTYLE_OPTIONS },
];

/** 응답(GET /api/app/me)에서 입력칸의 나이 범위를 읽는다. 맨 위의 prefAgeRange 가 먼저, 없으면 user 안의 것. 모양이 맞지 않으면 null (화면은 min·max 를 생략한다). */
export function prefAgeBounds(resp) {
  for (const v of [resp?.prefAgeRange, resp?.user?.prefAgeRange]) {
    if (Array.isArray(v) && v.length === 2 && v.every(Number.isInteger) && v[0] <= v[1]) return { min: v[0], max: v[1] };
  }
  return null;
}

/** 서버의 user 를 폼 값으로. 목록에 없는 값은 고르지 않은 것으로 본다. */
export function prefStateOf(user) {
  const pickGroup = (name) => {
    const out = {};
    const src = user?.[name] || {};
    const options = GROUPS.find((g) => g.name === name).options;
    for (const key of Object.keys(options)) if (typeof src[key] === 'string' && Object.hasOwn(options[key], src[key])) out[key] = src[key];
    return out;
  };
  const age = (v) => (Number.isInteger(v) ? String(v) : '');
  return { traits: pickGroup('traits'), values: pickGroup('values'), lifestyle: pickGroup('lifestyle'), ageMin: age(user?.pref?.ageMin), ageMax: age(user?.pref?.ageMax) };
}

/** 폼 값의 복사본 (고르는 동안 바뀌는 값과 저장된 값을 따로 둔다). */
export function clonePrefState(s) {
  return { traits: { ...s?.traits }, values: { ...s?.values }, lifestyle: { ...s?.lifestyle }, ageMin: s?.ageMin ?? '', ageMax: s?.ageMax ?? '' };
}

const AGE_RE = /^\d+$/;

/** 서버가 준 user 에서 추천 조건 묶음의 원본 (복사본). 저장할 때 보내는 묶음의 base 로 그대로 쓴다 — 서버의 비교와 같은 값이어야 해서 prefStateOf 처럼 걸러 내지 않는다. */
export function prefBaseOf(user) {
  const copy = (v) => (v && typeof v === 'object' ? { ...v } : v ?? null);
  return { traits: copy(user?.traits), values: copy(user?.values), lifestyle: copy(user?.lifestyle), pref: copy(user?.pref) };
}

/** 저장된 값(saved, 폼 모양)에서 만든 base. 서버 원본(prefBaseOf)을 따로 넘기지 않은 호출에서만 쓴다. */
function prefBaseFromState(saved) {
  const age = (v) => (AGE_RE.test(String(v ?? '')) ? Number(v) : null);
  const hasAge = age(saved?.ageMin) !== null && age(saved?.ageMax) !== null;
  return { traits: { ...saved?.traits }, values: { ...saved?.values }, lifestyle: { ...saved?.lifestyle }, pref: hasAge ? { ageMin: age(saved.ageMin), ageMax: age(saved.ageMax) } : null };
}

/**
 * 폼 값 → PUT /api/app/me 에 보낼 묶음. saved(서버에 저장된 값)와 다른 묶음만 보낸다 (traits·values·lifestyle 은 한 칸만 달라도 그 묶음 전체, pref 는 두 나이 모두).
 * 인터뷰가 저장한 나이는 가입 가능 범위 밖일 수 있어서, 나이를 바꾸지 않았는데 pref 를 보내면 서버가 400 invalid_pref 로 거절하기 때문이다.
 * saved 가 있으면 보내는 묶음마다 base.<묶음> 에 화면이 읽어 온 서버 값을 함께 보낸다 (고침 9차: 값 없이 덮어쓰지 않는다. rawBase 는 prefBaseOf(user) 의 원본).
 * 바뀐 묶음에 빈 칸이나 목록에 없는 값이 있으면 { ok: false, message }. 바뀐 것이 없으면 { ok: true, unchanged: true, body: {} } (보내지 않는다).
 * saved 가 없으면 모두 바뀐 것으로 보고 base 는 붙이지 않는다. 서버가 마지막에 다시 검사하고, 여기서는 400 으로 돌아올 흔한 실수를 먼저 알려 줄 뿐이다.
 * bounds(가입 가능 나이)는 pref 를 보낼 때만 확인한다.
 */
export function buildPrefBody(form, saved = null, bounds = null, rawBase = null) {
  const body = {};
  for (const g of GROUPS) {
    const keys = Object.keys(g.options);
    if (saved && !keys.some((k) => form?.[g.name]?.[k] !== saved?.[g.name]?.[k])) continue;
    const picked = {};
    for (const key of Object.keys(g.options)) {
      const v = form?.[g.name]?.[key];
      if (typeof v !== 'string' || !Object.hasOwn(g.options[key], v)) return { ok: false, message: `${g.word}을(를) 모두 골라 주세요.` };
      picked[key] = v;
    }
    body[g.name] = picked;
  }
  const num = (v) => (typeof v === 'number' ? String(v) : String(v ?? '').trim());
  const a = num(form?.ageMin);
  const b = num(form?.ageMax);
  if (!saved || a !== num(saved.ageMin) || b !== num(saved.ageMax)) {
    if (!AGE_RE.test(a) || !AGE_RE.test(b)) return { ok: false, message: '상대 나이는 숫자로 적어 주세요.' };
    const ageMin = Number(a);
    const ageMax = Number(b);
    if (ageMin > ageMax) return { ok: false, message: '최소 나이가 최대 나이보다 클 수 없어요.' };
    if (bounds && (ageMin < bounds.min || ageMax > bounds.max)) return { ok: false, message: `상대 나이는 ${bounds.min}~${bounds.max}세 안에서 골라 주세요.` };
    body.pref = { ageMin, ageMax };
  }
  if (!Object.keys(body).length) return { ok: true, unchanged: true, body };
  if (saved) {
    const source = rawBase || prefBaseFromState(saved);
    body.base = Object.fromEntries(Object.keys(body).map((k) => [k, source[k] ?? null]));
  }
  return { ok: true, body };
}

const PROFILE_TEXT = ['nickname', 'district', 'intro', 'idealType'];

/** 서버가 준 user 에서 프로필 칸의 원본 (복사본). 저장할 때 보내는 칸의 base 로 그대로 쓴다. */
export function profileBaseOf(user) {
  return {
    nickname: user?.nickname ?? '', district: user?.district ?? '', intro: user?.intro ?? '', idealType: user?.idealType ?? '',
    keywords: Array.isArray(user?.keywords) ? [...user.keywords] : [],
  };
}

const sameSet = (x, y) => x.length === y.length && [...new Set(x)].sort().join('\n') === [...new Set(y)].sort().join('\n');

/**
 * 프로필 폼 값 → PUT /api/app/me 에 보낼 본문. 서버에서 읽어 온 값(base)과 다른 칸만 보내고, 보내는 칸마다 base.<칸> 에 그 서버 값을 함께 보낸다 (고침 9차).
 * 글 칸은 앞뒤 공백을 뗀 값끼리, 관심사는 순서 없이 비교한다. 바뀐 것이 없으면 { ok: true, unchanged: true, body: {} }.
 * 이 함수는 추천 조건 묶음(성격·연락·음주·나이)을 보내지 않는다 (그 묶음은 buildPrefBody 가 따로 만든다).
 * base 를 모르면 값 없이 덮어쓰는 길이 되므로 { ok: false, message } 로 거절한다.
 */
export function buildProfileBody(form, base) {
  if (!base) return { ok: false, message: '화면을 새로 고친 뒤 다시 저장해 주세요.' };
  const body = {};
  const sent = {};
  for (const k of PROFILE_TEXT) {
    const v = String(form?.[k] ?? '').trim();
    if (v !== String(base[k] ?? '').trim()) { body[k] = v; sent[k] = base[k]; }
  }
  const kw = Array.isArray(form?.keywords) ? form.keywords : [];
  if (!sameSet(kw, base.keywords || [])) { body.keywords = [...kw]; sent.keywords = [...(base.keywords || [])]; }
  if (!Object.keys(body).length) return { ok: true, unchanged: true, body: {} };
  body.base = sent;
  return { ok: true, body };
}
