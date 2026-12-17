// 화면 코드의 판단을 모은 순수 함수 (브라우저 API 를 쓰지 않아 node:test 로 시험한다)
//  - 늦게 온 응답을 버릴지 (가입 인증)
//  - 저장하는 동안 고친 내용이 있었는지 (관리자 편집 화면)
//  - 저장하지 않은 변경이 있을 때 화면을 떠나도 되는지 (메뉴 이동·브라우저 뒤로 가기)

/** 요청을 보낼 때의 값(sentValue)과 응답이 왔을 때의 값(currentValue)이 다르면 늦게 온 응답이라 버린다. */
export function isStaleResponse(sentValue, currentValue) {
  return sentValue !== currentValue;
}

/** 편집한 횟수를 센다. 저장을 보낼 때의 횟수와 응답이 왔을 때의 횟수를 비교해 그 사이 편집이 있었는지 안다. */
export function createEditCounter() {
  let n = 0;
  return {
    bump() { n += 1; return n; },
    get count() { return n; },
  };
}

/**
 * 저장 응답을 받았을 때 화면을 어떻게 할지.
 * 그 사이 편집이 없었으면 서버가 돌려준 문서로 화면을 다시 그리고 '저장 안 한 변경' 표시를 끈다.
 * 편집이 있었으면 화면은 그대로 두고 표시를 유지한다 (고치던 내용이 사라지지 않게). 새 updatedAt 은 어느 쪽이든 받아 둔다.
 */
export function saveOutcome(editsAtSend, editsNow) {
  const editedWhileSaving = editsNow !== editsAtSend;
  return { editedWhileSaving, redraw: !editedWhileSaving, dirty: editedWhileSaving };
}

/** 저장하지 않은 변경이 없거나, 있어도 사용자가 이동을 확인했으면 true. 변경이 없으면 확인을 묻지 않는다. */
export function canLeave(dirty, confirmLeave) {
  return !dirty || confirmLeave() === true;
}

/**
 * 관리자 화면 전환 번호. 화면을 바꿀 때마다 enter() 로 번호를 올리고, 그 화면이 쓰는 함수는 scoped() 로 자기 번호에 묶는다.
 * 떠난 화면의 늦은 저장 응답이 와서 (옛 번호로) 불러도 아무 일도 하지 않으므로, 새 화면의 '저장 안 한 변경' 표시를 끄지 못한다.
 */
export function createViewTracker() {
  let n = 0;
  return {
    enter() { n += 1; return n; },
    isCurrent(id) { return id === n; },
    /** fn 을 id 번호에 묶는다: 그 번호가 지금 화면일 때만 fn 을 부른다. (떠난 화면의 늦은 이동 요청도 이렇게 버린다) */
    scoped(id, fn) { return (...args) => (id === n ? fn(...args) : undefined); },
    /**
     * 화면이 넘기는 정리 함수를 id 번호에 묶는다. 지금 화면이면 register(fn) 으로 맡긴다.
     * 떠난 화면이 늦게 넘긴 정리 함수는 맡지 않고 바로 한 번 실행해 버린다 (새 화면의 정리 함수를 덮어쓰지 못하고, interval·차트도 남지 않는다).
     */
    scopedCleanup(id, register) {
      return (fn) => {
        if (typeof fn !== 'function') return;
        if (id === n) { register(fn); return; }
        try { fn(); } catch { /* 이미 떠난 화면의 정리 오류는 무시 */ }
      };
    },
  };
}

/** 요청이 진행 중인지 한 곳에서 센다. tryStart() 가 false 면 이미 진행 중이라 두 번째 요청을 보내지 않는다. 끝나면(실패해도) end(). */
export function createInFlight() {
  let on = false;
  return {
    tryStart() { if (on) return false; on = true; return true; },
    end() { on = false; },
    get busy() { return on; },
  };
}

