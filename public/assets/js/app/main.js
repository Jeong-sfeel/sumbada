// 회원 앱 — 화면 틀(사이드바·탭바), 주소별 화면 전환, 새 소식 확인(5초마다)
import { api, setActor, failAccountChanged, isAccountLocked } from '../common/api.js';
import { $, $$, esc, toast } from '../common/dom.js';
import { ICONS } from '../common/icons.js';
import { avatarOf } from './ui.js';
import { createViewTracker } from '../../../shared/edit-guard.js';
import { accountLockFor, isAccountChangedError } from '../../../shared/member-guard.js';
import { logout } from './logout.js';

const NAV = [
  { key: 'today', href: '/app/today', label: '오늘의 추천', icon: 'today' },
  { key: 'candidates', href: '/app/candidates', label: '후보 리스트', icon: 'people' },
  { key: 'matches', href: '/app/matches', label: '매칭·대화', icon: 'chat' },
  { key: 'interview', href: '/app/interview', label: 'AI 인터뷰', icon: 'spark' },
  { key: 'me', href: '/app/me', label: '마이페이지', icon: 'user' },
];
const ROUTES = [
  { re: /^\/app\/today\/?$/, page: 'today', nav: 'today' },
  { re: /^\/app\/candidates\/?$/, page: 'candidates', nav: 'candidates' },
  { re: /^\/app\/matches\/?$/, page: 'matches', nav: 'matches' },
  { re: /^\/app\/matches\/(\d+)\/?$/, page: 'chat', nav: 'matches' },
  { re: /^\/app\/interview\/?$/, page: 'interview', nav: 'interview' },
  { re: /^\/app\/me\/?$/, page: 'me', nav: 'me' },
];

const root = document.getElementById('root');
// 화면 번호 (관리자 화면과 같은 방식): 화면을 바꿀 때마다 번호를 올리고, 화면이 받는 navigate·setCleanup·isActive 는 자기 번호에 묶는다.
// 떠난 화면의 늦은 응답이 이동하거나, 늦게 켠 타이머·수신기의 정리 함수를 덮어쓰지 못한다.
const views = createViewTracker();
const app = { me: null, actor: null, aiMode: 'basic', demoMode: true, cleanup: null, knownMatches: null, since: 0 };

function layout() {
  const u = app.me;
  const navLinks = (cls) => NAV.map((n) => `<a class="${cls}" href="${n.href}" data-nav="${n.key}">${ICONS[n.icon]}<span>${n.label}</span>${n.key === 'matches' ? '<span class="count" data-unread hidden></span>' : ''}</a>`).join('');
  root.innerHTML = `<div class="app-shell">
    <aside class="app-side" aria-label="회원 메뉴">
      <a class="brand" href="/"><img src="/assets/brand/logo-128.png" alt="" width="40" height="40"><span class="brand-name">썸바다</span></a>
      ${navLinks('side-link')}
      <div class="side-foot">
        <div class="side-user"><img src="${avatarOf(u)}" alt="" data-me-photo><div><b data-me-name>${esc(u.nickname)}</b><span>${esc(u.district)} · ${u.age}세</span></div></div>
        <span class="ai-mode"><span class="dot-bada"></span>바다: ${app.aiMode === 'claude' ? 'Claude 연결됨' : '기본 모드'}${app.demoMode ? ' · <span class="badge badge-bada" style="height:20px">데모</span>' : ''}</span>
        <button class="btn btn-ghost btn-xs" type="button" data-logout>${ICONS.logout} 로그아웃</button>
      </div>
    </aside>
    <div class="min-w-0">
      <div class="app-top"><a class="brand" href="/"><img src="/assets/brand/logo-128.png" alt=""><span class="brand-name">썸바다</span></a><span class="ai-mode"><span class="dot-bada"></span>${app.aiMode === 'claude' ? 'Claude' : '기본 모드'}</span></div>
      <main class="app-main" id="app-main" tabindex="-1"></main>
    </div>
    <nav class="tabbar" aria-label="회원 메뉴">${navLinks('')}</nav>
  </div>`;
  $('[data-logout]', root).addEventListener('click', () => logout()); // [마이페이지]의 단추와 같은 함수 (app/logout.js)
}

export function navigate(path, { replace = false } = {}) {
  if (replace) history.replaceState({}, '', path); else history.pushState({}, '', path);
  route();
}

export async function refreshMe() {
  const r = await api('/api/auth/me');
  // 이 화면을 연 뒤 다른 계정으로 로그인했거나, 같은 번호인데 데이터가 백업으로 되돌려졌다 (/api/auth/* 는 서버의 계정 확인에서 빠진다):
  // app.me 를 덮지 않고 화면을 잠근다.
  const lock = accountLockFor(app.me, r.user, app.actor, r.actor);
  if (lock) throw failAccountChanged(lock.message, lock.code);
  app.me = r.user;
  const img = $('[data-me-photo]', root);
  if (img) img.src = avatarOf(app.me);
  const nm = $('[data-me-name]', root);
  if (nm) nm.textContent = app.me.nickname;
  return app.me;
}

