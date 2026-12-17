// fetch 래퍼 — JSON 요청·응답, 오류는 { status, code, message } 를 가진 Error 로 던집니다.
import { lockForAccountChange } from './account-lock.js';
import { ACCOUNT_CHANGED_MESSAGE } from '../../../shared/member-guard.js';

let csrfToken = null;
export const setCsrf = (t) => { csrfToken = t; };

// 화면을 연 계정 표시: 서버가 /me 에서 준 actor 글자 (회원 u<번호>.<데이터 표시>, 관리자 a<번호>.<데이터 표시>) 를 그대로 받는다. 화면이 번호로 만들지 않는다. 첫 값만 받는다: 그 뒤 /me 를 다시 읽어도 바꾸지 않는다.
// 값이 있으면 모든 요청에 X-Sumbada-Actor 머리글을 붙이고, 서버는 지금 로그인한 계정과 다르면 409 account_changed, 계정은 같은데 데이터가 백업으로 되돌려졌으면 409 data_restored 로 거절한다.
let actorTag = null;
export const setActor = (tag) => { if (actorTag === null && tag) actorTag = String(tag); };

// api() 를 지나지 않는 요청 (내려받기 링크·폼·새 창) 에도 같은 계정 표시를 붙인다: 서버는 머리글 X-Sumbada-Actor 말고 쿼리 _actor 도 본다.
// 값은 화면을 연 계정으로 고정돼 있어 그릴 때 붙여도 누를 때 붙여도 같다. 계정을 아직 모르면 빈 글자 (붙이지 않는다).
export const actorQuery = () => (actorTag ? `_actor=${encodeURIComponent(actorTag)}` : '');
export function withActor(path) {
  const q = actorQuery();
  if (!q) return path;
  return `${path}${path.includes('?') ? '&' : '?'}${q}`;
}

// 다른 계정으로 로그인됐다는 것을 알았다 (서버 409, 또는 /me 를 다시 읽었더니 다른 번호): 화면을 잠그고, 그 뒤 요청은 보내지 않고 같은 오류로 거절한다.
// 잠그는 코드는 둘이다: account_changed (다른 계정으로 로그인됨), data_restored (그 사이 데이터가 백업으로 되돌려짐). 화면 전체를 잠그는 방식은 같다.
let accountLockedMessage = null;
let accountLockedCode = 'account_changed';
export const isAccountLocked = () => accountLockedMessage !== null;
export const isAccountLockCode = (code) => code === 'account_changed' || code === 'data_restored';

export class ApiError extends Error {
  constructor(status, code, message, body) {
    super(message || code || `HTTP ${status}`);
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

/** 화면 전체를 잠그고 던질 오류를 돌려준다. 회원 앱의 refreshMe 도 같은 길을 쓴다 (화면마다 따로 처리하지 않는다). */
export function failAccountChanged(message, code = 'account_changed') {
  accountLockedMessage = message || ACCOUNT_CHANGED_MESSAGE;
  accountLockedCode = isAccountLockCode(code) ? code : 'account_changed';
  lockForAccountChange(accountLockedMessage);
  return new ApiError(409, accountLockedCode, accountLockedMessage);
}

export async function api(path, { method = 'GET', body, form, signal } = {}) {
  if (accountLockedMessage) throw new ApiError(409, accountLockedCode, accountLockedMessage);
  const headers = { Accept: 'application/json' };
  if (csrfToken && method !== 'GET') headers['X-CSRF-Token'] = csrfToken;
  if (actorTag) headers['X-Sumbada-Actor'] = actorTag;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload, credentials: 'same-origin', signal });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(0, 'network', '네트워크에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (res.status === 409 && isAccountLockCode(data?.error)) throw failAccountChanged(data.message, data.error);
  if (!res.ok) throw new ApiError(res.status, data?.error || 'error', data?.message || '요청을 처리하지 못했어요.', data);
  return data;
}