/**
 * 입력칸에 보이는 주소(typed)가 인증한 주소(verified)와 같은지. 같으면 빈 글자, 다르면 띄울 안내 문구.
 * kind: 'phone' = 인증번호를 받은 번호, 'email' = 인증을 마친 이메일, 'emailCode' = 인증번호를 받은 이메일 (인증번호를 확인하기 전).
 * 다른 주소를 인증한 채로 넘어가면 가입에는 인증한 주소가 저장되므로, 입력칸과 다르면 넘어가지 않고 알려 준다.
 */
const UNVERIFIED_ADDRESS = {
  phone: '입력한 번호는 아직 인증하지 않았어요. [인증번호 받기]로 인증하거나, 인증번호를 받은 번호로 되돌려 주세요.',
  email: '입력한 이메일 주소는 아직 인증하지 않았어요. [인증번호 받기]로 인증하거나, 인증을 마친 주소로 되돌려 주세요.',
  emailCode: '입력한 이메일 주소는 아직 인증하지 않았어요. [인증번호 받기]로 인증하거나, 인증번호를 받은 주소로 되돌려 주세요.',
};
export function unverifiedAddressMessage(kind, typed, verified) {
  return String(typed ?? '').trim() === verified ? '' : UNVERIFIED_ADDRESS[kind];
}

/** 폼에 저장 안 한 변경이 있으면 요청(승인 요청·바로 게시)을 보내지 않고 띄울 안내 문구, 없으면 빈 글자. 요청은 저장된 내용으로 가기 때문이다. */
export function unsavedRequestMessage(dirty) {
  return dirty ? '먼저 [저장] 을 눌러 주세요. 저장한 내용으로 요청돼요.' : '';
}

/** 폼에 저장 안 한 변경이 있으면 [이 내용으로 되돌리기] 를 보내지 않고 띄울 안내 문구, 없으면 빈 글자. 되돌린 뒤에는 편집창이 서버의 내용으로 다시 그려져 입력이 사라지기 때문이다. */
export function unsavedRestoreMessage(dirty) {
  return dirty ? '저장하지 않은 변경이 있어요. 먼저 [저장] 하거나 새로 고친 뒤 되돌려 주세요.' : '';
}

/** 입력칸의 주소가 비었는지 (비었거나 공백뿐이면 true). 이메일은 선택 항목이라, 인증을 마친 뒤 칸을 비우고 [다음] 을 누르면 이메일 없이 넘어간다. */
export function isBlankAddress(typed) {
  return String(typed ?? '').trim() === '';
}

/** 서버의 내용을 바꾼 요청이 성공했는데 그 뒤 다시 읽기가 실패했을 때 화면에 띄우는 안내. 화면은 옛 내용이라 편집창을 풀지 않는다. */
export const STALE_MESSAGE = '바뀐 내용을 다시 읽지 못했어요. 화면을 새로 고쳐 주세요.';

/** '화면이 옛 내용이라 잠가 둔다'는 표시 하나. mark() 로 걸고, 서버의 새 내용으로 편집창을 다시 그리는 데 성공하면 clear() 로 푼다. */
export function createStaleLock() {
  let on = false;
  return {
    mark() { on = true; },
    clear() { on = false; },
    get stale() { return on; },
  };
}

/**
 * 서버를 바꾼 요청이 성공한 뒤의 다시 읽기. 성공하면 true.
 * 실패하면 오류를 던지지 않고 onStale(STALE_MESSAGE, 오류) 를 한 번 부른 뒤 false 를 돌려준다 (부른 쪽은 화면을 풀지 않는다).
 */
export async function rereadAfterWrite(reread, onStale) {
  try {
    await reread();
    return true;
  } catch (err) {
    // 다른 계정으로 로그인돼 화면 전체가 잠긴 때 (409 account_changed): common/api.js 가 잠금 안내를 띄웠다. 그 위에 '다시 읽지 못했어요' 를 그리거나 화면을 잠그지 않는다.
    if (!isAccountChanged(err)) onStale(STALE_MESSAGE, err);
    return false;
  }
}

/** 입력칸 목록 [{ id, value, saved }] 에서 입력한 값(value)이 저장된 값(saved)과 다른 칸만 돌려준다. 저장된 값을 모르면(undefined) 바뀐 것으로 본다 (한 번 더 저장하는 쪽이 안전하다). */
export function changedFields(fields) {
  return fields.filter((f) => f.value !== f.saved);
}

