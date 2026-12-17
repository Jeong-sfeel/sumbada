// HTTP 오류와 입력 검증 도우미

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

/** async 라우트 핸들러의 오류를 express 오류 처리기로 넘깁니다. */
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** 받은 글을 글자(코드 포인트) 단위로 max 자까지 자른다 (이모지 가운데를 자르지 않는다). 앞뒤 빈칸은 str() 처럼 떼고, 잘린 끝의 빈칸도 뗀다. 너무 길다고 거절하지 않는 곳에서 쓴다. */
export function cutChars(v, max) {
  return [...String(v ?? '').trim()].slice(0, max).join('').trim();
}

export function str(v, { min = 0, max = 2000, field = 'value', optional = false } = {}) {
  if ((v === undefined || v === null || v === '') && optional) return '';
  if (typeof v !== 'string' && typeof v !== 'number') throw new HttpError(400, `invalid_${field}`, `${field} 값이 올바르지 않습니다.`);
  const s = String(v).trim();
  const len = [...s].length;
  if (len < min || len > max) throw new HttpError(400, `invalid_${field}`, `${field}은(는) ${min}~${max}자로 입력해 주세요.`);
  return s;
}

export function int(v, { min = -Infinity, max = Infinity, field = 'value' } = {}) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `invalid_${field}`, `${field} 값이 범위를 벗어났습니다.`);
  return n;
}

export function oneOf(v, list, field = 'value') {
  if (!list.includes(v)) throw new HttpError(400, `invalid_${field}`, `${field} 값이 올바르지 않습니다.`);
  return v;
}
