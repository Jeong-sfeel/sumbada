// 후보 리스트 — 검색·필터, 관심 표시(하루 한도), 상세 보기
import { api } from '../../common/api.js';
import { $, esc, toast, h, openDialog, debounce } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { avatarOf, personMeta, badges, keywordChips, traitChips } from '../ui.js';
import { DISTRICT_LIST } from '../../auth/districts.js';
import { createLatestRead, isConflictError } from '../../../../shared/edit-guard.js';
import { isAccountChangedError } from '../../../../shared/member-guard.js';

export async function render(ctx) {
  const { main } = ctx;
  const ages = Array.from({ length: 15 }, (_, i) => 19 + i);
  main.innerHTML = `<div class="page-head"><div><h1>후보 리스트</h1><p>바다의 점수 순서예요. 마음에 드는 분에게 관심을 보내 보세요.</p></div>
      <div class="page-actions"><span class="badge badge-soft" data-left></span></div></div>
    <form class="filters" data-filters role="search" onsubmit="return false">
      <label class="sr-only" for="f-q">검색</label><input class="input search" id="f-q" name="q" type="search" placeholder="닉네임·관심사·자기소개 검색 (예: 러닝)" autocomplete="off">
      <label class="sr-only" for="f-d">지역</label><select class="input" id="f-d" name="district"><option value="">모든 지역</option>${DISTRICT_LIST.map((d) => `<option>${d}</option>`).join('')}</select>
      <label class="sr-only" for="f-a1">최소 나이</label><select class="input" id="f-a1" name="ageMin"><option value="">최소 나이</option>${ages.map((a) => `<option value="${a}">${a}세 이상</option>`).join('')}</select>
      <label class="sr-only" for="f-a2">최대 나이</label><select class="input" id="f-a2" name="ageMax"><option value="">최대 나이</option>${ages.map((a) => `<option value="${a}">${a}세 이하</option>`).join('')}</select>
      <label class="check items-center"><input type="checkbox" name="badge" value="1"><span>인증 배지만</span></label>
      <button class="btn btn-ghost btn-xs" type="reset">초기화</button>
    </form>
    <p class="hint mb-3" data-count aria-live="polite"></p>
    <div class="cand-grid" data-grid></div>`;
  const form = $('[data-filters]', main);
  const grid = $('[data-grid]', main);
  let items = [];
  // 읽기는 가장 나중에 보낸 요청의 응답만 그린다 (필터를 빠르게 바꿀 때 옛 조건의 목록이 지금 조건 아래에 그려지지 않게, 늦은 옛 요청의 오류도 알리지 않는다).
  const readLatest = createLatestRead();

  function card(x) {
    const c = x.candidate;
    return `<article class="cand">
      <button class="cand-photo" type="button" data-open="${c.id}" aria-label="${esc(c.nickname)}님 자세히 보기"><img src="${avatarOf(c)}" alt="" loading="lazy"><span class="badges">${badges(c)}</span><span class="cand-score">${Math.round(x.score * 100)}%</span></button>
      <div class="cand-body">
        <h3>${esc(c.nickname)}</h3><p class="meta">${personMeta(c)}</p>
        <p class="why">${esc(x.reasonShort)}</p>
        ${keywordChips(c.keywords, 3)}
        <button class="heart${x.interested ? ' is-on' : ''}" type="button" data-heart="${c.id}" aria-pressed="${x.interested}">${x.interested ? ICONS.heartFill : ICONS.heart}${x.interested ? '관심 보냄' : '관심 보내기'}</button>
      </div></article>`;
  }

  async function load() {
    const fd = new FormData(form);
    const qs = new URLSearchParams();
    for (const [k, v] of fd) if (v) qs.set(k, v);
    grid.innerHTML = '<div class="app-loading col-full"><span class="spinner" aria-label="불러오는 중"></span></div>';
    let got;
    try {
      got = await readLatest(() => api(`/api/app/candidates?${qs}`));
    } catch (err) {
      // 가장 나중 요청이 실패했다: 돌아가는 표시(spinner)를 그대로 두지 않고 이유를 보여 준다. 오류는 부른 쪽이 알린다.
      if (ctx.isActive()) grid.innerHTML = `<div class="empty col-full"><p class="empty-desc">${esc(err.message)}</p></div>`;
      throw err;
    }
    if (got.stale || !ctx.isActive()) return;
    const r = got.value;
    items = r.items;
    $('[data-left]', main).textContent = `오늘 관심 ${r.interestLeft}번 남음`;
    $('[data-count]', main).textContent = `${items.length}명`;
    grid.innerHTML = items.length
      ? items.map(card).join('')
      : '<div class="empty col-full"><p class="empty-title">조건에 맞는 후보가 없어요</p><p class="empty-desc">검색어나 필터를 바꿔 보세요.</p></div>';
  }

  // 서버에 관심이 가 있는 상태로 하트를 그린다 (목록의 값도 맞춘다).
  function markSent(heart) {
    const x = items.find((i) => i.candidate.id === Number(heart.dataset.heart));
    if (x) x.interested = true;
    if (heart.isConnected) heart.outerHTML = `<button class="heart is-on" type="button" aria-pressed="true">${ICONS.heartFill}관심 보냄</button>`;
  }

  function detail(id, opener) {
    const x = items.find((i) => i.candidate.id === id);
    if (!x) return;
    const c = x.candidate;
    const dlg = h(`<dialog class="modal"><div class="modal-inner">
      <button class="modal-close" type="button" data-x aria-label="닫기">×</button>
      <div style="display:flex;gap:16px;align-items:center;margin-top:6px"><img src="${avatarOf(c)}" alt="" style="width:84px;height:84px;border-radius:50%;object-fit:cover"><div><h2 class="modal-title m-0 mb-1">${esc(c.nickname)}</h2><p class="muted">${personMeta(c)}</p><div class="row mt-2">${badges(c)}</div></div></div>
      <div class="reason mt-5"><p class="reason-title"><span class="dot-bada"></span>바다의 한마디 · 일치도 ${Math.round(x.score * 100)}%</p><p>${esc(x.reasonShort)}</p></div>
      <h3 class="mt-5 text-md">자기소개</h3><p class="mt-2 text-ink-2">${esc(c.intro)}</p>
      ${c.idealType ? `<h3 class="mt-4 text-md">이런 분을 만나고 싶어요</h3><p class="mt-2 text-ink-2">${esc(c.idealType)}</p>` : ''}
      <div class="mt-4 stack">${keywordChips(c.keywords, 8)}${traitChips(c)}</div>
      <div class="modal-actions"><button class="btn btn-ghost btn-sm" type="button" data-x>닫기</button></div>
    </div></dialog>`);
    dlg.addEventListener('click', (ev) => { if (ev.target.closest('[data-x]')) dlg.close(); });
    dlg.addEventListener('close', () => dlg.remove());
    document.body.appendChild(dlg);
    openDialog(dlg, opener);
  }

  main.addEventListener('click', async (ev) => {
    const open = ev.target.closest('[data-open]');
    if (open) return detail(Number(open.dataset.open), open);
    const heart = ev.target.closest('[data-heart]');
    if (!heart || heart.classList.contains('is-on') || heart.disabled) return undefined;
    heart.disabled = true;
    try {
      const r = await api(`/api/app/candidates/${heart.dataset.heart}/interest`, { method: 'POST' });
      if (!ctx.isActive()) return undefined;
      markSent(heart);
      $('[data-left]', main).textContent = `오늘 관심 ${r.interestLeft}번 남음`;
      toast(r.matchId ? '서로 관심을 보냈어요! 매칭됐어요 💌' : '관심을 보냈어요. 상대도 관심을 보내거나 수락하면 매칭돼요.', r.matchId ? 'ok' : 'info');
    } catch (err) {
      if (!ctx.isActive()) return undefined;
      if (isAccountChangedError(err)) return undefined; // 화면 전체 잠금 안내만 남긴다
      toast(err.message, 'danger');
      if (err.code === 'already_interested') {
        // 서버에는 이미 관심이 가 있다 (다른 창에서 보냈다) → 하트를 '보냄' 상태로 두고, 남은 횟수는 옛 값일 수 있으니 목록을 서버에서 다시 읽어 맞춘다.
        markSent(heart);
        await load().catch((e) => { if (ctx.isActive() && !isAccountChangedError(e)) toast(e.message, 'danger'); });
      } else if (isConflictError(err)) {
        // 그 밖의 409 (오늘 한도를 다 썼다 …): 화면의 남은 횟수·하트가 옛 값일 수 있으니 서버의 지금 목록을 다시 읽는다.
        await load().catch((e) => { if (ctx.isActive() && !isAccountChangedError(e)) toast(e.message, 'danger'); });
      } else heart.disabled = false;
    }
    return undefined;
  });
  form.addEventListener('input', debounce(() => load().catch((e) => { if (!isAccountChangedError(e)) toast(e.message, 'danger'); }), 300));
  form.addEventListener('reset', () => setTimeout(() => load().catch((e) => { if (!isAccountChangedError(e)) toast(e.message, 'danger'); }), 0));
  await load();
}