/** 입력 중인 대체 텍스트를 저장하지 못해서 올리기·삭제를 시작하지 않았을 때 오류 문구 앞에 붙이는 안내. */
export const ALT_STOP_MESSAGE = '대체 텍스트를 저장하지 못해서 하던 일을 멈췄어요.';

/**
 * 읽기 요청을 보낼 때마다 번호를 매겨, 가장 나중에 보낸 요청의 응답만 쓰게 한다 (고침 8차).
 * read(fetcher) 는 { stale: false, value } 또는 { stale: true } 를 돌려준다. 늦게 온 옛 응답은 { stale: true } 라서 화면을 그리면 안 되고, 늦은 옛 요청의 오류도 던지지 않는다.
 * 가장 나중에 보낸 요청의 오류는 그대로 던진다.
 */
export function createLatestRead() {
  let latest = 0;
  return async function read(fetcher) {
    const mine = ++latest;
    try {
      const value = await fetcher();
      return isStaleResponse(mine, latest) ? { stale: true } : { stale: false, value };
    } catch (err) {
      if (isStaleResponse(mine, latest)) return { stale: true };
      throw err;
    }
  };
}

/** 서버가 '지금 상태와 맞지 않는다' 고 409 로 거절한 오류인지 (통신 실패·입력 오류·권한 오류는 아니다). 이때는 화면이 옛 상태일 수 있어 서버의 지금 상태를 다시 읽는다. */
export function isConflictError(err) {
  // 화면 전체가 잠기는 409 (account_changed: 다른 계정으로 로그인됨, data_restored: 데이터가 백업으로 되돌려짐) 는 '그 사이 내용이 바뀌었다' 가 아니다: common/api.js 가 화면을 잠그므로 화면마다 따로 다시 읽거나 '바뀌었다' 안내를 띄우지 않는다.
  return Boolean(err) && typeof err === 'object' && err.status === 409 && !isAccountChanged(err);
}

/** [요청 취소] 가 성공한 뒤 '다시 읽은' 초안의 상태(status)로 고르는 안내. 그 사이 새 요청이 올라와 다시 잠겨 있으면 수정할 수 있다고 알리지 않는다. */
export function cancelDoneMessage(draftStatus) {
  return draftStatus === 'pending'
    ? '요청은 취소했지만 그 사이 다시 승인 요청이 올라왔어요. 지금은 승인 대기 중이라 수정할 수 없어요.'
    : '승인 요청을 취소했어요. 다시 수정할 수 있어요.';
}

/** 초안 저장이 409 (그 사이 초안이 바뀌었거나 승인 요청이 올라왔다) 로 거절됐을 때 화면 맨 위에 계속 남기는 안내. 고치던 내용은 지우지 않고 화면을 잠근다. */
export const SAVE_CONFLICT_MESSAGE = '저장하지 못했어요. 그 사이 다른 곳에서 초안이 바뀌었거나 승인 요청이 올라왔어요. 고치던 내용은 저장되지 않았고, 이 화면은 잠가 뒀어요. 화면을 새로 고치면 서버의 내용이 보여요 (고친 내용은 사라지니 필요하면 먼저 옮겨 적어 주세요).';

/** 게시판에서 저장 안 한 변경이 있는데 글이나 승인 요청이 그 사이 바뀌어 409 로 거절됐을 때 (저장뿐 아니라 승인·삭제 같은 다른 요청도 같다) 편집창에 남기는 안내. 편집창을 서버의 내용으로 다시 그리면 고치던 내용이 사라지므로 그리지 않고 잠근다. */
export const POST_CONFLICT_MESSAGE = '그 사이 글이나 승인 요청이 바뀌어서 방금 한 일은 처리되지 않았어요. 고치던 내용도 저장되지 않았고, 이 편집창은 잠가 뒀어요. 목록에서 그 글을 다시 열면 서버의 내용이 보여요 (고친 내용은 사라지니 필요하면 먼저 옮겨 적어 주세요).';

