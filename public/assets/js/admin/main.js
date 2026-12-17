// 관리자 화면 — 로그인 확인, 첫 비밀번호 변경, 권한별 사이드바, 위쪽 초안 상태 막대, 주소별 화면 전환
import { api, setCsrf, setActor, isAccountLocked } from '../common/api.js';
import { $, $$, esc, toast } from '../common/dom.js';
import { ICONS } from '../common/icons.js';
import { canLeave, createViewTracker, createFormLock, isAccountChanged, logoutVerdict, LOGOUT_FAILED_MESSAGE, LOGOUT_REFUSED_MESSAGE } from '../../../shared/edit-guard.js';

const PAGES = [
  { group: '운영' },
  { key: 'dashboard', label: '대시보드', icon: 'dashboard', perm: 'stats.view' },
  { group: '홈페이지' },
  { key: 'content', label: '홈페이지 편집', icon: 'edit', perm: 'content.edit' },
  { key: 'menus', label: '메뉴', icon: 'menu', perm: 'content.edit' },
  { key: 'design', label: '디자인', icon: 'palette', perm: 'content.edit' },
  { key: 'approvals', label: '게시 승인', icon: 'approve', perm: 'content.edit' },
  { key: 'history', label: '변경 이력', icon: 'history', perm: 'content.edit' },
  { group: '게시판·자료' },
  { key: 'posts', label: '게시판', icon: 'board', perm: 'posts.edit' },
  { key: 'media', label: '미디어', icon: 'image', perm: 'media.manage' },
  { key: 'venues', label: '만남 장소', icon: 'pin', perm: 'venues.edit' },
  { group: '회원 관리' },
  { key: 'members', label: '회원', icon: 'members', perm: 'members.view' },
  { key: 'reports', label: '신고', icon: 'flag', perm: 'reports.view' },
  { key: 'inquiries', label: '문의', icon: 'mail', perm: 'inquiries.view' },
  { key: 'codes', label: '인증 코드 조회', icon: 'key', perm: 'codes.view' },
  { group: '시스템' },
  { key: 'backup', label: '백업', icon: 'backup', perm: 'backup.download' },
  { key: 'admins', label: '관리자 계정', icon: 'shield', perm: 'admins.manage' },
  { key: 'settings', label: '설정', icon: 'settings', perm: 'settings.manage' },
];

const root = document.getElementById('root');
const LEAVE_MESSAGE = '저장하지 않은 변경이 있어요. 이동할까요?';
const confirmLeave = () => window.confirm(LEAVE_MESSAGE);
let currentUrl = location.pathname + location.search; // 지금 보고 있는 화면의 주소 (뒤로 가기를 취소하면 여기로 되돌린다)
const views = createViewTracker(); // 화면을 바꿀 때마다 번호를 올린다 (떠난 화면의 늦은 응답이 새 화면을 건드리지 못하게)
// reloadNeeded: 백업을 되돌린 직후처럼 이 화면의 계정 표시가 옛 것이 된 때. 그 뒤 메뉴 이동·뒤로 가기는 요청을 보내지 않고 화면을 새로 읽는다.
export const adm = { admin: null, perms: [], can: (p) => adm.perms.includes(p), cleanup: null, dirty: false, reloadNeeded: false };

const STATUS = { editing: '<span class="badge badge-line">초안 편집 중</span>', pending: '<span class="badge badge-warn">승인 대기</span>', rejected: '<span class="badge badge-soft">반려됨</span>' };

