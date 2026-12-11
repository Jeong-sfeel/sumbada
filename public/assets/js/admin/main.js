// 관리자 화면 — 로그인 확인, 첫 비밀번호 변경, 권한별 사이드바, 위쪽 초안 상태 막대, 주소별 화면 전환
import { api, setCsrf } from '../common/api.js';
import { $, $$, esc, toast } from '../common/dom.js';
import { ICONS } from '../common/icons.js';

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
export const adm = { admin: null, perms: [], can: (p) => adm.perms.includes(p), cleanup: null, dirty: false };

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
  $('[data-logout]', root).addEventListener('click', async () => { try { await api('/api/admin/auth/logout', { method: 'POST' }); } finally { location.href = '/admin/login'; } });
  $('[data-menu]', root).addEventListener('click', () => $('[data-shell]', root).classList.toggle('is-nav-open'));
}

export function navigate(path, { replace = false } = {}) {
  if (adm.dirty && !window.confirm('저장하지 않은 변경이 있어요. 이동할까요?')) return;
  adm.dirty = false;
  if (replace) history.replaceState({}, '', path); else history.pushState({}, '', path);
  route();
}

async function route() {
  if (adm.cleanup) { try { adm.cleanup(); } catch { /* 무시 */ } adm.cleanup = null; }
  let key = location.pathname.replace(/^\/admin\/?/, '').split('/')[0];
  const allowed = PAGES.filter((p) => p.key && adm.can(p.perm));
  if (!key || !allowed.some((p) => p.key === key)) {
    key = (allowed.find((p) => p.key === 'dashboard') || allowed[0])?.key;
    if (!key) { $('#admin-main', root).innerHTML = '<div class="empty"><p class="empty-title">볼 수 있는 화면이 없어요</p></div>'; return; }
    history.replaceState({}, '', `/admin/${key}`);
  }
  $('[data-shell]', root)?.classList.remove('is-nav-open');
  $$('[data-nav]', root).forEach((x) => x.classList.toggle('is-on', x.dataset.nav === key));
  const old = $('#admin-main', root);
  const main = old.cloneNode(false);
  old.replaceWith(main);
  main.innerHTML = '<div class="app-loading"><span class="spinner" aria-label="불러오는 중"></span></div>';
  try {
    const mod = await import(`./pages/${key}.js`);
    await mod.render({ main, adm, navigate, refreshStatus, setCleanup: (fn) => { adm.cleanup = fn; }, setDirty: (v) => { adm.dirty = v; } });
    window.scrollTo(0, 0);
  } catch (err) {
    if (err.status === 401) { location.href = '/admin/login'; return; }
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
  $('[data-form]', root).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const err = $('[data-err]', root);
    if (f.next.value !== f.next2.value) { err.textContent = '새 비밀번호가 서로 달라요.'; return; }
    try {
      await api('/api/admin/auth/change-password', { method: 'POST', body: { current: f.current.value, next: f.next.value } });
      toast('비밀번호를 바꿨어요.', 'ok');
      start();
    } catch (e) { err.textContent = e.message; }
  });
}

async function start() {
  let me;
  try { me = await api('/api/admin/auth/me'); } catch (err) { if (err.status === 401) { location.href = '/admin/login'; return; } throw err; }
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
window.addEventListener('popstate', () => { adm.dirty = false; route(); });
window.addEventListener('beforeunload', (ev) => { if (adm.dirty) { ev.preventDefault(); ev.returnValue = ''; } });

start().catch((err) => { root.innerHTML = `<div class="empty page-gap"><p class="empty-title">관리자 화면을 열 수 없어요</p><p class="empty-desc">${esc(err.message)}</p></div>`; });
