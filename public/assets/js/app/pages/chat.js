// 대화 + 약속 조율 — 3초마다 새 메시지 확인, 바다에게 약속 부탁, 확정·만났어요·피드백, 신고·차단
import { api } from '../../common/api.js';
import { $, $$, esc, toast, h, openDialog, confirmDialog, fmtDate } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { avatarOf, personMeta, badges, slotLabel, APPT_STATUS } from '../ui.js';
import { REPORT_REASONS, FEEDBACK_TAGS } from '../../../../shared/labels.js';

const DAYS = [['mon', '월'], ['tue', '화'], ['wed', '수'], ['thu', '목'], ['fri', '금'], ['sat', '토'], ['sun', '일']];
const SLOTS = [['lunch', '점심'], ['afternoon', '오후'], ['evening', '저녁']];
const REASON_TEXT = { contact: '연락처', link: '링크', profanity: '욕설' };

export async function render(ctx) {
  const { main, me } = ctx;
  const matchId = Number(ctx.params[0]);
  const data = await api(`/api/app/matches/${matchId}`);
  const partner = data.partner;
  let appt = data.appointment;
  let pattern = data.myPattern || {};
  let lastId = 0;
  let feedbackGiven = false;

  main.innerHTML = `<div class="page-head"><div><a class="link-btn" href="/app/matches">← 매칭 목록</a><h1 class="mt-2">${esc(partner.nickname)}님과의 대화</h1></div></div>
    <div class="mobile-switch tabs" role="tablist"><button class="tab" type="button" role="tab" aria-selected="true" data-view="chat">대화</button><button class="tab" type="button" role="tab" aria-selected="false" data-view="plan">약속 조율</button></div>
    <div class="chat-layout" data-layout data-view="chat">
      <section class="chat-col">
        <div class="chat-card">
          <div class="chat-head"><img src="${avatarOf(partner)}" alt=""><div class="min-w-0"><b>${esc(partner.nickname)}</b> ${badges(partner)}<div class="small muted">${personMeta(partner)}</div></div>
            <div class="menu"><button class="btn btn-ghost btn-xs" type="button" data-report title="신고">${ICONS.flag}<span class="sr-only">신고</span></button><button class="btn btn-ghost btn-xs" type="button" data-block title="차단">${ICONS.ban}<span class="sr-only">차단</span></button></div></div>
          <div class="chat-log" data-log aria-live="polite"></div>
          <div class="chat-input"><form data-send><label class="sr-only" for="msg">메시지</label><input id="msg" maxlength="500" placeholder="메시지를 입력하세요 (연락처·링크는 바다가 가려요)" autocomplete="off"><button class="btn btn-primary btn-sm" type="submit" aria-label="보내기">${ICONS.send}</button></form></div>
        </div>
      </section>
      <aside class="plan-col"><div class="card plan" data-plan></div></aside>
    </div>`;
  const log = $('[data-log]', main);
  const layoutEl = $('[data-layout]', main);

  function msgHtml(m) {
    const mine = m.sender_id === me.id;
    return `<div class="msg ${mine ? 'me' : ''}${m.filtered ? ' flagged' : ''}" data-id="${m.id}">${mine ? '' : `<img class="av" src="${avatarOf(partner)}" alt="">`}
      <div class="msg-col"><div class="bubble">${esc(m.body)}</div>${m.filtered ? `<span class="flag-note">⚠ ${m.reasons.map((r) => REASON_TEXT[r] || r).join('·')}이(가) 가려졌어요</span>` : ''}<span class="time">${fmtDate(m.created_at, true).slice(11)}</span></div></div>`;
  }
  function appendMessages(list) {
    if (!list.length) return;
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    log.insertAdjacentHTML('beforeend', list.filter((m) => !log.querySelector(`[data-id="${m.id}"]`)).map(msgHtml).join(''));
    lastId = Math.max(lastId, ...list.map((m) => m.id));
    if (atBottom || list.some((m) => m.sender_id === me.id)) log.scrollTop = log.scrollHeight;
  }

  // ---------------- 약속 패널
  function availGrid() {
    return `<div class="avail" role="group" aria-label="내 주간 가능 시간"><span></span>${SLOTS.map(([, l]) => `<span class="hd">${l}</span>`).join('')}
      ${DAYS.map(([d, dl]) => `<span class="day">${dl}</span>${SLOTS.map(([s, sl]) => `<button type="button" data-slot="${d}|${s}" aria-pressed="${(pattern[d] || []).includes(s)}" aria-label="${dl}요일 ${sl}">${(pattern[d] || []).includes(s) ? '가능' : '—'}</button>`).join('')}`).join('')}</div>`;
  }
  function proposalHtml() {
    if (!appt) return '<div class="notice-box">아직 약속이 없어요. 가능한 시간을 저장하고 바다에게 부탁해 보세요.</div>';
    const v = appt.venue;
    let action = '';
    if (appt.status === 'proposed') {
      action = appt.proposed_by === me.id
        ? '<p class="small muted">상대가 확정하면 약속이 잡혀요.</p>'
        : '<button class="btn btn-primary btn-sm" type="button" data-confirm>이 약속 확정하기</button>';
    } else if (appt.status === 'confirmed') {
      action = `<button class="btn btn-dark btn-sm" type="button" data-met>만났어요</button>${ctx.demoMode ? '<p class="hint">데모 모드에서는 약속 시간 전에도 누를 수 있어요.</p>' : '<p class="hint">약속 시간이 지나면 자동으로 완료돼요.</p>'}`;
    } else if (appt.status === 'done') {
      action = feedbackGiven ? '<div class="notice-box notice-box-ok">피드백 고마워요! 바다가 다음 추천에 반영했어요.</div>' : feedbackForm();
    }
    return `<div class="proposal">
      <div>${APPT_STATUS[appt.status] || ''}</div>
      <p class="when">${ICONS.calendar.replace('<svg', '<svg width="18" height="18" style="display:inline;vertical-align:-3px;margin-right:6px"')}${esc(slotLabel(appt.slot_key))}</p>
      ${v ? `<p class="where">${esc(v.name)} <span class="small muted">· ${esc(v.district)} · ${esc(v.kind)}</span></p><p class="small muted">${esc(v.description || '')}</p>` : ''}
      ${appt.reason ? `<p class="why"><span class="dot-bada mr-2"></span>${esc(appt.reason)}</p>` : ''}
      ${action}</div>`;
  }
  function feedbackForm() {
    return `<form data-feedback class="stack stack-3 mt-2">
      <p class="field-label">만남은 어땠나요?</p>
      <div class="stars" role="radiogroup" aria-label="별점">${[1, 2, 3, 4, 5].map((n) => `<button type="button" role="radio" aria-checked="false" data-star="${n}" aria-label="${n}점">★</button>`).join('')}</div>
      <label class="check"><input type="checkbox" name="again"><span>다시 만나고 싶어요</span></label>
      <div class="chips">${FEEDBACK_TAGS.map((t) => `<button type="button" class="chip" data-tag="${esc(t)}" aria-pressed="false">${esc(t)}</button>`).join('')}</div>
      <input class="input" type="text" name="comment" maxlength="200" placeholder="한 줄 남기기 (선택)">
      <button class="btn btn-primary btn-sm" type="submit">피드백 보내기</button></form>`;
  }
  function drawPlan() {
    $('[data-plan]', main).innerHTML = `<h3>${ICONS.calendar.replace('<svg', '<svg width="20" height="20"')} 약속 조율</h3>
      ${proposalHtml()}
      <div><p class="field-label mb-2">내 주간 가능 시간</p>${availGrid()}
        <div class="row mt-3"><button class="btn btn-ghost btn-xs" type="button" data-save-avail>가능 시간 저장</button>${data.partnerHasPattern ? '' : '<span class="hint">상대가 아직 가능 시간을 정하지 않았어요.</span>'}</div></div>
      ${appt && ['confirmed', 'done'].includes(appt.status) ? '' : `<button class="btn btn-primary" type="button" data-coord><span class="dot-bada"></span> 바다에게 약속 잡아 달라기</button>`}
      <div data-coord-msg></div>`;
  }

  async function checkFeedback() {
    if (appt?.status !== 'done') return;
    const r = await api('/api/app/me');
    feedbackGiven = Boolean(r.appointments.find((a) => a.id === appt.id)?.feedbackGiven);
  }

  // ---------------- 이벤트
  $('[data-send]', main).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const input = $('#msg', main);
    const body = input.value.trim();
    if (!body) return;
    input.value = '';
    try {
      const r = await api(`/api/app/matches/${matchId}/messages`, { method: 'POST', body: { body } });
      appendMessages([r.message]);
      if (r.filtered.flagged) toast('연락처·링크·욕설은 바다가 가려서 보냈어요.', 'info');
    } catch (err) { input.value = body; toast(err.message, 'danger'); }
  });

  main.addEventListener('click', async (ev) => {
    const t = ev.target;
    const view = t.closest('[data-view]');
    if (view && view.matches('.tab')) {
      layoutEl.dataset.view = view.dataset.view;
      $$('.mobile-switch .tab', main).forEach((b) => b.setAttribute('aria-selected', String(b === view)));
    }
    const slot = t.closest('[data-slot]');
    if (slot) {
      const [d, s] = slot.dataset.slot.split('|');
      const list = new Set(pattern[d] || []);
      if (list.has(s)) list.delete(s); else list.add(s);
      pattern = { ...pattern, [d]: [...list] };
      const on = list.has(s);
      slot.setAttribute('aria-pressed', String(on));
      slot.textContent = on ? '가능' : '—';
    }
    if (t.closest('[data-save-avail]')) {
      try { pattern = (await api('/api/app/me/availability', { method: 'PUT', body: { pattern } })).availability; toast('가능 시간을 저장했어요.', 'ok'); } catch (err) { toast(err.message, 'danger'); }
    }
    if (t.closest('[data-coord]')) {
      const btn = t.closest('[data-coord]');
      btn.disabled = true;
      $('[data-coord-msg]', main).innerHTML = '<div class="notice-box"><span class="spinner" style="display:inline-block;width:16px;height:16px;vertical-align:-3px;margin-right:8px"></span>바다가 두 분의 일정과 장소를 살펴보는 중…</div>';
      try {
        await api('/api/app/me/availability', { method: 'PUT', body: { pattern } });
        const r = await api(`/api/app/matches/${matchId}/coordinate`, { method: 'POST' });
        appt = r.appointment;
        drawPlan();
        $('[data-coord-msg]', main).innerHTML = `<div class="notice-box ${r.proposal ? 'notice-box-accent' : 'notice-box-warn'}"><b>바다</b> · ${esc(r.message)}</div>`;
      } catch (err) { toast(err.message, 'danger'); btn.disabled = false; $('[data-coord-msg]', main).innerHTML = ''; }
    }
    if (t.closest('[data-confirm]')) {
      try { appt = (await api(`/api/app/appointments/${appt.id}/confirm`, { method: 'POST' })).appointment; drawPlan(); toast('약속을 확정했어요.', 'ok'); } catch (err) { toast(err.message, 'danger'); }
    }
    if (t.closest('[data-met]')) {
      try { appt = (await api(`/api/app/appointments/${appt.id}/met`, { method: 'POST' })).appointment; drawPlan(); } catch (err) { toast(err.message, 'danger'); }
    }
    const star = t.closest('[data-star]');
    if (star) {
      const n = Number(star.dataset.star);
      $$('[data-star]', main).forEach((b) => { const on = Number(b.dataset.star) <= n; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', String(Number(b.dataset.star) === n)); });
      $('[data-feedback]', main).dataset.rating = String(n);
    }
    const tag = t.closest('[data-tag]');
    if (tag) { const on = tag.getAttribute('aria-pressed') !== 'true'; tag.setAttribute('aria-pressed', String(on)); tag.classList.toggle('is-on', on); }
    if (t.closest('[data-report]')) report();
    if (t.closest('[data-block]')) {
      const ok = await confirmDialog({ title: `${partner.nickname}님을 차단할까요?`, message: '차단하면 대화방이 닫히고 서로 추천에 나타나지 않아요. 마이페이지에서 해제할 수 있어요.', okLabel: '차단하기', danger: true });
      if (ok) {
        try { await api('/api/app/blocks', { method: 'POST', body: { targetId: partner.id } }); toast('차단했어요.', 'ok'); ctx.navigate('/app/matches'); } catch (err) { toast(err.message, 'danger'); }
      }
    }
  });

  main.addEventListener('submit', async (ev) => {
    if (!ev.target.matches('[data-feedback]')) return;
    ev.preventDefault();
    const f = ev.target;
    const rating = Number(f.dataset.rating);
    if (!rating) { toast('별점을 골라 주세요.', 'info'); return; }
    const tags = $$('[data-tag][aria-pressed="true"]', f).map((b) => b.dataset.tag);
    try {
      await api(`/api/app/appointments/${appt.id}/feedback`, { method: 'POST', body: { rating, again: f.again.checked, tags, comment: f.comment.value.trim() } });
      feedbackGiven = true;
      drawPlan();
      toast('바다가 피드백을 배웠어요. 마이페이지에서 변화를 볼 수 있어요.', 'ok');
    } catch (err) { toast(err.message, 'danger'); }
  });

  function report() {
    const dlg = h(`<dialog class="modal"><form class="modal-inner" data-rep>
      <button class="modal-close" type="button" data-x aria-label="닫기">×</button>
      <h2 class="modal-title">${esc(partner.nickname)}님 신고하기</h2><p class="muted">운영자가 확인 후 조치해요. 신고한 사실은 상대에게 알리지 않아요.</p>
      <div class="form-row mt-4"><label class="field-label" for="rep-reason">사유</label><select class="input" id="rep-reason" name="reason">${Object.entries(REPORT_REASONS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></div>
      <div class="form-row"><label class="field-label" for="rep-detail">자세한 내용 (선택)</label><textarea class="input" id="rep-detail" name="detail" maxlength="500" rows="4"></textarea></div>
      <div class="modal-actions"><button class="btn btn-ghost btn-sm" type="button" data-x>취소</button><button class="btn btn-dark btn-sm" type="submit">신고하기</button></div>
    </form></dialog>`);
    dlg.addEventListener('click', (ev) => { if (ev.target.closest('[data-x]')) dlg.close(); });
    dlg.querySelector('[data-rep]').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      try { await api('/api/app/reports', { method: 'POST', body: { targetId: partner.id, matchId, reason: f.reason.value, detail: f.detail.value } }); toast('신고를 접수했어요.', 'ok'); dlg.close(); } catch (err) { toast(err.message, 'danger'); }
    });
    dlg.addEventListener('close', () => dlg.remove());
    document.body.appendChild(dlg);
    openDialog(dlg);
  }

  // ---------------- 시작 + 3초 폴링
  appendMessages(data.messages);
  if (!data.messages.length) log.innerHTML = `<div class="notice-box self-center text-center" data-hello>${esc(partner.nickname)}님과 매칭됐어요! 바다의 추천 이유에 나온 공통 관심사로 인사를 건네 보세요.</div>`;
  await checkFeedback();
  drawPlan();
  log.scrollTop = log.scrollHeight;
  const timer = setInterval(async () => {
    try {
      const r = await api(`/api/app/matches/${matchId}/messages?after=${lastId}`);
      if (r.items.length) { $('[data-hello]', log)?.remove(); appendMessages(r.items); }
      const changed = JSON.stringify(r.appointment) !== JSON.stringify(appt);
      if (changed && !$('[data-feedback]', main)?.contains(document.activeElement)) {
        appt = r.appointment;
        await checkFeedback();
        drawPlan();
      }
    } catch (err) {
      if (err.status === 403 || err.status === 404) { clearInterval(timer); toast(err.message, 'danger'); }
    }
  }, 3000);
  ctx.setCleanup(() => clearInterval(timer));
}
