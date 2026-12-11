// 부산 16개 구·군 근사 중심 좌표와 거리 계산

export const BUSAN_DISTRICTS = {
  '중구': { lat: 35.1062, lng: 129.0323 },
  '서구': { lat: 35.0979, lng: 129.0244 },
  '동구': { lat: 35.1293, lng: 129.0454 },
  '영도구': { lat: 35.0911, lng: 129.0679 },
  '부산진구': { lat: 35.1631, lng: 129.0532 },
  '동래구': { lat: 35.2049, lng: 129.0837 },
  '남구': { lat: 35.1366, lng: 129.0843 },
  '북구': { lat: 35.1972, lng: 128.9903 },
  '해운대구': { lat: 35.1631, lng: 129.1636 },
  '사하구': { lat: 35.1046, lng: 128.9749 },
  '금정구': { lat: 35.2429, lng: 129.0922 },
  '강서구': { lat: 35.1500, lng: 128.9050 }, // 대저·명지·신호 생활권 중간
  '연제구': { lat: 35.1762, lng: 129.0799 },
  '수영구': { lat: 35.1454, lng: 129.1132 },
  '사상구': { lat: 35.1526, lng: 128.9910 },
  '기장군': { lat: 35.2446, lng: 129.2224 },
};

export const DISTRICT_NAMES = Object.keys(BUSAN_DISTRICTS);

const R = 6371;
const rad = (d) => (d * Math.PI) / 180;

export function distanceKm(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** 좁은 범위라 산술 평균으로 충분합니다. */
export function midpoint(a, b) {
  return { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
}

export const BUSAN_MAX_KM = (() => {
  let max = 0;
  const list = Object.values(BUSAN_DISTRICTS);
  for (const a of list) for (const b of list) max = Math.max(max, distanceKm(a, b));
  return max;
})();
