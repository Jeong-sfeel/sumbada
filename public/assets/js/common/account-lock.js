// 화면 전체 잠금 — 이 화면을 연 뒤 다른 계정으로 로그인됐을 때 (서버 409 account_changed, 또는 데이터가 백업으로 되돌려진 409 data_restored). 회원 앱·관리자 화면이 함께 쓴다.
// 화면마다 따로 처리하지 않고 api.js 가 이 함수를 한 번 부른다. 적던 글은 지우지 않는다: 글 칸은 읽기 전용으로 두어 선택·복사할 수 있다.
// 단추를 disabled 로만 잠그면 화면 코드의 finally 가 다시 풀 수 있으므로, 안내 밖의 클릭·제출·입력·변경은 캡처 단계에서 막는다.
import { ACCOUNT_CHANGED_MESSAGE } from '../../../shared/member-guard.js';
import { latestOpenDialog } from './dom.js'; // 알림 묶음과 같은 창을 고른다 (dom.js 는 이 파일을 가져오지 않아 돌고 돌지 않는다)

const locked = new WeakSet();
const COPY_NOTE = '적던 글이 있으면 새로 고치기 전에 복사해 두세요.';
// drop·dragover·paste: 파일을 끌어다 놓거나 붙여 넣어 올리는 길 (미디어의 올리기 영역). 안 막으면 잠긴 화면에서도 파일이 올라간다.
const BLOCKED = ['click', 'dblclick', 'submit', 'beforeinput', 'input', 'change', 'drop', 'dragover', 'paste'];
const TEXTLIKE = new Set(['text', 'search', 'tel', 'email', 'url', 'number', 'password', 'date', 'time', 'datetime-local', 'month', 'week', '']);

/**
 * 화면을 잠그고 안내(문장 + [새로 고침])를 띄운다. 이미 잠갔으면 다시 그리지 않고 false.
 * 열린 창(dialog)이 있으면 안내는 그 안에 넣는다 (창이 뜬 동안에는 창 밖이 눌리지 않아, body 에 붙이면 뒤에 깔린다).
 */
export function lockForAccountChange(message, doc = globalThis.document) {
  if (!doc || locked.has(doc)) return false;
  locked.add(doc);
  const banner = doc.createElement('div');
  banner.setAttribute('data-account-lock', '');
  banner.setAttribute('role', 'alert');
  banner.setAttribute('class', 'account-lock'); // 모양은 base.css 의 .account-lock (토큰 색)
  const text = doc.createElement('span');
  text.textContent = `${message || ACCOUNT_CHANGED_MESSAGE} ${COPY_NOTE}`; // 서버 문장 + 적던 글을 지키라는 한 문장 (두 코드 공통)
  const button = doc.createElement('button');
  button.setAttribute('type', 'button');
  button.textContent = '새로 고침';
  button.setAttribute('class', 'btn btn-ghost btn-sm');
  button.addEventListener('click', () => globalThis.location?.reload());
  banner.append(text, button);

  // 글 칸은 읽기 전용 (선택·복사 가능), 나머지는 잠근다.
  for (const el of doc.querySelectorAll('input, textarea, select, button')) {
    const tag = String(el.tagName).toLowerCase();
    if (tag === 'textarea' || (tag === 'input' && TEXTLIKE.has(el.type ?? ''))) el.readOnly = true;
    else el.disabled = true;
  }
  if (doc.documentElement) doc.documentElement.dataset.accountLocked = '1';

  // 이 앱의 창은 닫히면 스스로 지워진다 (Esc 포함). 창 안의 안내가 같이 지워져 안내도 [새로 고침] 도 없는 멈춘 화면이 되지 않게,
  // 닫힐 때 다시 자리를 잡는다: 아직 열린 창이 있으면 (가장 나중에 연 창) 그 안, 없으면 body 맨 위.
  const place = () => {
    const host = latestOpenDialog(doc); // 아직 열려 있는 창 가운데 가장 나중에 연 창 (알림과 같은 규칙)
    if (!host) { doc.body.prepend(banner); return; }
    host.prepend(banner);
    host.addEventListener('close', place, { once: true });
  };
  place();

  const block = (ev) => {
    if (ev.target?.closest?.('[data-account-lock]')) return; // [새로 고침] 은 눌려야 한다
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
  };
  for (const type of BLOCKED) doc.addEventListener(type, block, true);
  // 목록 상자(select)는 마우스를 누르는 순간 열리므로 그 순간에 막는다. 글 선택(mousedown)은 막지 않는다.
  doc.addEventListener('mousedown', (ev) => {
    if (ev.target?.closest?.('[data-account-lock]')) return;
    if (String(ev.target?.tagName).toLowerCase() === 'select') ev.preventDefault();
  }, true);
  return true;
}
