// 작은 DOM 도우미 — 사용자 값은 항상 esc() 로 감싸서 넣습니다.
export { escapeHtml as esc, inlineMarkup as rich, safeUrl } from '../../../shared/escape.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/** HTML 문자열 → 요소 (첫 번째 요소) */
export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

const wraps = new WeakMap(); // 문서마다 알림 묶음 하나 (.toast-wrap)
const watched = new WeakSet(); // 닫힘을 이미 지켜보는 창
const openedNo = new WeakMap(); // openDialog 로 연 창 → 연 순서 번호 (클수록 나중에 연 창)
let openCount = 0;

/**
 * 아직 열려 있는 창(dialog) 가운데 가장 나중에 연 창 (없으면 null). 알림 묶음과 화면 잠금 띠가 같은 창을 고르도록 이 함수 하나를 쓴다.
 * 브라우저의 맨 위 층은 연 순서로 쌓이므로, 먼저 연 창 안에 둔 것은 나중에 연 창의 흐린 배경 뒤에 깔린다.
 * 규칙: openDialog 가 연 창은 연 순서 번호가 있다. 번호 없는 창(openDialog 를 지나지 않고 열린 창)은 번호 있는 창보다 뒤로 밀리고,
 * 번호 없는 창끼리는 문서 순서로 늦은 것이 앞선다.
 */
export function latestOpenDialog(doc = document) {
  return [...doc.querySelectorAll('dialog[open]')]
    .map((d, i) => ({ d, i, no: openedNo.get(d) ?? 0 })) // 번호 없는 창은 0 (연 순서 번호는 1 부터)
    .sort((x, y) => x.no - y.no || x.i - y.i) // 번호가 작은 것부터, 같으면 문서 순서
    .at(-1)?.d ?? null;
}

/**
 * 알림 묶음을 자리에 둔다: 열린 창(dialog)이 있으면 그 안, 없으면 body.
 * 창이 열려 있는 동안 body 에 붙은 알림은 창의 흐린 배경 뒤에 깔려 읽히지 않는다 (창 밖은 가려지고 눌리지 않는다).
 * 늘 latestOpenDialog() 가 고른 창을 쓴다 (닫히면 그다음으로 나중에 연 창).
 * 묶음이 아직 없으면 아무것도 하지 않는다.
 * 이 앱의 창은 닫히면 스스로 지워진다 → 닫힐 때 다시 자리를 잡아 (남은 창 또는 body) 띄워 둔 알림이 같이 지워지지 않게 한다.
 */
export function placeToasts(doc = document) {
  const wrap = wraps.get(doc);
  if (!wrap) return;
  const host = latestOpenDialog(doc);
  if (!host) {
    if (wrap.parentNode !== doc.body) doc.body.appendChild(wrap);
    return;
  }
  if (wrap.parentNode !== host) host.appendChild(wrap);
  if (!watched.has(host)) {
    watched.add(host);
    host.addEventListener('close', () => { watched.delete(host); placeToasts(doc); }, { once: true });
  }
}