export async function refreshStatus() {
  const box = $('[data-status]', root);
  if (!box || !adm.can('content.edit')) return null;
  try {
    const c = await api('/api/admin/content');
    const changes = c.diff.length;
    box.innerHTML = `${STATUS[c.draft.status]}<span>게시 v${c.published.version}${changes ? ` · 게시본과 다른 곳 ${changes}군데` : ' · 게시본과 같음'}</span>`;
    const act = $('[data-top-action]', root);
    if (c.draft.status === 'pending') {
      act.innerHTML = adm.can('content.publish') ? '<a class="btn btn-primary btn-xs" href="/admin/approvals">승인하러 가기</a>' : '<span class="small muted">승인자 확인을 기다리는 중</span>';
    } else {
      act.innerHTML = changes ? `<a class="btn ${adm.can('content.publish') ? 'btn-primary' : 'btn-dark'} btn-xs" href="/admin/approvals">${adm.can('content.publish') ? '승인·게시' : '승인 요청'}</a>` : '';
    }
    return c;
  } catch { return null; }
}

function layout() {
  const a = adm.admin;
  const links = PAGES.filter((p) => p.group || adm.can(p.perm));
  // 권한 있는 메뉴가 없는 그룹 제목은 숨김
  const visible = links.filter((p, i) => !p.group || (links[i + 1] && !links[i + 1].group));
  root.innerHTML = `<div class="app-shell admin" data-shell>
    <aside class="app-side" aria-label="관리자 메뉴">
      <a class="brand" href="/admin"><img src="/assets/brand/logo-128.png" alt="" width="40" height="40"><span class="brand-name">관리자</span></a>
      ${visible.map((p) => (p.group ? `<p class="side-group">${p.group}</p>` : `<a class="side-link" href="/admin/${p.key}" data-nav="${p.key}">${ICONS[p.icon]}<span>${p.label}</span></a>`)).join('')}
      <div class="side-foot"><a class="btn btn-ghost btn-xs" href="/" target="_blank" rel="noopener">${ICONS.external} 홈페이지 보기</a></div>
    </aside>
    <div class="min-w-0">
      <div class="admin-top">
        <button class="tool-btn admin-menu-btn" type="button" data-menu aria-label="메뉴 열기">${ICONS.menu}</button>
        <div class="status" data-status></div>
        <div data-top-action></div>
        <span class="spacer"></span>
        ${adm.can('content.edit') ? `<a class="btn btn-ghost btn-xs" href="/?preview=draft" target="_blank" rel="noopener">${ICONS.eye} 미리보기</a>` : ''}
        <span class="who">${esc(a.displayName)} · ${esc(a.roleLabel)}</span>
        <button class="btn btn-ghost btn-xs" type="button" data-logout>${ICONS.logout} 로그아웃</button>
      </div>
      <main class="app-main" id="admin-main" tabindex="-1"></main>
    </div>
  </div>`;
  $('[data-logout]', root).addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    let failure = null;
    try { await api('/api/admin/auth/logout', { method: 'POST' }); } catch (err) { failure = err; }
    // 성공이거나 401 (이미 로그인이 풀려 있음) 이면 로그인 화면으로. 화면 잠금(다른 계정·데이터 되돌림)이면 이동하지 않고 잠금 안내만 남긴다 (로그아웃된 것처럼 보이지 않게).
    // 응답이 없거나 5xx 면 (연결 문제이거나 서버 오류) 이동하지 않고 알리고 단추를 다시 풀어 준다.
    const verdict = logoutVerdict(failure);
    if (verdict === 'leave') { location.href = '/admin/login'; return; }
    if (verdict === 'retry') { toast(LOGOUT_FAILED_MESSAGE, 'danger', 6000); btn.disabled = false; }
    // 서버가 거절한 그 밖의 4xx (예: 같은 관리자가 다른 탭에서 다시 로그인해 이 탭의 보안 토큰이 옛 것인 403 csrf): 몇 번을 눌러도 같다. 새로 고치면 새 보안 토큰을 읽는다.
    if (verdict === 'refresh') { toast(LOGOUT_REFUSED_MESSAGE, 'danger', 6000); btn.disabled = false; }
  });
  $('[data-menu]', root).addEventListener('click', () => $('[data-shell]', root).classList.toggle('is-nav-open'));
}

