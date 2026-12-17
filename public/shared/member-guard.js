// 회원 화면의 판단을 모은 순수 함수·문장 (브라우저 API 를 쓰지 않아 node:test 로 시험한다) — 고침 9차
//  - 화면을 연 계정과 지금 로그인한 계정이 다른지 (모양 A)
//  - 가능 시간표를 고쳤는지 (모양 B), 확정 응답에 맞는 안내 (모양 E)
//  - 거절돼도 적던 글을 지우지 않을 때 폼 안에 남기는 안내 (모양 C)
import { escapeHtml } from './escape.js';

/** 서버(409 account_changed)가 문장을 주지 못했을 때 쓰는 문장. 서버가 주면 서버 문장을 쓴다. */
export const ACCOUNT_CHANGED_MESSAGE = '이 화면을 연 뒤 다른 계정으로 로그인됐어요. 화면을 새로 고쳐 주세요.';

/** 거절 뒤에도 적던 글은 지우지 않는다는 안내 (창·폼 안에 남긴다). */
export const KEEP_TEXT_NOTE = '적은 내용은 복사해 둘 수 있어요.';

/** 이 화면을 연 뒤 다른 계정으로 로그인했는지. 다시 읽은 user 가 있고 번호가 다를 때만 참이다 (로그아웃은 다른 계정이 아니다). */
export function accountChanged(before, after) {
  return Boolean(before) && Boolean(after) && before.id !== after.id;
}

/** 화면 전체를 잠그는 409 인지: account_changed (다른 계정으로 로그인됨) 또는 data_restored (백업으로 되돌려져 같은 번호가 다른 것일 수 있음).
 *  이 오류는 화면 전체를 잠그는 곳(api.js)에서 한 번 처리하고, 화면은 따로 다루지 않는다. */
export function isAccountChangedError(err) {
  return Boolean(err) && typeof err === 'object' && err.status === 409 && (err.code === 'account_changed' || err.code === 'data_restored');
}

/** 서버(409 data_restored)가 문장을 주지 못했을 때 쓰는 문장. 서버 문장과 같은 글자다. */
export const DATA_RESTORED_MESSAGE = '이 화면을 연 뒤 데이터가 백업으로 되돌려졌어요. 화면을 새로 고쳐 주세요.';

/**
 * 내 정보를 다시 읽었을 때 (/api/auth/me 는 서버의 계정 확인에서 빠진다) 화면을 잠가야 하는지.
 *  before/after: 열 때의 user 와 다시 읽은 user, openedActor/nowActor: 열 때 고정한 계정 표시와 다시 읽은 응답의 표시.
 *  다시 읽은 user 가 없으면 (로그아웃) null = 지금 동작 그대로. 번호가 다르면 account_changed.
 *  번호는 같은데 표시(데이터 표시)가 다르면 data_restored (백업으로 되돌려져 같은 번호가 다른 회원일 수 있다).
 *  어느 쪽 표시든 모르면 (응답에 actor 가 없음) 번호만 본다. 잠글 필요가 없으면 null, 있으면 { code, message }.
 */
export function accountLockFor(before, after, openedActor, nowActor) {
  if (accountChanged(before, after)) return { code: 'account_changed', message: ACCOUNT_CHANGED_MESSAGE };
  if (Boolean(before) && Boolean(after) && openedActor && nowActor && openedActor !== nowActor) return { code: 'data_restored', message: DATA_RESTORED_MESSAGE };
  return null;
}

/** 로그아웃하지 못했을 때 알리는 문장 (이동하지 않는다). */
export const LOGOUT_FAILED_MESSAGE = '로그아웃하지 못했어요. 연결을 확인하고 다시 눌러 주세요.';

/**
 * 로그아웃 요청의 결과를 화면이 할 일로 바꾼다. err 는 요청이 던진 오류 (성공이면 null).
 *  'leave' = 로그아웃됐다 (성공이거나 401: 이미 로그인이 풀려 있다) → 앞 화면으로 이동
 *  'locked' = 화면 잠금 (account_changed·data_restored): 이동하지 않고 잠금 안내만 남긴다 (새 계정이 로그인된 채다)
 *  'stay' = 그 밖의 실패 (네트워크·5xx …): 이동하지 않고 알린 뒤 단추를 다시 푼다
 */
export function logoutOutcome(err) {
  if (!err) return 'leave';
  if (isAccountChangedError(err)) return 'locked';
  if (typeof err === 'object' && err.status === 401) return 'leave';
  return 'stay';
}

/** 거절(409 · 404)이라 서버의 상태와 맞지 않지만 적던 글은 남겨야 하는지. 계정이 바뀐 경우는 화면 전체가 잠기므로 따로 다루지 않는다. */
export function keepsEntry(err) {
  if (!err || typeof err !== 'object' || isAccountChangedError(err)) return false;
  return err.status === 409 || err.status === 404;
}

/**
 * 적던 글을 둔 채 폼·창 안에 남기는 안내 (HTML). message 는 서버 문장이라 이스케이프한다.
 * 단추는 사용자가 누를 때만 일한다: 기본은 화면을 새로 고치는 [새로 고침] (data-reload).
 */
export function keepNoteHtml(message, { attr = 'data-reload', label = '새로 고침', keep = true } = {}) {
  // keep: false = 복사할 적은 글이 없을 때 (빈 답): '적은 내용은 복사해 둘 수 있어요.' 를 빼고 문장과 단추만 둔다
  return `<div class="notice-box notice-box-warn" role="alert" data-keep-note><p>${escapeHtml(message)}${keep ? ` ${KEEP_TEXT_NOTE}` : ''}</p><button class="btn btn-ghost btn-xs" type="button" ${attr}>${escapeHtml(label)}</button></div>`;
}

const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** 가능 시간표를 뜻으로 맞춘다: 요일 순서, 시간대 순서(사전순), 중복, 빈 요일을 정리하고 모르는 요일은 버린다. */
export function normalizePattern(pattern) {
  const out = {};
  for (const day of DAY_KEYS) {
    const list = pattern?.[day];
    if (!Array.isArray(list)) continue;
    const slots = [...new Set(list.filter((s) => typeof s === 'string'))].sort();
    if (slots.length) out[day] = slots;
  }
  return out;
}

/** 화면의 시간표가 서버에서 읽어 온 시간표와 뜻이 다른지. 칸을 켰다 끄면 빈 요일이 남는데 그것은 같은 시간표다. */
export function patternChanged(pattern, saved) {
  return JSON.stringify(normalizePattern(pattern)) !== JSON.stringify(normalizePattern(saved));
}

/** [이 약속 확정하기] 의 응답(appointment)에 맞는 안내. 한쪽만 확정했으면 약속이 잡혔다고 말하지 않는다. */
export function confirmDoneMessage(appointment) {
  if (appointment?.status === 'confirmed') return '약속을 확정했어요.';
  if (appointment?.status === 'proposed') return '내 확정을 남겼어요. 상대도 확정하면 약속이 잡혀요.';
  return '확정 요청을 보냈어요.';
}
