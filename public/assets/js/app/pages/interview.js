// AI 인터뷰 — 바다와 채팅하며 프로필 채우기 → 자기소개·이상형 초안 편집
import { api } from '../../common/api.js';
import { $, $$, esc, toast } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';

const BADA = '/assets/brand/logo-128.png';

function bubble(m) {
  const me = m.role === 'user';
  return `<div class="msg ${me ? 'me' : 'bada'}">${me ? '' : `<img class="av" src="${BADA}" alt="바다">`}<div class="msg-col"><div class="bubble">${esc(m.content)}</div></div></div>`;
}

export async function render(ctx) {
  const { main } = ctx;
  let state = await api('/api/app/interview');
  let picked = new Set();

  main.innerHTML = `<div class="page-head"><div><h1>AI 인터뷰</h1><p>바다가 13가지를 물어보고 자기소개 초안을 만들어 드려요.</p></div>
      <div class="page-actions"><span class="ai-mode"><span class="dot-bada"></span>${state.aiMode === 'claude' ? 'Claude가 초안을 써요' : '기본 모드로 초안을 써요'}</span></div></div>
    <div class="progress mb-4" aria-hidden="true"><span data-progress></span></div>
    <div class="chat-card"><div class="chat-log" data-log aria-live="polite"></div><div class="chat-input" data-input></div></div>
    <div data-draft class="mt-5"></div>`;
  const log = $('[data-log]', main);
  const input = $('[data-input]', main);
  const scroll = () => { log.scrollTop = log.scrollHeight; };
  const setProgress = () => { $('[data-progress]', main).style.width = `${Math.round((state.index / state.total) * 100)}%`; };

  function drawInput() {
    const step = state.step;
    picked = new Set();
    if (!step) {
      input.innerHTML = state.done
        ? '<p class="muted small">인터뷰를 마쳤어요. 자기소개는 마이페이지에서 언제든 고칠 수 있어요.</p>'
        : '<p class="muted small">초안을 확인하고 저장해 주세요.</p>';
      return;
    }
    if (step.kind === 'choice') {
      input.innerHTML = `<div class="chips">${step.options.map((o) => `<button type="button" class="chip chip-accent" data-choice="${esc(o)}">${esc(o)}</button>`).join('')}</div>`;
    } else if (step.kind === 'multi') {
      input.innerHTML = `<div class="chips" data-multi>${step.options.map((o) => `<button type="button" class="chip" aria-pressed="false" data-opt="${esc(o)}">${esc(o)}</button>`).join('')}</div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><span class="hint" data-count>0개 골랐어요</span><button class="btn btn-primary btn-sm" type="button" data-send-multi>보내기 ${ICONS.send}</button></div>`;
    } else {
      input.innerHTML = `<form data-text><label class="sr-only" for="ans">답변</label><input id="ans" maxlength="${step.max || 200}" placeholder="편하게 적어 주세요" autocomplete="off" required><button class="btn btn-primary btn-sm" type="submit" aria-label="보내기">${ICONS.send}</button></form>`;
      $('#ans', input).focus();
    }
  }

  async function answer(value) {
    input.querySelectorAll('button,input').forEach((x) => { x.disabled = true; });
    log.insertAdjacentHTML('beforeend', '<div class="msg bada" data-typing><img class="av" src="/assets/brand/logo-128.png" alt=""><div class="bubble typing"><i></i><i></i><i></i></div></div>');
    scroll();
    try {
      const r = await api('/api/app/interview', { method: 'POST', body: { answer: value } });
      $('[data-typing]', log)?.remove();
      log.insertAdjacentHTML('beforeend', r.messages.map(bubble).join(''));
      state.index += 1;
      state.step = r.step;
      if (r.done) { state.draft = r.draft; drawDraft(); }
      setProgress();
      drawInput();
      scroll();
    } catch (err) {
      $('[data-typing]', log)?.remove();
      toast(err.message, 'danger');
      drawInput();
    }
  }

  function drawDraft() {
    const box = $('[data-draft]', main);
    if (!state.draft || state.done) { box.innerHTML = ''; return; }
    box.innerHTML = `<form class="card" data-draft-form>
      <p class="kicker">DRAFT</p><h2 class="card-title card-title-lg mt-2">바다가 쓴 초안이에요. 내 말투로 고쳐 주세요</h2>
      <div class="draft-grid mt-5">
        <div class="form-row"><label class="field-label" for="intro">자기소개</label><textarea class="input" id="intro" maxlength="500" rows="5">${esc(state.draft.intro)}</textarea><span class="counter" data-c="intro"></span></div>
        <div class="form-row"><label class="field-label" for="ideal">이상형</label><textarea class="input" id="ideal" maxlength="500" rows="3">${esc(state.draft.idealType)}</textarea><span class="counter" data-c="ideal"></span></div>
      </div>
      <button class="btn btn-primary" type="submit">이대로 저장하고 추천 받기</button>
    </form>`;
    const form = $('[data-draft-form]', box);
    const count = () => ['intro', 'ideal'].forEach((id) => { $(`[data-c="${id}"]`, form).textContent = `${[...form[id].value].length} / 500`; });
    form.addEventListener('input', count);
    count();
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await api('/api/app/interview/accept', { method: 'POST', body: { intro: form.intro.value.trim(), idealType: form.ideal.value.trim() } });
        await ctx.refreshMe();
        toast('프로필을 저장했어요. 오늘의 추천을 보러 가요!', 'ok');
        ctx.navigate('/app/today');
      } catch (err) { toast(err.message, 'danger'); }
    });
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  input.addEventListener('click', (ev) => {
    const c = ev.target.closest('[data-choice]');
    if (c) return answer(c.dataset.choice);
    const o = ev.target.closest('[data-opt]');
    if (o) {
      const v = o.dataset.opt;
      const max = state.step.max || 5;
      if (picked.has(v)) picked.delete(v); else if (picked.size < max) picked.add(v); else toast(`최대 ${max}개까지 고를 수 있어요.`, 'info');
      $$('[data-opt]', input).forEach((b) => { const on = picked.has(b.dataset.opt); b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
      $('[data-count]', input).textContent = `${picked.size}개 골랐어요`;
      return undefined;
    }
    if (ev.target.closest('[data-send-multi]')) {
      if (state.step.key === 'keywords' && picked.size === 0) { toast('하나 이상 골라 주세요.', 'info'); return undefined; }
      return answer([...picked]);
    }
    return undefined;
  });
  input.addEventListener('submit', (ev) => {
    if (!ev.target.matches('[data-text]')) return;
    ev.preventDefault();
    const v = $('#ans', input).value.trim();
    if (v) answer(v);
  });

  log.innerHTML = state.messages.map(bubble).join('');
  setProgress();
  drawInput();
  drawDraft();
  scroll();
  if (state.done) {
    log.insertAdjacentHTML('beforeend', `<div class="notice-box notice-box-ok self-center">인터뷰를 마쳤어요. <a href="/app/today">오늘의 추천 보기 →</a></div>`);
  }
}
