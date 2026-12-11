// 추천 특징 벡터 φ(u, c) — 모든 값은 0~1
import { BUSAN_DISTRICTS, distanceKm } from '../lib/geo.js';
import { pj } from '../db.js';

const NEUTRAL = 0.5;
// 거리 기준: 15km(부산 동서 폭의 절반). 도시 전체 폭(약 31km)으로 나누면 시내 거리 차이가 0.2 안쪽으로 뭉개져
// 학습해도 순위가 거의 바뀌지 않아서, 다른 특징과 같은 0~1 폭을 쓰도록 정했습니다.
export const DISTANCE_REF_KM = 15;
const DRINK_ORDER = { no: 0, sometimes: 1, often: 2 };

/** DB 행을 서비스용 객체로: JSON 컬럼을 풀고 vals → values 로 옮깁니다. */
export function hydrateUser(row) {
  if (!row) return null;
  const parse = (v, fb) => (typeof v === 'string' ? pj(v, fb) : v ?? fb);
  return {
    ...row,
    keywords: parse(row.keywords, []),
    traits: parse(row.traits, {}),
    values: parse(row.values ?? row.vals, {}),
    lifestyle: parse(row.lifestyle, {}),
    pref: parse(row.pref, {}),
    availability: parse(row.availability, {}),
  };
}

export function ageOf(birthYear, year = new Date().getFullYear()) {
  return year - birthYear;
}

function jaccard(a = [], b = []) {
  if (!a.length || !b.length) return NEUTRAL;
  const A = new Set(a);
  const B = new Set(b);
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / new Set([...A, ...B]).size;
}

function personality(t1 = {}, t2 = {}) {
  const axes = ['ei', 'jp', 'ft', 'hs'].filter((k) => t1[k] && t2[k]);
  if (!axes.length) return NEUTRAL;
  if (axes.length < 4) return (axes.filter((k) => t1[k] === t2[k]).length + (4 - axes.length) * NEUTRAL) / 4;
  return axes.filter((k) => t1[k] === t2[k]).length / 4;
}

function values(v1 = {}, v2 = {}) {
  const part = (k) => (v1[k] && v2[k] ? (v1[k] === v2[k] ? 1 : 0) : NEUTRAL);
  return (part('contact') + part('date')) / 2;
}

function ageFit(pref = {}, birthYear, year) {
  if (!birthYear || pref.ageMin === undefined || pref.ageMax === undefined) return NEUTRAL;
  const age = ageOf(birthYear, year);
  if (age >= pref.ageMin && age <= pref.ageMax) return 1;
  const gap = age < pref.ageMin ? pref.ageMin - age : age - pref.ageMax;
  return Math.max(0, 1 - gap / 5);
}

function distance(d1, d2) {
  const a = BUSAN_DISTRICTS[d1];
  const b = BUSAN_DISTRICTS[d2];
  if (!a || !b) return NEUTRAL;
  return Math.max(0, 1 - distanceKm(a, b) / DISTANCE_REF_KM);
}

function lifestyle(l1 = {}, l2 = {}) {
  const drink = l1.drink in DRINK_ORDER && l2.drink in DRINK_ORDER
    ? 1 - Math.abs(DRINK_ORDER[l1.drink] - DRINK_ORDER[l2.drink]) / 2 : NEUTRAL;
  const smoke = l1.smoke && l2.smoke ? (l1.smoke === l2.smoke ? 1 : 0) : NEUTRAL;
  return (drink + smoke) / 2;
}

export function featureVector(u, c, year = new Date().getFullYear()) {
  return {
    interest: jaccard(u.keywords, c.keywords),
    personality: personality(u.traits, c.traits),
    values: values(u.values, c.values),
    age: ageFit(u.pref, c.birth_year, year),
    distance: distance(u.district, c.district),
    lifestyle: lifestyle(u.lifestyle, c.lifestyle),
    job: u.job_type && c.job_type ? (u.job_type === c.job_type ? 1 : 0) : NEUTRAL,
    verified: c.badge_verified ? 1 : 0,
  };
}
