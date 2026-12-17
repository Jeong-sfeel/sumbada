// 공개 홈페이지 — 게시본(또는 관리자 미리보기)을 그리고 인터랙션을 붙입니다.
import { api } from '../common/api.js';
import { $, $$, esc, fmtDate, toast, openDialog, h } from '../common/dom.js';
import { initAll } from '../common/motion.js';
import { applyTheme } from '../common/theme.js';
import { renderSite, tileDetail, anchorId } from './render.js';
import { POST_CATEGORIES } from '../../../shared/labels.js';

const root = document.getElementById('root');
const params = new URLSearchParams(location.search);
let doc = null;

async function load() {
  const preview = params.get('preview');
  let data;
  let previewOk = false;
  if (preview) {
    try {
      data = await api(`/api/site?preview=${encodeURIComponent(preview)}`);
      previewOk = true;
    } catch (err) {
      toast(err.status === 403 ? '미리보기는 관리자 로그인 후 볼 수 있어요. 게시된 화면을 보여 드려요.' : err.message, 'danger', 4500);
    }
  }
  if (!data) data = await api('/api/site');
  doc = data.doc;
  let user = null;
  try { user = (await api('/api/auth/me')).user; } catch { /* 비로그인 */ }
  // 요금 안내: /api/site 가 게시본·미리보기 응답 모두에 싣는 pricing (요금이 꺼져 있으면 null → 그리지 않는다)
  const view = renderSite(doc, { preview: previewOk ? preview : null, user, page: 'home', pricing: data.pricing });
  root.innerHTML = `${view.header}<main id="main">${view.main}</main>${view.footer}${view.float}`;
  document.body.classList.toggle('preview-on', previewOk);
  if (previewOk) applyTheme(doc.settings);
  initAll(root);
  initTracks();
  initFaq();
  initContact();
  loadNotices();
  const target = anchorId(location.hash);
  if (target) document.getElementById(target)?.scrollIntoView();
}

function initTracks() {
  for (const wrap of $$('[data-tracks]', root)) {
    const cards = $$('.track', wrap);
    if (cards.length < 2) continue;
    wrap.classList.add('js-tracks');
    const open = (key) => cards.forEach((c) => c.classList.toggle('is-open', c.dataset.track === key));
    open('a');
    cards.forEach((c) => {
      c.addEventListener('click', (ev) => {
        if (!c.classList.contains('is-open') && !ev.target.closest('.tile')) open(c.dataset.track);
      });
      $('.track-head', c).addEventListener('click', () => open(c.dataset.track));
    });
    wrap.addEventListener('click', (ev) => {
      const tile = ev.target.closest('.tile');
      if (!tile) return;
      const card = tile.closest('.track');
      if (!card.classList.contains('is-open')) { open(card.dataset.track); return; }
      const [key, idx] = tile.dataset.tile.split(':');
      const t = tileDetail(doc, wrap.dataset.tracks, key, Number(idx));
      if (t) showTile(t, tile);
    });
  }
}

function showTile(t, opener) {
  const dlg = h(`<dialog class="modal" aria-labelledby="tile-title"><div class="modal-inner">
    <button class="modal-close" type="button" aria-label="닫기">×</button>
    <p class="tile-modal-meta"><span class="cat-badge${t.dark ? ' cat-badge-dark' : ''}">${esc(t.group)}</span><span class="muted small">${esc(t.no)}</span></p>
    <h2 class="modal-title" id="tile-title">${esc(t.title)}</h2>
    ${t.sub ? `<p class="muted">${esc(t.sub)}</p>` : ''}
    <p class="mt-4 text-ink-2 pre-line">${esc(t.detail || '')}</p>
    <div class="modal-actions"><a class="btn btn-primary btn-sm" href="/signup">바다와 시작하기</a><button class="btn btn-ghost btn-sm" type="button" data-x>닫기</button></div>
  </div></dialog>`);
  dlg.addEventListener('click', (ev) => { if (ev.target.closest('.modal-close,[data-x]')) dlg.close(); });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.appendChild(dlg);
  openDialog(dlg, opener);
}

function initFaq() {
  const input = $('[data-faq-search]', root);
  const list = $('[data-faq]', root);
  if (!input || !list) return;
  const items = $$('details', list).map((d) => ({ d, q: $('summary', d).textContent, a: $('p', d).textContent }));
  const empty = $('[data-faq-empty]', root);
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    let shown = 0;
    for (const it of items) {
      const hit = !q || `${it.q} ${it.a}`.toLowerCase().includes(q);
      it.d.hidden = !hit;
      if (hit) shown++;
      if (q && hit && it.a.toLowerCase().includes(q)) it.d.open = true;
      if (!q) it.d.open = false;
    }
    empty.hidden = shown > 0;
  });
}

function initContact() {
  const form = $('[data-contact-form]', root);
  if (!form) return;
  const result = $('[data-form-result]', form);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(form);
    const body = { name: fd.get('name')?.trim(), contact: fd.get('contact')?.trim(), message: fd.get('message')?.trim(), agree: fd.get('agree') === 'on' };
    let firstBad = null;
    for (const [k, el] of [['name', form.name], ['contact', form.contact], ['message', form.message]]) {
      const bad = !body[k];
      el.setAttribute('aria-invalid', String(bad));
      if (bad && !firstBad) firstBad = el;
    }
    if (firstBad) { firstBad.focus(); result.innerHTML = '<p class="error-text">빈 칸을 채워 주세요.</p>'; return; }
    if (!body.agree) { result.innerHTML = '<p class="error-text">개인정보 수집에 동의해 주세요.</p>'; return; }
    const btn = $('button[type=submit]', form);
    btn.disabled = true;
    try {
      await api('/api/inquiries', { method: 'POST', body });
      form.reset();
      result.innerHTML = '<div class="notice-box notice-box-ok">문의를 잘 받았어요. 운영자가 확인한 뒤 연락드릴게요.</div>';
    } catch (err) {
      result.innerHTML = `<p class="error-text">${esc(err.message)}</p>`; // 실패를 성공처럼 보이게 하지 않습니다.
    } finally {
      btn.disabled = false;
    }
  });
}

async function loadNotices() {
  const box = $('[data-notice-count]', root);
  if (!box) return;
  const count = Number(box.dataset.noticeCount) || 3;
  try {
    const { items } = await api('/api/posts?page=1');
    const list = items.slice(0, count);
    box.innerHTML = list.length
      ? list.map((p) => `<a class="notice-card" href="/board/${p.id}">
          <span class="notice-meta"><span class="badge ${p.category === 'notice' ? 'badge-soft' : 'badge-line'}">${esc(POST_CATEGORIES[p.category])}</span>${p.pinned ? '<span class="badge badge-dark">고정</span>' : ''}<span>${fmtDate(p.publishedAt)}</span></span>
          <h3>${esc(p.title)}</h3><p>${esc(p.excerpt)}</p></a>`).join('')
      : '<div class="empty col-full"><p class="empty-title">아직 등록된 소식이 없어요</p><p class="empty-desc">새 소식이 생기면 여기에서 먼저 알려 드릴게요.</p></div>';
  } catch {
    box.innerHTML = '<div class="empty col-full"><p class="empty-desc">소식을 불러오지 못했어요.</p></div>';
  }
}

load().catch((err) => {
  root.innerHTML = `<div class="container page-state"><div class="empty"><p class="empty-title">화면을 불러오지 못했어요</p><p class="empty-desc">${esc(err.message)}</p><a class="btn btn-ghost btn-sm" href="/">다시 시도</a></div></div>`;
});
