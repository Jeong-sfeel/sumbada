// 장소 추천 — 두 사람 활동 구의 중간 지점에서 가까운 공개 장소 순
import { BUSAN_DISTRICTS, distanceKm, midpoint } from '../lib/geo.js';

export const SLOT_KIND = { lunch: '식당', afternoon: '카페', evening: '식당' };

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