export function navigate(path, { replace = false } = {}) {
  if (adm.reloadNeeded) { location.assign(path); return; } // 옛 계정 표시로는 요청이 거절된다: 화면을 새로 읽는다
  if (!canLeave(adm.dirty, confirmLeave)) return;
  adm.dirty = false;
  if (replace) history.replaceState({}, '', path); else history.pushState({}, '', path);
  route();
}

async function route() {
  if (adm.reloadNeeded) { location.reload(); return; }
  if (isAccountLocked()) return; // 잠금 안내가 떠 있다: 화면을 비우거나 스피너로 바꾸지 않는다 (뒤로 가기가 적던 글을 지우지 못한다)
  const viewId = views.enter(); // 화면 모듈을 불러오기 전에 번호를 올린다: 이 순간부터 이전 화면의 setDirty 는 무시된다
  if (adm.cleanup) { try { adm.cleanup(); } catch { /* 무시 */ } adm.cleanup = null; }
  let key = location.pathname.replace(/^\/admin\/?/, '').split('/')[0];
  const allowed = PAGES.filter((p) => p.key && adm.can(p.perm));
  if (!key || !allowed.some((p) => p.key === key)) {
    key = (allowed.find((p) => p.key === 'dashboard') || allowed[0])?.key;
    if (!key) { $('#admin-main', root).innerHTML = '<div class="empty"><p class="empty-title">볼 수 있는 화면이 없어요</p></div>'; return; }
    history.replaceState({}, '', `/admin/${key}`);
  }
  currentUrl = location.pathname + location.search;
  $('[data-shell]', root)?.classList.remove('is-nav-open');
  $$('[data-nav]', root).forEach((x) => x.classList.toggle('is-on', x.dataset.nav === key));
  const old = $('#admin-main', root);
  const main = old.cloneNode(false);
  old.replaceWith(main);
  main.innerHTML = '<div class="app-loading"><span class="spinner" aria-label="불러오는 중"></span></div>';
  try {
    const mod = await import(`./pages/${key}.js`);
    await mod.render({
      main, adm, refreshStatus,
      navigate: views.scoped(viewId, navigate), // 떠난 화면의 늦은 응답이 부른 이동은 무시한다
      setCleanup: views.scopedCleanup(viewId, (fn) => { adm.cleanup = fn; }), // 떠난 화면이 늦게 넘긴 정리 함수는 맡지 않고 바로 실행한다
      setDirty: views.scoped(viewId, (v) => { adm.dirty = v; }), // 이 화면이 지금 보이는 화면일 때만 '저장 안 한 변경' 표시를 바꾼다
      isActive: () => views.isCurrent(viewId),
      confirmLeave, // 화면 안에서 다른 글로 옮길 때도 화면을 떠날 때와 같은 확인을 묻는다
    });
    window.scrollTo(0, 0);
  } catch (err) {
    if (err.status === 401) { location.href = '/admin/login'; return; }
    if (isAccountChanged(err)) return; // 다른 계정으로 화면이 잠겼다: 잠금 안내 밑의 화면을 오류 상자로 덮지 않는다
    main.innerHTML = `<div class="empty"><p class="empty-title">화면을 불러오지 못했어요</p><p class="empty-desc">${esc(err.message)}</p></div>`;
  }
  refreshStatus();
}

