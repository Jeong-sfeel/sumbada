// AI 인터뷰 — 바다와 채팅하며 프로필 채우기 → 자기소개·이상형 초안 편집
import { api } from '../../common/api.js';
import { $, $$, esc, toast } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { createInFlight, isConflictError, rereadAfterWrite, SAVED_BUT_STALE_MESSAGE } from '../../../../shared/edit-guard.js';
import { keepsEntry, keepNoteHtml, isAccountChangedError } from '../../../../shared/member-guard.js';

const BADA = '/assets/brand/logo-128.png';

function bubble(m) {
  const me = m.role === 'user';
  return `<div class="msg ${me ? 'me' : 'bada'}">${me ? '' : `<img class="av" src="${BADA}" alt="바다">`}<div class="msg-col"><div class="bubble">${esc(m.content)}</div></div></div>`;
}

export async function render(ctx) {
  const { main } = ctx;
  let state = await api('/api/app/interview');
  if (!ctx.isActive()) return;
  let picked = new Set();
  const acceptGate = createInFlight(); // 초안 저장은 한 번에 하나만 보낸다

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
      if (state.done) input.innerHTML = '<p class="muted small">인터뷰를 마쳤어요. 자기소개는 마이페이지에서 고칠 수 있어요.</p>';
      else if (state.draft) input.innerHTML = '<p class="muted small">초안을 확인하고 저장해 주세요.</p>';
      // 마지막 답은 저장됐는데 초안이 없는 경우 (초안 만들기가 실패했을 때) — 서버가 화면을 여는 김에 다시 만들어 주므로, 다시 불러오는 버튼을 둔다.
      else input.innerHTML = '<p class="muted small">초안을 아직 만들지 못했어요.</p><button class="btn btn-primary btn-sm" type="button" data-retry-draft>초안 다시 만들기</button>';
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

  const drawDoneNotice = () => log.insertAdjacentHTML('beforeend', `<div class="notice-box notice-box-ok self-center">인터뷰를 마쳤어요. <a href="/app/today">오늘의 추천 보기 →</a></div>`);

  // 서버가 답이나 초안 저장을 지금 상태와 맞지 않는다고 거절했다 (409: 이미 끝난 인터뷰, 되돌려진 데이터 …).
  // 화면의 질문·초안은 옛 상태이니 서버의 지금 인터뷰 상태를 다시 읽어 대화·진행·초안·입력칸을 다시 그린다.
  async function resync() {
    const s = await api('/api/app/interview');
    if (!ctx.isActive()) return;
    state = { ...state, ...s };
    log.innerHTML = state.messages.map(bubble).join('');
    setProgress();
    drawDraft();
    drawInput();
    if (state.done) drawDoneNotice();
    scroll();
  }
  // 다시 읽기에 실패하면 화면이 옛 상태이니 입력을 풀지 않고 잠근 채 안내한다.
  const syncOrLock = () => rereadAfterWrite(resync, (msg) => { toast(msg, 'danger', 6000); input.querySelectorAll('button,input').forEach((x) => { x.disabled = true; }); });

  // 거절된 답은 다시 읽은 화면(다른 질문일 수 있다)의 칸에 넣지 않고, 대화 기록 맨 아래에 복사할 수 있는 글로 남긴다 (적은 답을 잃지 않게).
  // extraHtml: 그 아래에 붙일 안내 (예: 서버의 지금 내용을 읽는 단추).
  function unsentNote(value, extraHtml = '') {
    const text = unsentText(value);
    // 빈 답 (선택 없음)이어도 안내와 단추(extraHtml)는 남긴다: 입력이 잠겨 있어 그것이 출구다
    log.insertAdjacentHTML('beforeend', `${text ? `<div class="notice-box notice-box-warn self-center" data-unsent>보내지 못한 답이에요. 복사해 둘 수 있어요: ${esc(text)}</div>` : ''}${extraHtml}`);
    scroll();
  }
  const unsentText = (value) => (Array.isArray(value) ? value.join(', ') : String(value ?? ''));

  async function answer(value) {
    const stepKey = state.step.key; // 지금 화면이 보여 주는 질문의 열쇠: 누른 순간 잡아 늘 함께 보낸다 (다른 창이 먼저 나간 뒤 옛 창의 답이 다른 질문에 들어가지 않게)
    // 요청 중: 단추는 잠그고, 글 칸은 읽기 전용으로 둔다 (disabled 면 적은 글을 선택·복사할 수 없다)
    input.querySelectorAll('button').forEach((x) => { x.disabled = true; });
    input.querySelectorAll('input').forEach((x) => { x.readOnly = true; });
    log.insertAdjacentHTML('beforeend', '<div class="msg bada" data-typing><img class="av" src="/assets/brand/logo-128.png" alt=""><div class="bubble typing"><i></i><i></i><i></i></div></div>');
    scroll();
    try {
      const r = await api('/api/app/interview', { method: 'POST', body: { answer: value, step: stepKey } });
      if (!ctx.isActive()) return;
      $('[data-typing]', log)?.remove();
      log.insertAdjacentHTML('beforeend', r.messages.map(bubble).join(''));
      state.index += 1;
      state.step = r.step;
      if (r.done) { state.draft = r.draft; drawDraft(); }
      setProgress();
      drawInput();
      scroll();
    } catch (err) {
      if (!ctx.isActive()) return;
      $('[data-typing]', log)?.remove();
      if (isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다: 입력을 다시 그리지 않는다 (고른 것·적은 글이 그대로 보인다)
      if (err.code === 'interview_step_changed') {
        // 다른 창에서 이미 답한 질문이다 (409): 이 답은 다른 질문의 답으로 들어가지 않았다. 입력은 잠근 채 두고 (다시 읽으면 질문이 바뀐다)
        // 보내지 못한 답을 복사할 수 있게 남긴다. 서버의 지금 인터뷰는 사용자가 단추를 눌러야 읽는다.
        unsentNote(value, keepNoteHtml(err.message, { attr: 'data-resync', label: '서버의 지금 내용 보기', keep: unsentText(value) !== '' }));
        return;
      }
      toast(err.message, 'danger');
      if (isConflictError(err)) { await syncOrLock(); unsentNote(value); return; }
      drawInput();
      // 글로 답한 것이 실패했으면 다시 그린 칸에 보낸 글을 넣어 둔다 (다시 쓰지 않아도 되게)
      if (typeof value === 'string' && state.step?.kind === 'text') { const a = $('#ans', input); if (a) a.value = value; }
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
    // 요청 중에는 이 폼의 모든 칸(자기소개·이상형·단추)을 잠근다. 글 칸은 읽기 전용이라 선택·복사할 수 있다.
    let draftKept = false; // 거절돼 잠가 둔 폼 (적던 초안을 서버 초안으로 덮어쓰지 않는다)
    const lockDraft = (on) => { form.intro.readOnly = on; form.ideal.readOnly = on; $('button[type=submit]', form).disabled = on; };
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (draftKept || !acceptGate.tryStart()) return;
      lockDraft(true);
      try {
        await api('/api/app/interview/accept', { method: 'POST', body: { intro: form.intro.value.trim(), idealType: form.ideal.value.trim() } });
        if (!ctx.isActive()) return;
        // 저장은 끝났다. 그 뒤 내 정보를 다시 읽지 못해도 실패로 알리지 않는다.
        const fresh = await rereadAfterWrite(() => ctx.refreshMe(), () => toast(SAVED_BUT_STALE_MESSAGE, 'info', 6000));
        if (!ctx.isActive()) return;
        if (fresh) toast('프로필을 저장했어요. 오늘의 추천을 보러 가요!', 'ok');
        ctx.navigate('/app/today');
      } catch (err) {
        if (!ctx.isActive()) return;
        if (isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다 (고치던 초안은 그대로)
        if (err.code === 'interview_already_done') {
          // 다른 창에서 이미 인터뷰를 마쳤다 (409): 고치던 초안은 지우지 않는다. 폼을 잠가 (선택·복사 가능) 서버 문장과 안내를 남기고,
          // 떠나는 것은 사용자가 [오늘의 추천으로 가기] 를 누를 때만이다. 인터뷰는 다시 읽지 않는다.
          draftKept = true;
          form.querySelector('[data-keep-note]')?.remove();
          $('button[type=submit]', form).insertAdjacentHTML('beforebegin', keepNoteHtml(err.message, { attr: 'data-go-today', label: '오늘의 추천으로 가기' }));
          return;
        }
        toast(err.message, 'danger');
        if (keepsEntry(err)) {
          // 그 밖의 409·404 (되돌려진 데이터 …): 고치던 초안을 서버의 초안으로 덮어쓰지 않고 잠근 채 안내를 남긴다. 서버의 지금 내용은 사용자가 단추를 눌러야 읽는다.
          draftKept = true;
          form.querySelector('[data-keep-note]')?.remove();
          $('button[type=submit]', form).insertAdjacentHTML('beforebegin', keepNoteHtml(err.message, { attr: 'data-resync', label: '서버의 지금 내용 보기' }));
        }
      } finally { acceptGate.end(); if (!draftKept && ctx.isActive()) lockDraft(false); }
    });
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function retryDraft(btn) {
    btn.disabled = true;
    try {
      const s = await api('/api/app/interview');
      if (!ctx.isActive()) return;
      state = { ...state, ...s };
      if (state.draft) { log.innerHTML = state.messages.map(bubble).join(''); setProgress(); drawDraft(); drawInput(); scroll(); } else { toast('초안을 아직 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.', 'info'); btn.disabled = false; }
    } catch (err) {
      if (!ctx.isActive()) return;
      if (isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다
      toast(err.message, 'danger');
      btn.disabled = false;
    }
  }

  // 초안 폼의 안내에서 [서버의 지금 내용 보기] 를 눌렀을 때만 인터뷰를 다시 읽는다 (적은 내용을 복사해 둔 뒤).
  main.addEventListener('click', (ev) => { if (ev.target.closest('[data-resync]')) syncOrLock(); });
  // [오늘의 추천으로 가기]: 이미 인터뷰를 마쳤다는 거절 뒤, 사용자가 초안을 복사해 둔 다음 누를 때만 떠난다. 내 정보를 먼저 다시 읽는다 (이 화면의 interviewDone 은 옛 값).
  main.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-go-today]');
    if (!btn) return;
    btn.disabled = true;
    await rereadAfterWrite(() => ctx.refreshMe(), () => {});
    if (ctx.isActive()) ctx.navigate('/app/today');
  });
  input.addEventListener('click', (ev) => {
    const retry = ev.target.closest('[data-retry-draft]');
    if (retry) return retryDraft(retry);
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
  if (state.done) drawDoneNotice();
}
