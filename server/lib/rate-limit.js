// 메모리 횟수 제한 (슬라이딩 창). 서버 프로세스 하나가 전제이고, 서버를 다시 켜면 0 부터 센다.
import { HttpError } from './http.js';

const WINDOW_MS = 10 * 60 * 1000;
const PRUNE_OVER = 5000;       // 키가 이만큼을 넘으면
const PRUNE_EVERY_MS = 60 * 1000; // 마지막 정리 뒤 이만큼 지났을 때 hit 에서 오래된 기록을 버린다

/** 키마다 시각 배열을 둔다. 창 안은 t > now - windowMs 이다. */
export function createRateLimiter({ windowMs, max }) {
  const hits = new Map();
  let lastPrune = -Infinity;
  const inside = (arr, now) => arr.filter((t) => t > now - windowMs);

  function prune(now) {
    for (const [key, arr] of hits) {
      const kept = inside(arr, now);
      if (kept.length) hits.set(key, kept); else hits.delete(key);
    }
    lastPrune = now;
  }

  return {
    windowMs,
    max,
    /** now 를 기록하고 창 안의 횟수 (이번 것 포함) 를 돌려준다. */
    hit(key, now) {
      if (hits.size > PRUNE_OVER && now - lastPrune >= PRUNE_EVERY_MS) prune(now);
      const arr = inside(hits.get(key) || [], now);
      arr.push(now);
      hits.set(key, arr);
      return arr.length;
    },
    /** 기록하지 않고 창 안의 횟수를 센다. */
    count(key, now) {
      const arr = hits.get(key);
      return arr ? inside(arr, now).length : 0;
    },
    reset(key) { hits.delete(key); },
    size() { return hits.size; },
  };
}

/** 앱마다 새로 만든다 (시험끼리 섞이지 않게). */
export function createLimits() {
  return {
    codeTarget: createRateLimiter({ windowMs: WINDOW_MS, max: 3 }),
    codeIp: createRateLimiter({ windowMs: WINDOW_MS, max: 120 }),
    loginFail: createRateLimiter({ windowMs: WINDOW_MS, max: 10 }),
  };
}

/** 창 안의 횟수가 한도에 이르렀으면 429. 세지는 않는다. */
export function assertBelow(limiter, key, now) {
  if (limiter.count(key, now) >= limiter.max) {
    throw new HttpError(429, 'too_many_requests', '요청이 너무 많아요. 10분쯤 뒤에 다시 시도해 주세요.');
  }
}