function changePasswordScreen() {
  root.innerHTML = `<div class="admin-login"><div class="auth-card">
    <a class="brand" href="/"><img src="/assets/brand/logo-128.png" alt="" width="40" height="40"><span class="brand-name">썸바다 관리자</span></a>
    <h1>비밀번호를 바꿔 주세요</h1>
    <p class="sub">${esc(adm.admin.displayName)}님, 처음 로그인했어요. 안전을 위해 새 비밀번호(영문·숫자 포함 10자 이상)로 바꿔야 다른 화면을 쓸 수 있어요.</p>
    <form class="form card-bare mt-6" data-form novalidate>
      <div class="form-row"><label for="cur">지금 비밀번호</label><input id="cur" type="password" name="current" autocomplete="current-password" required></div>
      <div class="form-row"><label for="nw">새 비밀번호</label><input id="nw" type="password" name="next" autocomplete="new-password" minlength="10" required></div>
      <div class="form-row"><label for="nw2">새 비밀번호 확인</label><input id="nw2" type="password" name="next2" autocomplete="new-password" required></div>
      <p class="error-text" data-err role="alert"></p>
      <button class="btn btn-dark btn-block mt-3" type="submit">바꾸고 시작하기</button>
    </form></div></div>`;
  const pwForm = $('[data-form]', root);
  const lock = createFormLock(pwForm); // 요청을 보내는 동안 세 입력칸과 단추를 모두 잠근다
  pwForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const err = $('[data-err]', root);
    if (lock.busy) return;
    if (f.next.value !== f.next2.value) { err.textContent = '새 비밀번호가 서로 달라요.'; return; }
    const body = { current: f.current.value, next: f.next.value }; // 잠그기 전에 읽는다
    err.textContent = '';
    lock.setBusy(true);
    try {
      await api('/api/admin/auth/change-password', { method: 'POST', body });
      toast('비밀번호를 바꿨어요.', 'ok');
      start().catch(showOpenError); // 성공하면 화면이 바뀌므로 칸은 풀지 않는다 (두 번째 요청이 나가지 않게)
    } catch (e) { err.textContent = e.message; lock.setBusy(false); }
  });
}

let actorSet = false; // 화면을 연 계정은 처음 한 번만 정한다 (비밀번호를 바꾼 뒤 start() 가 다시 불려도 바꾸지 않는다)
async function start() {
  let me;
  try { me = await api('/api/admin/auth/me'); } catch (err) { if (err.status === 401) { location.href = '/admin/login'; return; } throw err; }
  if (!actorSet) { setActor(me.actor); actorSet = true; } // 이 화면을 연 계정 표시: 다른 탭에서 다른 계정으로 로그인하면 서버가 이 화면의 요청을 거절한다
  adm.admin = me.admin;
  adm.perms = me.perms;
  setCsrf(me.csrf);
  if (me.mustChangePassword) { changePasswordScreen(); return; }
  layout();
  route();
}

document.addEventListener('click', (ev) => {
  const a = ev.target.closest('a[href^="/admin"]');
  if (!a || a.target === '_blank' || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
  ev.preventDefault();
  navigate(a.getAttribute('href'));
});
// 브라우저 뒤로·앞으로 가기도 메뉴 이동과 같은 '저장 안 한 변경' 확인을 거친다.
// 취소하면 주소를 원래대로 되돌리고(pushState 는 popstate 를 다시 일으키지 않는다), 확인하기 전에는 변경 표시를 지우지 않는다.
window.addEventListener('popstate', () => {
  // 잠긴 화면 (다른 계정으로 로그인됨): 확인창을 띄우지 않고 '저장 안 한 변경' 표시도 건드리지 않는다 (지우면 [새로 고침] 의 떠나기 경고가 사라진다). 주소만 화면에 맞게 되돌린다.
  if (isAccountLocked()) { history.pushState({}, '', currentUrl); return; }
  if (!canLeave(adm.dirty, confirmLeave)) { history.pushState({}, '', currentUrl); return; }
  adm.dirty = false;
  route();
});
window.addEventListener('beforeunload', (ev) => { if (adm.dirty) { ev.preventDefault(); ev.returnValue = ''; } });

function showOpenError(err) { if (isAccountChanged(err)) return; root.innerHTML = `<div class="empty page-gap"><p class="empty-title">관리자 화면을 열 수 없어요</p><p class="empty-desc">${esc(err.message)}</p></div>`; }
start().catch(showOpenError);
