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

let wrap;
/** 알림 띄우기. kind: 'ok' | 'danger' | 'info' (모르는 값은 info) */
export function toast(message, kind = 'info', ms = 3200) {
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'toast-wrap';
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-live', 'polite');
    document.body.appendChild(wrap);
  }
  const el = document.createElement('div');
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
  if (!dialog.open) dialog.showModal();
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