async function route() {
  if (isAccountLocked()) return; // 잠금 안내가 떠 있다: 화면을 비우거나 다시 그리지 않는다 (뒤로 가기·결정 뒤 이동도 같은 길로 적던 글을 지우지 못한다)
  const viewId = views.enter(); // 화면 모듈을 불러오기 전에 번호를 올린다: 이 순간부터 이전 화면의 navigate·setCleanup 은 무시된다
  if (app.cleanup) { try { app.cleanup(); } catch { /* 무시 */ } app.cleanup = null; }
  let path = location.pathname.replace(/\/+$/, '') || '/app';
  if (path === '/app') {
    path = app.me.interviewDone ? '/app/today' : '/app/interview';
    history.replaceState({}, '', path);
  }
  const r = ROUTES.find((x) => x.re.test(path));
  // 화면마다 새 main 요소로 바꿔서 이전 화면의 이벤트 처리기가 남지 않게 합니다.
  const old = $('#app-main', root);
  const main = old.cloneNode(false);
  old.replaceWith(main);
  $$('[data-nav]', root).forEach((a) => a.classList.toggle('is-on', a.dataset.nav === r?.nav));
  if (!r) {
    main.innerHTML = '<div class="empty"><p class="empty-title">없는 화면이에요</p><a class="btn btn-ghost btn-sm" href="/app/today">오늘의 추천으로</a></div>';
    return;
  }
  main.innerHTML = '<div class="app-loading"><span class="spinner" aria-label="불러오는 중"></span></div>';
  const params = path.match(r.re).slice(1);
  try {
    const mod = await import(`./pages/${r.page}.js`);
    if (!views.isCurrent(viewId)) return; // 불러오는 사이 다른 화면으로 갔다
    const ctx = {
      main, me: app.me, aiMode: app.aiMode, demoMode: app.demoMode, params, refreshMe,
      navigate: views.scoped(viewId, navigate), // 떠난 화면의 늦은 응답이 부른 이동은 무시한다
      setCleanup: views.scopedCleanup(viewId, (fn) => { app.cleanup = fn; }), // 떠난 화면이 늦게 넘긴 정리 함수는 맡지 않고 바로 실행한다
      isActive: () => views.isCurrent(viewId),
    };
    await mod.render(ctx);
    if (!views.isCurrent(viewId)) return;
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  } catch (err) {
    if (!views.isCurrent(viewId)) return; // 떠난 화면의 오류는 새 화면 자리에 그리지 않는다
    if (isAccountChangedError(err)) return; // 화면 전체 잠금 안내(api.js)가 떠 있다: 그 위에 오류 화면을 그리지 않는다 (적던 글을 남겨 둔다)
    if (err.status === 401) { location.href = `/login?next=${encodeURIComponent(location.pathname)}`; return; }
    main.innerHTML = `<div class="empty"><p class="empty-title">화면을 불러오지 못했어요</p><p class="empty-desc">${esc(err.message)}</p><button class="btn btn-ghost btn-sm" type="button" onclick="location.reload()">다시 시도</button></div>`;
  }
}

async function pulse() {
  try {
    const r = await api(`/api/app/pulse?since=${app.since}`);
    const unread = r.matches.reduce((s, m) => s + m.unread, 0);
    $$('[data-unread]', root).forEach((el) => { el.hidden = unread === 0; el.textContent = String(unread); });
    if (app.knownMatches === null) {
      app.knownMatches = new Set(r.matches.map((m) => m.id));
    } else {
      for (const m of r.matches) {
        if (!app.knownMatches.has(m.id)) {
          app.knownMatches.add(m.id);
          toast('새로운 매칭이 생겼어요! [매칭·대화]에서 확인해 보세요 💌', 'ok', 5000); // 연결 요금이 켜져 있으면 연결 전에는 인사할 수 없으므로 '인사' 를 말하지 않는다
          window.dispatchEvent(new CustomEvent('sumbada:match', { detail: { id: m.id } }));
        }
      }
    }
    app.since = r.serverTime;
  } catch (err) {
    if (err.status === 401 || err.status === 403) location.href = '/login';
  }
}

document.addEventListener('click', (ev) => {
  const a = ev.target.closest('a[href^="/app"]');
  if (!a || a.target === '_blank' || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
  ev.preventDefault();
  if (a.getAttribute('href') !== location.pathname) navigate(a.getAttribute('href'));
});
window.addEventListener('popstate', route);
// 폼·창 안에 남긴 안내(data-keep-note)의 [새로 고침]: 사용자가 누를 때만 화면을 새로 읽는다.
document.addEventListener('click', (ev) => { if (ev.target.closest('[data-reload]')) location.reload(); });

(async () => {
  try {
    const r = await api('/api/auth/me');
    if (!r.user) { location.href = `/login?next=${encodeURIComponent(location.pathname)}`; return; }
    app.me = r.user;
    app.actor = r.actor; // 화면을 연 때의 계정 표시: 다시 읽은 /me 의 표시와 견줄 때 쓴다 (common/api.js 의 값과 같은 값)
    setActor(r.actor); // 서버가 준 계정 표시를 그대로 고정한다 (번호만이 아니라 데이터 표시도 들어 있다): 이 뒤의 모든 요청에 머리글이 붙고, 다른 계정으로 로그인됐거나 백업으로 되돌려졌으면 서버가 409 로 거절한다
    app.aiMode = r.aiMode;
    app.demoMode = r.demoMode;
  } catch (err) {
    root.innerHTML = `<div class="empty page-gap"><p class="empty-title">연결할 수 없어요</p><p class="empty-desc">${esc(err.message)}</p></div>`;
    return;
  }
  layout();
  await route();
  pulse();
  setInterval(pulse, 5000);
})();
