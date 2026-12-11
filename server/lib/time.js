// 날짜 키와 시간대 슬롯 (항상 Asia/Seoul 기준)

const KST_OFFSET_MS = 9 * 3600 * 1000; // 한국은 서머타임이 없어 고정 오프셋으로 충분합니다.
const DAY_MS = 86400000;
export const SLOTS = ['lunch', 'afternoon', 'evening'];
export const SLOT_HOURS = { lunch: 12, afternoon: 15, evening: 19 };
export const SLOT_LABELS = { lunch: '점심', afternoon: '오후', evening: '저녁' };
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const WEEKDAY_LABELS = { mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토', sun: '일' };

export function dayKey(now = Date.now(), offsetDays = 0) {
  return new Date(now + KST_OFFSET_MS + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

function keyToUtcMidnight(key) {
  return Date.parse(`${key}T00:00:00Z`);
}

export function addDays(key, n) {
  return new Date(keyToUtcMidnight(key) + n * DAY_MS).toISOString().slice(0, 10);
}

export function weekdayOf(key) {
  return WEEKDAYS[new Date(keyToUtcMidnight(key)).getUTCDay()];
}

/** 해당 날짜·슬롯의 KST 시작 시각(ms) */
export function slotStart(key, slot) {
  return keyToUtcMidnight(key) + SLOT_HOURS[slot] * 3600000 - KST_OFFSET_MS;
}
