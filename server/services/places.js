// 장소 추천 — 두 사람 활동 구의 중간 지점에서 가까운 공개 장소 순
import { BUSAN_DISTRICTS, distanceKm, midpoint } from '../lib/geo.js';

export const SLOT_KIND = { lunch: '식당', afternoon: '카페', evening: '식당' };

/** 두 장소 줄이 '같은 곳'인지 가르는 열 (이름·구·종류·좌표). 설명·보임 여부 같은 것이 바뀌어도 같은 곳으로 본다. */
export const VENUE_SAME_KEYS = ['name', 'district', 'kind', 'lat', 'lng'];

/** 장소의 '같은 곳' 열 값만 뽑아 둔다 (조율이 본 장소를 저장 직전에 다시 비교하려고). 없는 장소면 null. */
export function venueSnapshot(db, id) {
  const v = db.prepare('select name, district, kind, lat, lng from venues where id=?').get(Number(id));
  return v ? { id: Number(id), ...Object.fromEntries(VENUE_SAME_KEYS.map((k) => [k, v[k]])) } : null;
}

export function searchPlaces(db, districtA, districtB, kind = null, limit = 3) {
  const a = BUSAN_DISTRICTS[districtA];
  const b = BUSAN_DISTRICTS[districtB];
  if (!a || !b) return [];
  const mid = midpoint(a, b);
  const rows = kind
    ? db.prepare('select * from venues where visible=1 and is_public=1 and kind=?').all(kind)
    : db.prepare('select * from venues where visible=1 and is_public=1').all();
  return rows
    .map((v) => ({
      id: v.id, name: v.name, district: v.district, kind: v.kind, description: v.description,
      distanceKm: Math.round(distanceKm(mid, { lat: v.lat, lng: v.lng }) * 10) / 10,
    }))
    .sort((x, y) => x.distanceKm - y.distanceKm || x.id - y.id)
    .slice(0, limit);
}
