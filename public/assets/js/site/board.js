// 게시판 — 목록(분류·검색·페이지)과 상세
import { api } from '../common/api.js';
import { $, $$, esc, fmtDate, debounce } from '../common/dom.js';
import { initMobileNav } from '../common/motion.js';
import { renderHeader, renderFooter } from './render.js';
import { POST_CATEGORIES } from '../../../shared/labels.js';
import { safeUrl } from '../../../shared/escape.js';

const root = document.getElementById('root');
const idMatch = /^\/board\/(\d+)\/?$/.exec(location.pathname);

/** 본문: 이스케이프 → 줄바꿈 → 안전한 링크만 자동 연결 */
function bodyHtml(text) {
  return esc(text)
    .replace(/(https?:\/\/[^\s<]+)/g, (m) => `<a href="${esc(safeUrl(m.replace(/&amp;/g, '&')))}" target="_blank" rel="noopener noreferrer">${m}</a>`)
    .replace(/\r?\n/g, '<br>');
}

async function frame() {
  const { doc } = await api('/api/site');
  let user = null;
  try { user = (await api('/api/auth/me')).user; } catch { /* 비로그인 */ }
  root.innerHTML = `${renderHeader(doc, { user, page: 'board' })}<main id="main"></main>${renderFooter(doc)}`;
  initMobileNav(root);
  return $('#main', root);
}

async function list(main) {
  const state = { category: '', q: '', page: 1 };
  main.innerHTML = `<section class="board-hero"><div class="container"><p class="kicker">NOTICE</p><h1>썸바다 소식</h1><p class="section-desc">공지사항, 이벤트, 연애 팁을 모았어요.</p></div></section>
    <section class="section" style="padding-top:32px"><div class="container">
      <div class="board-tools">
        <div class="tabs" role="tablist" aria-label="분류">
          <button class="tab" role="tab" data-cat="" aria-selected="true">전체</button>
          ${Object.entries(POST_CATEGORIES).map(([k, v]) => `<button class="tab" role="tab" data-cat="${k}" aria-selected="false">${esc(v)}</button>`).join('')}
        </div>
        <label class="sr-only" for="board-q">제목·본문 검색</label>
        <input class="input" id="board-q" type="search" placeholder="제목이나 내용으로 검색" autocomplete="off">
      </div>
      <div class="board-list" data-list aria-live="polite"></div>
      <div class="pager" data-pager></div>
    </div></section>`;
  const listEl = $('[data-list]', main);
  const pager = $('[data-pager]', main);
  async function refresh() {
    listEl.innerHTML = '<div style="padding:32px;display:flex;justify-content:center"><span class="spinner" aria-label="불러오는 중"></span></div>';
    const qs = new URLSearchParams({ page: state.page, ...(state.category ? { category: state.category } : {}), ...(state.q ? { q: state.q } : {}) });
    const data = await api(`/api/posts?${qs}`);
    listEl.innerHTML = data.items.length
      ? data.items.map((p) => `<a class="board-row" href="/board/${p.id}">
          <span><span class="badge ${p.category === 'notice' ? 'badge-soft' : 'badge-line'}">${esc(POST_CATEGORIES[p.category])}</span></span>
          <span class="t">${p.pinned ? '<span class="badge badge-dark mr-2">고정</span>' : ''}${esc(p.title)}<small>${esc(p.excerpt)}</small></span>
          <span class="d">${fmtDate(p.publishedAt)}</span><span class="v">조회 ${p.views}</span></a>`).join('')
      : `<div class="empty mt-5"><p class="empty-title">${state.q ? '검색 결과가 없어요' : '아직 글이 없어요'}</p><p class="empty-desc">${state.q ? '다른 낱말로 찾아보세요.' : '새 소식이 생기면 여기에 올라와요.'}</p></div>`;
    const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
    pager.innerHTML = pages > 1 ? Array.from({ length: pages }, (_, i) => `<button type="button" data-page="${i + 1}"${i + 1 === state.page ? ' aria-current="page"' : ''}>${i + 1}</button>`).join('') : '';
  }
  $$('.tab', main).forEach((t) => t.addEventListener('click', () => {
    $$('.tab', main).forEach((x) => x.setAttribute('aria-selected', String(x === t)));
    state.category = t.dataset.cat;
    state.page = 1;
    refresh();
  }));
  $('#board-q', main).addEventListener('input', debounce((ev) => { state.q = ev.target.value.trim(); state.page = 1; refresh(); }, 300));
  pager.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-page]');
    if (b) { state.page = Number(b.dataset.page); refresh(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  });
  await refresh();
}

async function detail(main, id) {
  try {
    const { post } = await api(`/api/posts/${id}`);
    main.innerHTML = `<article class="post">
      <a class="link-btn" href="/board">← 목록으로</a>
      <p class="mt-6"><span class="badge ${post.category === 'notice' ? 'badge-soft' : 'badge-line'}">${esc(POST_CATEGORIES[post.category])}</span></p>
      <h1>${esc(post.title)}</h1>
      <div class="post-meta"><span>${fmtDate(post.publishedAt)}</span><span>조회 ${post.views}</span></div>
      ${post.coverImage ? `<div class="post-cover"><img src="${esc(safeUrl(post.coverImage))}" alt=""></div>` : ''}
      <div class="post-body">${bodyHtml(post.body)}</div>
    </article>`;
  } catch (err) {
    main.innerHTML = `<div class="container page-state"><div class="empty"><p class="empty-title">글을 찾을 수 없어요</p><p class="empty-desc">${esc(err.message)}</p><a class="btn btn-ghost btn-sm" href="/board">목록으로</a></div></div>`;
  }
}

frame().then((main) => (idMatch ? detail(main, idMatch[1]) : list(main))).catch((err) => {
  root.innerHTML = `<div class="container page-state"><div class="empty"><p class="empty-title">화면을 불러오지 못했어요</p><p class="empty-desc">${esc(err.message)}</p></div></div>`;
});