/** 저장은 서버에서 끝났는데 그 뒤 내 정보를 다시 읽지 못했을 때 (회원 화면) 띄우는 안내. 저장 실패로 알리지 않는다. */
export const SAVED_BUT_STALE_MESSAGE = '저장했어요. 다만 화면을 새로 읽지 못했어요. 새로 고치면 반영돼요.';

// ------------------------------------------------------------------ 고침 9차: 거절된 뒤 적던 글을 지키고, 요청 중에는 폼 전체를 잠근다

/** 글자를 적는 칸인지 (읽기 전용으로 잠가야 글을 읽고 복사할 수 있다). 선택칸·체크칸·파일칸·단추는 false. */
const TYPED_INPUT_TYPES = new Set(['', 'text', 'search', 'number', 'email', 'tel', 'url', 'password', 'date', 'datetime-local', 'time', 'month', 'week']);
export function isTypedField(el) {
  const tag = String(el?.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA') return true;
  return tag === 'INPUT' && TYPED_INPUT_TYPES.has(String(el.type ?? '').toLowerCase());
}

/** 창을 닫는 단추 (data-x). 잠그지 않는다: 잠긴 창도 사용자가 닫을 수 있어야 한다. */
export const isCloseControl = (el) => Boolean(el?.dataset && 'x' in el.dataset);

/**
 * 폼(또는 창) 하나의 입력칸·단추를 한꺼번에 잠그고 푸는 장치.
 *  - setBusy(true/false): 요청을 보내는 동안. 끝나면 풀리지만, freeze() 한 뒤에는 풀리지 않는다 (finally 에서 늘 setBusy(false) 를 불러도 된다).
 *  - freeze(): 요청이 '그 사이 바뀌었다·없어졌다'며 거절됐다. 적은 글은 지우지 않고 읽기 전용으로 둔다. 닫기 단추만 쓸 수 있다.
 * 글자 칸은 readOnly (읽고 복사할 수 있다), 나머지는 disabled. 만들 때 이미 잠겨 있던 칸은 풀지 않는다. 닫기 단추(keep)는 건드리지 않는다.
 */
export function createFormLock(form, keep = isCloseControl) {
  const fields = () => Array.from(form.querySelectorAll('input, select, textarea, button')).filter((el) => !keep(el));
  const initial = new Set(fields().filter((el) => el.disabled || el.readOnly));
  let busy = false;
  let frozen = false;
  const apply = () => {
    const on = busy || frozen;
    for (const el of fields()) {
      if (initial.has(el)) continue;
      if (isTypedField(el)) el.readOnly = on; else el.disabled = on;
    }
  };
  return {
    setBusy(on) { busy = Boolean(on); apply(); },
    freeze() { frozen = true; apply(); },
    get busy() { return busy; },
    get frozen() { return frozen; },
  };
}

/**
 * 쓰기가 거절된 까닭이 '내가 본 화면이 옛 상태라서'인지: 없어졌다(404)거나, 그 사이 바뀌었다는 409.
 * 이름이 이미 있다·약속에 쓰이는 장소다·마지막 최고관리자다 (고쳐서 다시 보낼 수 있는 409) 와, 화면 전체가 잠기는 409 (account_changed·data_restored) 는 아니다.
 */
const NOT_STALE_409 = new Set(['venue_in_use', 'username_taken', 'last_owner', 'account_changed', 'data_restored']);
export function isStaleRefusal(err) {
  if (!err || typeof err !== 'object') return false;
  if (err.status === 404) return true;
  return err.status === 409 && !NOT_STALE_409.has(err.code);
}

/** 거절된 창에 남기는 안내 (적던 글은 지우지 않고, 닫으면 목록을 다시 읽는다). */
export const FROZEN_CHANGED_MESSAGE = '그 사이 바뀌었어요. 적은 내용은 복사해 둘 수 있어요. 닫으면 목록을 다시 읽어요.';
export const FROZEN_GONE_MESSAGE = '그 사이 삭제됐어요. 적은 내용은 복사해 둘 수 있어요. 닫으면 목록을 다시 읽어요.';
export const frozenNotice = (err) => (err?.status === 404 ? FROZEN_GONE_MESSAGE : FROZEN_CHANGED_MESSAGE);

/** 게시판에서 글이 그 사이 삭제돼 (404) 편집창을 잠글 때 남기는 안내. 편집창과 쓰던 내용은 그대로 두고, 새 글로 다시 만들 수 있다. */
export const POST_GONE_MESSAGE = '이 글은 그 사이 삭제됐어요. 적은 내용은 복사해 둘 수 있어요. [새 글]로 다시 만들 수 있어요.';

// ------------------------------------------------------------------ 고침 9차-b

/** 화면 전체가 잠기는 409 인지 (account_changed: 다른 계정으로 로그인됨, data_restored: 그 사이 데이터가 백업으로 되돌려짐). 이때 화면은 읽기 실패 상자·'바뀌었어요' 띠 같은 것을 새로 그리지 않고 그대로 둔다 (잠금 안내 밑의 적던 글을 지키려고). */
export function isAccountChanged(err) {
  return Boolean(err) && typeof err === 'object' && err.status === 409 && (err.code === 'account_changed' || err.code === 'data_restored');
}

/**
 * 미디어 삭제가 409 in_use 로 거절됐을 때 확인창에 보일 제목과 본문. 서버가 준 문장(message)을 그대로 쓰고, 목록(usage)이 비어 있어도 (usageMaybe 만 있어도) 본문이 비지 않는다.
 * 안내(note 또는 usageNote)는 서버 문장에 이미 들어 있으면 다시 붙이지 않는다.
 */
export function usageDialogText(body, lead = '') {
  const b = body && typeof body === 'object' ? body : {};
  const usage = Array.isArray(b.usage) ? b.usage : [];
  const maybe = Array.isArray(b.usageMaybe) ? b.usageMaybe : [];
  const note = b.note || b.usageNote || '';
  const parts = [];
  // lead = 앞에 붙이는 한 줄 (usage_changed 의 '그 사이 바뀌었어요'). 이때 서버의 message 는 바뀌었다는 문장뿐이라 쓰이는 곳은 목록에서 만든다.
  if (lead) parts.push(String(lead));
  if (b.message && !lead) parts.push(String(b.message));
  else {
    if (usage.length) parts.push(`사용 중인 이미지예요: ${usage.join(', ')}`);
    if (maybe.length) parts.push(`사용 중일 수 있어요: ${maybe.join(', ')}`);
  }
  if (note && !parts.join('\n').includes(note)) parts.push(String(note));
  if (!parts.length) parts.push('지금 쓰이는 곳이 있거나, 쓰이는지 확인하지 못했어요.');
  parts.push('지우면 그 자리에 이미지가 보이지 않게 돼요. 그래도 지울까요?');
  return { title: usage.length ? '사용 중인 이미지예요' : '사용 중일 수 있는 이미지예요', message: parts.join('\n\n') };
}

// ------------------------------------------------------------------ 고침 9차-e

/** 서버가 저장하는 대체 텍스트 (앞뒤 빈칸을 뺀 글). 저장에 성공한 뒤 화면의 기준값(saved)은 적은 글이 아니라 이 글이다. 아니면 다음 baseAlt 가 서버의 글과 달라 거짓 409 가 난다. */
export function storedAlt(v) {
  return v === undefined || v === null ? '' : String(v).trim();
}

/**
 * 대체 텍스트를 저장하다 409 media_changed 로 거절된 카드들 (번호 → 내가 적은 글).
 * - sendable(fields): 잠긴 카드를 뺀 저장 목록. [다시 읽기] 가 눌려도 잠긴 카드는 서버 글을 읽기 전까지 보내지 않는다 (칸에 남은 내 글을 보내면 다른 관리자의 글을 덮는다).
 * - release(id, 서버 글): 목록을 다시 읽은 뒤에 그 카드를 푼다. 칸과 기준값은 서버 글이 되고, 내 글이 서버 글과 다르면 mine 으로 돌려줘 읽고 복사할 수 있게 한다. 서버에 그 이미지가 없으면(undefined) { gone: true, mine: 내가 적은 글 }.
 */
export function createAltConflicts() {
  const held = new Map();
  const saving = new Set();
  return {
    mark(id, typed) { held.set(String(id), typed); },
    has(id) { return held.has(String(id)); },
    // 저장 요청이 가 있는 칸 (보낼 목록을 만든 순간부터 응답이 올 때까지) 과 충돌로 잠긴 칸은 모두 잠근다: 그 사이 더 적은 글이 요청 당시의 글로 바뀌어 사라지지 않게.
    startSaving(fields) { for (const f of fields) saving.add(String(f.id)); },
    finishSaving(id) { saving.delete(String(id)); },
    locked(id) { return saving.has(String(id)) || held.has(String(id)); },
    typed(id) { return held.get(String(id)); },
    ids() { return [...held.keys()]; },
    sendable(fields) { return fields.filter((f) => !held.has(String(f.id))); },
    release(id, serverAlt) {
      const key = String(id);
      const typed = held.get(key);
      held.delete(key);
      if (serverAlt === undefined) return { gone: true, mine: typed === undefined ? '' : typed }; // 서버 목록에 그 이미지가 없다: 적은 글을 돌려줘 화면이 '그 사이 삭제됐어요' 카드에 남기게 한다
      return { value: serverAlt, saved: serverAlt, mine: typed !== undefined && typed !== serverAlt ? typed : '' };
    },
  };
}

// ------------------------------------------------------------------ 고침 9차-f

/**
 * 미디어 화면에서 [삭제]·올리기·[다시 읽기] 를 해도 되는지 (run 이 저장 줄을 기다린 뒤에 부른다).
 * 규칙은 '저장 한 번의 결과' 가 아니라 상태다: 충돌(409 media_changed)로 잠긴 카드가 하나라도 있는 동안에는, 이번 저장이 보낼 칸이 없어 ok 였더라도 하려던 일을 하지 않는다 ('held').
 * [다시 읽기](isReread)만은 읽기라서 잠긴 카드가 있어도 (방금 새로 충돌했어도) 간다 ('go').
 * 충돌이 아닌 저장 실패(saveResult.ok === false 이고 conflict 가 아님)는 [다시 읽기] 도 멈춘다 ('failed', 목록을 다시 그리면 그 칸의 글이 사라진다).
 * 404 (이미지가 그 사이 지워짐) 는 saveAlts 가 이미 이어 가는 일로 다뤄 ok 로 돌아온다.
 */
export function altRunVerdict({ saveResult, heldCount, isReread }) {
  const r = saveResult || {};
  if (r.ok === false && !r.conflict) return 'failed';
  if (isReread) return 'go';
  if (r.conflict || heldCount > 0) return 'held';
  return 'go';
}

// ------------------------------------------------------------------ 고침 10차

export const LOGOUT_FAILED_MESSAGE = '로그아웃하지 못했어요. 연결을 확인하고 다시 눌러 주세요.';
export const LOGOUT_REFUSED_MESSAGE = '로그아웃하지 못했어요. 화면을 새로 고친 뒤 다시 눌러 주세요.';

/**
 * 로그아웃 요청의 결과로 화면이 할 일: 'leave' (성공이거나 401 = 이미 로그인이 풀려 있음 → 로그인 화면으로 간다),
 * 'stay' (화면 잠금: 잠금 안내만 남긴다), 'retry' (응답이 없거나 5xx: 연결 문제이거나 서버 오류라 이동하지 않고 알리고 단추를 다시 풀어 준다),
 * 'refresh' (서버가 거절한 그 밖의 4xx, 예: 다른 탭에서 다시 로그인해 보안 토큰이 옛 것인 403 csrf: 몇 번을 눌러도 같으니 이동하지 않고 화면을 새로 고치라고 알린다. 새로 고치면 새 보안 토큰을 읽는다).
 */
export function logoutVerdict(err) {
  if (!err) return 'leave';
  if (err.status === 401) return 'leave';
  if (isAccountChanged(err)) return 'stay';
  if (typeof err.status === 'number' && err.status >= 400 && err.status < 500) return 'refresh';
  return 'retry';
}
