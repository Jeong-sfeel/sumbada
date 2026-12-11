// 일정 비교 — 주간 가능 시간 패턴을 앞으로 7일의 날짜·슬롯으로 펼쳐 교집합을 구합니다.
import { addDays, weekdayOf, SLOTS, WEEKDAYS } from '../lib/time.js';

export const SLOT_KEY_RE = /^(\d{4}-\d{2}-\d{2})\|(lunch|afternoon|evening)$/;

/** 내일부터 days 일 동안의 'YYYY-MM-DD|slot' 목록 (시간순) */
export function expandPattern(pattern = {}, fromKey, days = 7) {
  const out = [];
  for (let i = 1; i <= days; i++) {
    const key = addDays(fromKey, i);
    const slots = pattern[weekdayOf(key)] || [];
    for (const s of SLOTS) if (slots.includes(s)) out.push(`${key}|${s}`);
  }
  return out;
}

export function compareSchedules(patternA, patternB, fromKey) {
  const b = new Set(expandPattern(patternB, fromKey));
  return expandPattern(patternA, fromKey).filter((k) => b.has(k));
}

/** 주간 패턴 입력 정리: 알 수 없는 요일·슬롯은 버립니다. */
export function cleanPattern(pattern) {
  const out = {};
  if (!pattern || typeof pattern !== 'object') return out;
  for (const d of WEEKDAYS) {
    const list = Array.isArray(pattern[d]) ? pattern[d].filter((s) => SLOTS.includes(s)) : [];
    if (list.length) out[d] = [...new Set(list)];
  }
  return out;
}