/** 알림 띄우기. kind: 'ok' | 'danger' | 'info' (모르는 값은 info). 창이 열려 있으면 그 창 위에 보인다. */
export function toast(message, kind = 'info', ms = 3200, doc = globalThis.document) {
  let wrap = wraps.get(doc);
  if (!wrap) {
    wrap = doc.createElement('div');
    wrap.className = 'toast-wrap';
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-live', 'polite');
    wraps.set(doc, wrap);
  }
  placeToasts(doc); // 처음에는 여기서 body 나 열린 창에 붙는다. 창이 닫힘 이벤트 없이 사라졌어도 (묶음이 문서 밖에 남았어도) 알림이 보이게 매번 자리를 본다
  const el = doc.createElement('div');
  el.className = `toast toast-${['ok', 'danger', 'info'].includes(kind) ? kind : 'info'}`;
  el.textContent = message;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

const KST = 9 * 3600000;
export function fmtDate(ms, withTime = false) {
  if (!ms) return '-';
  const d = new Date(Number(ms) + KST).toISOString();
  return withTime ? `${d.slice(0, 10).replace(/-/g, '.')} ${d.slice(11, 16)}` : d.slice(0, 10).replace(/-/g, '.');
}

export function relTime(ms) {
  const diff = Date.now() - Number(ms);
  if (diff < 60e3) return '방금';
  if (diff < 3600e3) return `${Math.floor(diff / 60e3)}분 전`;
  if (diff < 86400e3) return `${Math.floor(diff / 3600e3)}시간 전`;
  return fmtDate(ms);
}

export function debounce(fn, ms = 300) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/** 모달(dialog) 열기: 포커스를 안에 가두고, 닫히면 원래 요소로 돌려줍니다. */
export function openDialog(dialog, opener) {
  if (!dialog.open) {
    dialog.showModal();
    openedNo.set(dialog, ++openCount); // 닫혔다 다시 여는 창은 새 번호를 받는다. 이미 열린 창에 다시 불러도 번호는 그대로
  }
  placeToasts(dialog.ownerDocument ?? document); // 떠 있는 알림이 새 창의 배경 뒤에 깔리지 않게 새 창 안으로 (새 창이 가장 나중에 연 창)
  const focusables = () => $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', dialog).filter((x) => !x.disabled && x.offsetParent !== null);
  const onKey = (ev) => {
    if (ev.key !== 'Tab') return;
    const f = focusables();
    if (!f.length) return;
    if (ev.shiftKey && document.activeElement === f[0]) { ev.preventDefault(); f.at(-1).focus(); }
    else if (!ev.shiftKey && document.activeElement === f.at(-1)) { ev.preventDefault(); f[0].focus(); }
  };
  const onClick = (ev) => { if (ev.target === dialog) dialog.close(); };
  dialog.addEventListener('keydown', onKey);
  dialog.addEventListener('click', onClick);
  dialog.addEventListener('close', () => {
    dialog.removeEventListener('keydown', onKey);
    dialog.removeEventListener('click', onClick);
    opener?.focus?.();
  }, { once: true });
  focusables()[0]?.focus();
}

/** 확인 창 (브라우저 기본 confirm 대신) → Promise<boolean> */
export function confirmDialog({ title, message, okLabel = '확인', danger = false, requireText = '' }) {
  return new Promise((resolve) => {
    const dlg = h(`<dialog class="modal"><div class="modal-inner">
      <button class="modal-close" type="button" data-x aria-label="닫기">×</button>
      <h2 class="modal-title"></h2><p class="muted pre-line" data-msg></p>
      ${requireText ? '<div class="form-row mt-4"><label class="field-label" data-req-label></label><input class="input" data-req></div>' : ''}
      <div class="modal-actions"><button class="btn btn-ghost btn-sm" type="button" data-x>취소</button><button class="btn ${danger ? 'btn-dark' : 'btn-primary'} btn-sm" type="button" data-ok></button></div>
    </div></dialog>`);
    dlg.querySelector('.modal-title').textContent = title;
    dlg.querySelector('[data-msg]').textContent = message || '';
    dlg.querySelector('[data-ok]').textContent = okLabel;
    if (requireText) {
      dlg.querySelector('[data-req-label]').textContent = `계속하려면 "${requireText}"를 입력하세요`;
      const ok = dlg.querySelector('[data-ok]');
      ok.disabled = true;
      dlg.querySelector('[data-req]').addEventListener('input', (ev) => { ok.disabled = ev.target.value.trim() !== requireText; });
    }
    let result = false;
    dlg.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-ok]')) { result = true; dlg.close(); }
      else if (ev.target.closest('[data-x]')) dlg.close();
    });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    document.body.appendChild(dlg);
    openDialog(dlg);
  });
}
