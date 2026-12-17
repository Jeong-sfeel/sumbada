// 대화 + 약속 조율 — 3초마다 새 메시지 확인, 바다에게 약속 부탁, 확정·만났어요·피드백, 신고·차단
// 연결 전 (연결 요금): 대화·약속 조율 대신 연결 안내 — [연결하기]·[연결 취소]·[다시 연결하기], 신고·차단
import { api } from '../../common/api.js';
import { $, $$, esc, toast, h, openDialog, confirmDialog, fmtDate } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { avatarOf, personMeta, badges, slotLabel, APPT_STATUS } from '../ui.js';
import { REPORT_REASONS, FEEDBACK_TAGS } from '../../../../shared/labels.js';
import { createInFlight, isConflictError, rereadAfterWrite } from '../../../../shared/edit-guard.js';
import { planAppend, nextLastId, restoreUnsent } from '../../../../shared/chat-merge.js';
import { keepsEntry, keepNoteHtml, patternChanged, confirmDoneMessage, isAccountChangedError } from '../../../../shared/member-guard.js';
import { isLocked, connectBase, cancelBase, quoteText, remainingText, connectedLabel, changeNotice, confirmText, confirmOkLabel, guideNote, guideIntro } from '../../../../shared/connection-view.js';

const GUIDE_REREAD_MS = 15000; // 연결을 신청해 기다리는 동안 이 매칭을 다시 읽는 간격 (짧게 돌리지 않는다)
const DAYS = [['mon', '월'], ['tue', '화'], ['wed', '수'], ['thu', '목'], ['fri', '금'], ['sat', '토'], ['sun', '일']];
const SLOTS = [['lunch', '점심'], ['afternoon', '오후'], ['evening', '저녁']];
const AVAIL_CHANGED_MESSAGE = '그 사이 다른 창에서 가능 시간이 바뀌었어요.';
const REASON_TEXT = { contact: '연락처', link: '링크', profanity: '욕설' };

export async function render(ctx) {
  const { main, me } = ctx;
  const matchId = Number(ctx.params[0]);
  const data = await api(`/api/app/matches/${matchId}`);
  if (!ctx.isActive()) return;
  const partner = data.partner;
  // conn: 서버가 준 '나에게 보이는 연결 상태' (null = 연결 줄이 없는 열린 대화방). 연결 전이면 대화·약속 조율 대신 연결 안내만 그리고,
  // 메시지 읽기(3초)·보내기·약속 조율을 시작하지 않는다. 연결되면 이 화면을 다시 불러 대화방을 그린다.
  let conn = data.connection;
  const locked = isLocked(conn);
  let appt = data.appointment;
  // savedPattern: 서버에서 읽어 온 내 가능 시간 (저장할 때 base 로 그대로 보낸다). pattern: 격자에서 고치는 중인 시간표.
  let savedPattern = data.myPattern || {};
  let pattern = { ...savedPattern };
  let lastId = 0;
  let feedbackGiven = false;
  const sendGate = createInFlight(); // 메시지 보내기는 한 번에 하나
  const planGate = createInFlight(); // 약속 패널의 요청(가능 시간 저장·약속 부탁·확정·만났어요·피드백)은 한 번에 하나
  const pollGate = createInFlight(); // 3초 읽기가 겹치지 않게
  const reportGate = createInFlight();
  const blockGate = createInFlight();
  let planStale = false; // 약속을 다시 읽지 못해 패널이 옛 상태일 수 있다 → 잠근다
  let availNoteMsg = null; // 가능 시간 저장이 409 availability_changed 로 거절됐다: 고르던 격자를 서버 값으로 덮지 않고 잠가 둔 채 안내한다 (null 이면 없음)
  let feedbackKept = false; // 피드백이 409·404 로 거절됐다: 적던 한 줄을 지우지 않으려고 그 폼을 잠가 두고 다시 그리지 않는다
  const connectGate = createInFlight(); // [연결하기]·[연결 취소]는 한 번에 하나 (확인창이 떠 있는 동안도)
  const guideGate = createInFlight(); // 기다리는 동안의 다시 읽기가 겹치지 않게
  let connectSeq = 0; // 연결하기·취소를 시작하거나 안내를 새 상태로 그릴 때마다 올린다: 그 사이에 보낸 다시 읽기의 늦은 응답으로 다시 그리지 않게
  let connectNote = null; // 연결하기·취소가 409 로 거절된 뒤 무엇이 바뀌었는지 (연결 안내 안에 남긴다. null 이면 없음)

  // 머리 (상대 프로필, 신고·차단): 대화방과 연결 안내가 같이 쓴다. 연결된 대화방이면 연결 표시를 붙인다 (연결 줄이 없는 열린 대화방은 표시 없음).
  const connected = connectedLabel(conn);
  const headHtml = `<div class="chat-head"><img src="${avatarOf(partner)}" alt=""><div class="min-w-0"><b>${esc(partner.nickname)}</b> ${badges(partner)}<div class="small muted">${personMeta(partner)}</div>${connected ? `<div class="conn-state mt-1"><span class="badge badge-line">${esc(connected)}</span></div>` : ''}</div>
            <div class="menu"><button class="btn btn-ghost btn-xs" type="button" data-report title="신고">${ICONS.flag}<span class="sr-only">신고</span></button><button class="btn btn-ghost btn-xs" type="button" data-block title="차단">${ICONS.ban}<span class="sr-only">차단</span></button></div></div>`;
  const pageHead = `<div class="page-head"><div><a class="link-btn" href="/app/matches">← 매칭 목록</a><h1 class="mt-2">${esc(partner.nickname)}님과의 대화</h1></div></div>`;
  main.innerHTML = locked
    ? `${pageHead}
    <section class="connect-card">${headHtml}<div class="connect-body" data-guide></div></section>`
    : `${pageHead}
    <div class="mobile-switch tabs" role="tablist"><button class="tab" type="button" role="tab" aria-selected="true" data-view="chat">대화</button><button class="tab" type="button" role="tab" aria-selected="false" data-view="plan">약속 조율</button></div>
    <div class="chat-layout" data-layout data-view="chat">
      <section class="chat-col">
        <div class="chat-card">
          ${headHtml}
          <div class="chat-log" data-log aria-live="polite"></div>
          <div class="chat-input"><form data-send><label class="sr-only" for="msg">메시지</label><input id="msg" maxlength="500" placeholder="메시지를 입력하세요" title="전화번호·링크 형식은 바다가 가려요" autocomplete="off"><button class="btn btn-primary btn-sm" type="submit" aria-label="보내기">${ICONS.send}</button></form></div>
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
  // 화면에 붙인다: 이미 있는 번호는 건너뛰고, 번호 순서대로 자리를 잡는다 (번호가 더 작은 것이 뒤에 오지 않게). lastId 는 여기서 올리지 않는다 (읽기 응답으로만 올린다: applyRead).
  function appendMessages(list) {
    if (!list.length) return;
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    $('[data-hello]', log)?.remove();
    const shown = [...log.querySelectorAll('[data-id]')].map((e) => Number(e.dataset.id));
    for (const { message, beforeId } of planAppend(shown, list)) {
      const ref = beforeId === null ? null : log.querySelector(`[data-id="${beforeId}"]`);
      if (ref) ref.insertAdjacentHTML('beforebegin', msgHtml(message)); else log.insertAdjacentHTML('beforeend', msgHtml(message));
    }
    if (atBottom || list.some((m) => m.sender_id === me.id)) log.scrollTop = log.scrollHeight;
  }
  // 읽기 응답(after=lastId)으로 받은 메시지를 붙이고 다음 읽기의 기준을 올린다.
  function applyRead(items) {
    appendMessages(items);
    lastId = nextLastId(lastId, items);
  }

  // ---------------- 연결 안내 (연결 전)
  // 요금·남은 시간은 응답의 값을 그린다. 화면은 상대가 눌렀는지 모른다 (상대의 누름은 응답에 없다).
  function guideHtml() {
    const c = conn;
    const lead = c.status === 'expired'
      ? '<div class="notice-box notice-box-warn">닫힌 매칭이에요. 요금은 나가지 않았어요.</div>'
      : c.pressed ? '<div class="notice-box notice-box-accent">연결을 신청했어요.</div>' : '';
    const action = c.status === 'expired'
      ? '<button class="btn btn-primary" type="button" data-connect>다시 연결하기</button>'
      : c.pressed ? '<button class="btn btn-ghost" type="button" data-cancel-connect>연결 취소</button>' : '<button class="btn btn-primary" type="button" data-connect>연결하기</button>';
    return `${connectNote ? `<div class="notice-box notice-box-warn" role="alert">${esc(connectNote)}</div>` : ''}
      <h2 class="card-title">${esc(partner.nickname)}님과 매칭됐어요</h2>
      <p>${esc(guideIntro(c))} 대화, 바다의 약속 조율, 만남 뒤 피드백이 모두 포함돼요.</p>
      ${lead}
      <dl class="info-list m-0"><dt class="muted">연결 요금</dt><dd class="m-0">${esc(quoteText(c.quote))}</dd>${c.status === 'waiting' ? `<dt class="muted">연결 기간</dt><dd class="m-0" data-remaining>${esc(remainingText(c.deadlineAt, Date.now()))}</dd>` : ''}</dl>
      <p class="small muted">${esc(guideNote(c))}<br>모의 결제 — 실제 돈은 나가지 않아요.</p>
      ${action}`;
  }
  function drawGuide() {
    $('[data-guide]', main).innerHTML = guideHtml();
    lockGuide();
  }
  // 요청 중에는 (확인창이 떠 있는 동안도) 연결 단추를 잠근다. 신고·차단 단추는 따로 잠근다.
  function lockGuide() {
    $$('[data-connect], [data-cancel-connect]', main).forEach((b) => { b.disabled = connectGate.busy; });
  }
  // 이 화면을 서버에서 다시 불러 그린다 (연결됐거나, 연결 줄이 없거나, 서버가 정지·차단으로 거절했을 때).
  const reloadRoom = () => ctx.navigate(`/app/matches/${matchId}`, { replace: true });
  // 서버가 준 지금 상태로 그린다: 대화방을 열 수 있으면 화면을 다시 불러오고, 아직 잠겨 있으면 연결 안내를 다시 그린다 (note = 안내 안에 남길 문장).
  function showConnection(next, note = null) {
    connectSeq += 1;
    if (!isLocked(next)) { reloadRoom(); return; }
    conn = next;
    connectNote = note;
    drawGuide();
  }
  // [연결하기]·[연결 취소]가 거절됐을 때 (계정 잠금은 부른 쪽에서 먼저 걸렀다).
  // 409 connection_changed: 본문의 지금 상태로 다시 그리고 무엇이 바뀌었는지 알린다 (바뀐 금액으로 다시 누르지 않는다). 본문의 connection 이 null 이거나 연결됐으면 알리고 화면을 다시 불러온다.
  // 403 (정지·차단)·404: 서버 문장을 알리고 화면을 서버의 지금 상태로 다시 불러온다. 그 밖 (연결 문제 등): 알리기만 하고 안내는 그대로 둔다.
  function connectRefused(err, base) {
    if (err.code === 'connection_changed') {
      const after = err.body?.connection ?? null;
      const note = changeNotice(base, after);
      if (isLocked(after)) { showConnection(after, note); return; }
      toast(note, 'info', 6000);
      reloadRoom();
      return;
    }
    toast(err.message, 'danger');
    if (err.status === 403 || err.status === 404) reloadRoom();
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
    // data-appt: 이 폼을 그릴 때의 약속 번호. 보낼 때 이 번호를 쓴다 (그 사이 다른 약속으로 바뀌어도 사용자가 본 약속에 대한 피드백만 보낸다).
    return `<form data-feedback data-appt="${appt.id}" class="stack stack-3 mt-2">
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
      <div><p class="field-label mb-2">내 주간 가능 시간</p><div data-avail>${availGrid()}</div>
        <div data-avail-note>${availNoteHtml()}</div>
        <div class="row mt-3"><button class="btn btn-ghost btn-xs" type="button" data-save-avail>가능 시간 저장</button>${data.partnerHasPattern ? '' : '<span class="hint">상대가 아직 가능 시간을 정하지 않았어요.</span>'}</div></div>
      ${appt && ['confirmed', 'done'].includes(appt.status) ? '' : `<button class="btn btn-primary" type="button" data-coord><span class="dot-bada"></span> 바다에게 약속 잡아 달라기</button>`}
      <div data-coord-msg></div>`;
    lockPlan();
  }
  // 가능 시간이 그 사이 바뀌었다는 안내 (고르던 격자는 그대로, 서버 값은 사용자가 단추를 눌러야 읽는다)
  const availNoteHtml = () => (availNoteMsg ? keepNoteHtml(availNoteMsg, { attr: 'data-avail-reload', label: '서버의 지금 시간표 보기' }) : '');
  function showAvailNote(msg) {
    availNoteMsg = msg;
    const box = $('[data-avail-note]', main);
    if (box) box.innerHTML = availNoteHtml();
    lockPlan();
  }
  // 저장한 가능 시간으로 격자만 다시 그린다 (피드백 칸 같은 다른 입력은 건드리지 않는다).
  function drawAvail() {
    $('[data-avail]', main).innerHTML = availGrid();
    lockPlan();
  }
  // 요청 중이거나 패널이 옛 상태일 수 있을 때 패널의 단추·입력칸을 잠근다. 거절돼 남겨 둔 피드백 폼(feedbackKept)은 계속 잠근다.
  // 적은 한 줄(comment)은 disabled 가 아니라 읽기 전용이라 선택·복사할 수 있고, 안내의 [새로 고침] 은 늘 눌린다.
  function lockPlan() {
    $$('[data-plan] button, [data-plan] input', main).forEach((el) => {
      if (el.matches('[data-reload]')) return;
      if (el.matches('[data-avail-reload]')) { el.disabled = planGate.busy; return; } // 서버의 지금 시간표를 읽는 단추: 읽는 중에만 잠근다
      const off = planGate.busy || planStale;
      if (el.name === 'comment') { el.readOnly = off || feedbackKept; return; }
      // 가능 시간 거절 안내가 떠 있는 동안은 고르던 격자·저장·조율 단추를 잠가 둔다 (서버의 지금 시간표를 읽어야 푼다)
      const availOff = availNoteMsg !== null && el.matches('[data-slot], [data-save-avail], [data-coord]');
      el.disabled = off || availOff || (feedbackKept && Boolean(el.closest('[data-feedback]')));
    });
  }

  async function checkFeedback() {
    if (appt?.status !== 'done') return;
    const r = await api('/api/app/me');
    feedbackGiven = Boolean(r.appointments.find((a) => a.id === appt.id)?.feedbackGiven);
  }

  // 보낸 메시지의 번호로 lastId 를 올리면 내 마지막 읽기와 보내기 사이에 들어온 상대 메시지(번호가 더 작다)를 다시 읽지 못한다. 그래서 새 메시지는 늘 지금의 lastId 로 읽어서 받는다.
  async function pullNew() {
    const r = await api(`/api/app/matches/${matchId}/messages?after=${lastId}`);
    if (!ctx.isActive()) return null;
    if (r.items.length) applyRead(r.items);
    return r;
  }
  // 약속이 서버와 다를 수 있을 때 (409 로 거절된 뒤) 3초 읽기를 기다리지 않고 바로 다시 읽어 패널을 서버의 약속으로 그린다.
  async function refreshAppointment() {
    const r = await pullNew();
    if (!r || !ctx.isActive()) return;
    appt = r.appointment;
    await checkFeedback();
    if (!ctx.isActive()) return;
    planStale = false;
    drawPlan();
  }
  // 다시 읽기에 실패하면 패널이 옛 상태이니 잠그고 알린다.
  const lockAsStale = (msg) => {
    if (!ctx.isActive()) return;
    planStale = true;
    lockPlan();
    toast(msg, 'danger', 6000);
    const note = $('[data-coord-msg]', main);
    if (note) note.innerHTML = `<div class="notice-box notice-box-warn">${esc(msg)}</div>`;
  };
  const refreshOrLock = () => rereadAfterWrite(() => refreshAppointment(), lockAsStale);
  // [서버의 지금 시간표 보기]: 서버의 지금 시간표를 읽어 격자와 기준값을 맞춘다. 조율은 하지 않는다.
  async function reloadAvailability() {
    const r = await api('/api/app/me');
    if (!ctx.isActive()) return;
    savedPattern = r.user.availability || {};
    pattern = { ...savedPattern };
    drawAvail();
  }

  // ---------------- 이벤트
  if (!locked) $('[data-send]', main).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const input = $('#msg', main);
    const body = input.value.trim();
    if (!body || !sendGate.tryStart()) return;
    input.value = '';
    input.readOnly = true; // 보내는 동안 이 폼의 입력칸과 단추를 잠근다
    const sendBtn = $('[data-send] button', main);
    sendBtn.disabled = true;
    try {
      const r = await api(`/api/app/matches/${matchId}/messages`, { method: 'POST', body: { body } });
      if (!ctx.isActive()) return;
      // 보낸 뒤에는 보내기 전의 lastId 로 바로 한 번 읽어 그 사이 들어온 상대 메시지도 받는다.
      try { await pullNew(); } catch { /* 읽기에 실패해도 내 메시지는 아래에서 붙인다. lastId 는 그대로 둔다 (다음 3초 읽기가 메운다) */ }
      if (!ctx.isActive()) return;
      appendMessages([r.message]); // 읽기가 가져왔으면 이미 있다 (번호로 거른다)
      if (r.filtered.flagged) toast('연락처·링크·욕설은 바다가 가려서 보냈어요.', 'info');
    } catch (err) {
      if (!ctx.isActive()) return;
      // 보내지 못한 글은 칸이 비어 있을 때만 그대로 돌려놓는다. 그 사이 새로 쓴 글이 있으면 그 앞에 붙인다 (어느 쪽도 잃지 않는다).
      const back = restoreUnsent(body, input.value);
      input.value = back.value;
      if (isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다 (못 보낸 글은 위에서 칸에 돌려놨다)
      toast(back.merged ? `메시지를 보내지 못했어요. 새로 쓰던 글 앞에 붙여 뒀어요. (${err.message})` : `메시지를 보내지 못했어요. (${err.message})`, 'danger');
    } finally { sendGate.end(); input.readOnly = false; sendBtn.disabled = false; }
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
      if (planGate.busy || planStale || availNoteMsg !== null) return;
      const [d, s] = slot.dataset.slot.split('|');
      const list = new Set(pattern[d] || []);
      if (list.has(s)) list.delete(s); else list.add(s);
      pattern = { ...pattern, [d]: [...list] };
      const on = list.has(s);
      slot.setAttribute('aria-pressed', String(on));
      slot.textContent = on ? '가능' : '—';
    }
    if (t.closest('[data-save-avail]')) {
      if (!patternChanged(pattern, savedPattern)) { toast('바뀐 것이 없어요.', 'info'); return; } // 고치지 않았으면 보내지 않는다
      if (!planGate.tryStart()) return;
      lockPlan(); // 저장 중에는 격자와 단추를 잠근다
      try {
        // 읽어 온 시간표(savedPattern)를 base 로 함께 보낸다: 그 사이 다른 창에서 바뀌었으면 서버가 409 availability_changed 로 거절한다.
        const r = await api('/api/app/me/availability', { method: 'PUT', body: { pattern, base: savedPattern } });
        if (!ctx.isActive()) return;
        savedPattern = r.availability; // 서버가 저장한 값이 새 기준
        pattern = r.availability; // 서버가 저장한 값으로 화면의 값과 격자를 맞춘다
        drawAvail();
        toast('가능 시간을 저장했어요.', 'ok');
      } catch (err) {
        if (!ctx.isActive()) return;
        if (isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다 (고르던 격자는 그대로)
        // 그 사이 다른 창에서 가능 시간이 바뀌었다: 고르던 격자를 서버 값으로 덮지 않는다. 잠근 채 안내하고, 서버 값은 사용자가 단추를 눌러야 읽는다.
        if (err.code === 'availability_changed') { showAvailNote(AVAIL_CHANGED_MESSAGE); return; }
        toast(err.message, 'danger');
      } finally { planGate.end(); if (ctx.isActive()) lockPlan(); }
    }
    if (t.closest('[data-avail-reload]')) {
      if (!planGate.tryStart()) return;
      lockPlan();
      try {
        await reloadAvailability(); // 읽는 데 성공해야 격자를 서버 값으로 바꾼다
        if (!ctx.isActive()) return;
        availNoteMsg = null;
        const box = $('[data-avail-note]', main);
        if (box) box.innerHTML = '';
      } catch (err) {
        if (!ctx.isActive()) return;
        if (isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다
        toast(err.message, 'danger'); // 못 읽었으면 안내와 잠금을 그대로 둔다 (다시 누를 수 있다)
      } finally { planGate.end(); if (ctx.isActive()) lockPlan(); }
    }
    if (t.closest('[data-coord]')) {
      if (!planGate.tryStart()) return;
      $('[data-coord-msg]', main).innerHTML = '<div class="notice-box"><span class="spinner" style="display:inline-block;width:16px;height:16px;vertical-align:-3px;margin-right:8px"></span>바다가 두 분의 일정과 장소를 살펴보는 중…</div>';
      lockPlan();
      try {
        // 시간표를 고쳤을 때만 저장한다 (고치지 않았으면 저장하지 않고 조율만 부른다). 저장은 읽어 온 시간표를 base 로 함께 보낸다.
        if (patternChanged(pattern, savedPattern)) {
          const put = await api('/api/app/me/availability', { method: 'PUT', body: { pattern, base: savedPattern } });
          if (!ctx.isActive()) return;
          savedPattern = put.availability;
          pattern = put.availability;
        }
        const r = await api(`/api/app/matches/${matchId}/coordinate`, { method: 'POST' });
        if (!ctx.isActive()) return;
        appt = r.appointment;
        drawPlan();
        $('[data-coord-msg]', main).innerHTML = `<div class="notice-box ${r.proposal ? 'notice-box-accent' : 'notice-box-warn'}"><b>바다</b> · ${esc(r.message)}</div>`;
      } catch (err) {
        if (!ctx.isActive()) return;
        if (isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다 (조율 안내 칸도 그대로 둔다)
        $('[data-coord-msg]', main).innerHTML = '';
        if (err.code === 'availability_changed') {
          // 시간표가 그 사이 바뀌었다: 조율은 하지 않았다. 고르던 격자는 잠근 채 두고 안내한다 (서버 값은 사용자가 단추를 눌러야 읽는다).
          showAvailNote(`${AVAIL_CHANGED_MESSAGE} 조율은 하지 않았어요.`);
          return;
        }
        toast(err.message, 'danger');
        if (isConflictError(err)) await refreshOrLock(); // 약속이 그 사이 바뀌었다 (이미 확정·끝난 조율 …) → 서버의 약속으로 다시 그린다
      } finally { planGate.end(); if (ctx.isActive()) lockPlan(); }
    }
    if (t.closest('[data-confirm]')) {
      if (!planGate.tryStart()) return;
      lockPlan();
      try {
        const r = await api(`/api/app/appointments/${appt.id}/confirm`, { method: 'POST' });
        if (!ctx.isActive()) return;
        appt = r.appointment;
        drawPlan();
        toast(confirmDoneMessage(appt), 'ok'); // 응답이 알려 준 결과대로 말한다 (한쪽만 확정했으면 약속이 잡혔다고 하지 않는다)
      } catch (err) {
        if (!ctx.isActive()) return;
        if (isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다
        toast(err.message, 'danger');
        if (isConflictError(err)) await refreshOrLock(); // 이미 확정됐거나 확정할 수 없는 약속이다 → 서버의 약속으로 다시 그린다
      } finally { planGate.end(); if (ctx.isActive()) lockPlan(); }
    }
    if (t.closest('[data-met]')) {
      if (!planGate.tryStart()) return;
      lockPlan();
      try {
        const r = await api(`/api/app/appointments/${appt.id}/met`, { method: 'POST' });
        if (!ctx.isActive()) return;
        appt = r.appointment;
        drawPlan();
      } catch (err) {
        if (!ctx.isActive()) return;
        if (isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다
        toast(err.message, 'danger');
        if (isConflictError(err)) await refreshOrLock();
      } finally { planGate.end(); if (ctx.isActive()) lockPlan(); }
    }
    const star = t.closest('[data-star]');
    if (star) {
      const n = Number(star.dataset.star);
      $$('[data-star]', main).forEach((b) => { const on = Number(b.dataset.star) <= n; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', String(Number(b.dataset.star) === n)); });
      $('[data-feedback]', main).dataset.rating = String(n);
    }
    const tag = t.closest('[data-tag]');
    if (tag) { const on = tag.getAttribute('aria-pressed') !== 'true'; tag.setAttribute('aria-pressed', String(on)); tag.classList.toggle('is-on', on); }
    if (t.closest('[data-connect]')) {
      if (!connectGate.tryStart()) return;
      connectSeq += 1;
      const base = connectBase(conn); // 누른 순간의 상태와 견적을 잡는다 (확인창 뒤에 읽지 않는다). 이 값을 그대로 보내고, 거절되면 이 값과 견준다
      const trial = conn.trial === true; // 상대가 가상 프로필인지도 누른 순간의 값으로 (가상 프로필이면 누르는 순간 연결된다)
      const again = base.status === 'expired';
      lockGuide();
      try {
        const ok = await confirmDialog({
          title: again ? '다시 연결하기' : '연결하기',
          message: confirmText(base.quote, trial),
          okLabel: confirmOkLabel(trial),
        });
        if (!ok || !ctx.isActive()) return;
        const r = await api(`/api/app/matches/${matchId}/connect`, { method: 'POST', body: { base } });
        if (!ctx.isActive()) return;
        showConnection(r.connection); // 연결됐으면 화면을 다시 불러 대화방을 그린다. 아직 기다리면 '연결을 신청했어요' 안내로
      } catch (err) {
        if (!ctx.isActive() || isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다
        connectRefused(err, base);
      } finally { connectGate.end(); if (ctx.isActive()) lockGuide(); }
    }
    if (t.closest('[data-cancel-connect]')) {
      if (!connectGate.tryStart()) return;
      connectSeq += 1;
      const base = cancelBase(conn); // 누른 순간의 상태를 잡는다 (확인창 뒤에 읽지 않는다)
      lockGuide();
      try {
        const ok = await confirmDialog({ title: '연결 신청을 취소할까요?', okLabel: '신청 취소' });
        if (!ok || !ctx.isActive()) return;
        const r = await api(`/api/app/matches/${matchId}/connect`, { method: 'DELETE', body: { base } });
        if (!ctx.isActive()) return;
        showConnection(r.connection);
      } catch (err) {
        if (!ctx.isActive() || isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다
        connectRefused(err, base);
      } finally { connectGate.end(); if (ctx.isActive()) lockGuide(); }
    }
    if (t.closest('[data-report]')) report();
    if (t.closest('[data-block]')) {
      if (!blockGate.tryStart()) return;
      const targetId = partner.id; // 누른 순간의 번호를 잡는다 (확인창 뒤에 읽지 않는다)
      try {
        const ok = await confirmDialog({ title: `${partner.nickname}님을 차단할까요?`, message: '차단하면 대화방이 닫히고 서로 추천에 나타나지 않아요. 마이페이지에서 해제할 수 있어요.', okLabel: '차단하기', danger: true });
        if (ok) {
          await api('/api/app/blocks', { method: 'POST', body: { targetId } });
          if (!ctx.isActive()) return;
          toast('차단했어요.', 'ok');
          ctx.navigate('/app/matches');
        }
      } catch (err) {
        if (!ctx.isActive() || isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다
        toast(err.message, 'danger');
      } finally { blockGate.end(); }
    }
  });

  main.addEventListener('submit', async (ev) => {
    if (!ev.target.matches('[data-feedback]')) return;
    ev.preventDefault();
    if (feedbackKept) return;
    const f = ev.target;
    const apptId = Number(f.dataset.appt); // 폼을 그릴 때의 약속 번호 (그 사이 appt 가 바뀌어도 사용자가 본 약속에 보낸다)
    const rating = Number(f.dataset.rating);
    if (!rating) { toast('별점을 골라 주세요.', 'info'); return; }
    const tags = $$('[data-tag][aria-pressed="true"]', f).map((b) => b.dataset.tag);
    if (!planGate.tryStart()) return;
    lockPlan();
    try {
      await api(`/api/app/appointments/${apptId}/feedback`, { method: 'POST', body: { rating, again: f.again.checked, tags, comment: f.comment.value.trim() } });
      if (!ctx.isActive()) return;
      feedbackGiven = true;
      drawPlan();
      toast('바다가 피드백을 배웠어요. 마이페이지에서 변화를 볼 수 있어요.', 'ok');
    } catch (err) {
      if (!ctx.isActive()) return;
      if (isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다 (적던 한 줄은 그대로)
      toast(err.message, 'danger');
      if (keepsEntry(err)) {
        // 이미 피드백을 남겼거나 끝나지 않은 약속이다 (그 사이 바뀌었다). 다시 그리면 적던 한 줄이 사라지므로 폼을 잠근 채 안내를 남긴다 (복사해 둘 수 있게).
        feedbackKept = true;
        f.querySelector('[data-keep-note]')?.remove();
        $('button[type=submit]', f).insertAdjacentHTML('beforebegin', keepNoteHtml(err.message));
      }
    } finally { planGate.end(); if (ctx.isActive()) lockPlan(); }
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
      if (!reportGate.tryStart()) return; // 신고를 두 번 접수하지 않는다
      const f = ev.target;
      const submit = f.querySelector('[type=submit]');
      // 요청 중에는 이 폼의 모든 칸(사유·자세한 내용·단추)을 잠근다. 자세한 내용은 읽기 전용이라 선택·복사할 수 있고, 닫기 단추는 눌린다.
      const setBusy = (on) => { f.reason.disabled = on; f.detail.readOnly = on; submit.disabled = on; };
      setBusy(true);
      let kept = false;
      try {
        await api('/api/app/reports', { method: 'POST', body: { targetId: partner.id, matchId, reason: f.reason.value, detail: f.detail.value } });
        toast('신고를 접수했어요.', 'ok');
        dlg.close();
      } catch (err) {
        if (isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다 (적은 신고 내용은 그대로)
        toast(err.message, 'danger');
        if (keepsEntry(err)) {
          // 그 사이 매칭·회원 상태가 바뀌었다 (409·404): 창을 닫거나 적은 내용을 비우지 않고 잠근 채 안내를 남긴다. 닫기는 사용자가 누른다.
          kept = true;
          f.querySelector('.modal-actions').insertAdjacentHTML('beforebegin', keepNoteHtml(err.message));
        }
      } finally { reportGate.end(); if (!kept) setBusy(false); }
    });
    dlg.addEventListener('close', () => dlg.remove());
    document.body.appendChild(dlg);
    openDialog(dlg);
  }

  // ---------------- 연결 전: 연결 안내만 그리고 돌아간다 (메시지 읽기(3초)·보내기·약속 조율을 시작하지 않는다)
  if (locked) {
    drawGuide();
    // 연결을 신청해 기다리는 동안 (waiting + 내가 누름) 15초마다 이 매칭을 다시 읽는다: 상대가 눌러 연결됐으면 화면을 다시 불러 대화방을 그리고, 닫혔으면 안내를 다시 그린다.
    // 연결하기·취소 중이거나 창(확인창·신고 창)이 떠 있으면 건너뛴다. 다른 상태(안 누름·닫힘)에서는 읽지 않는다. 화면을 떠나면 멈춘다.
    const guideTimer = setInterval(async () => {
      if (!(conn.status === 'waiting' && conn.pressed) || connectGate.busy || document.querySelector('dialog[open]') || !guideGate.tryStart()) return;
      try {
        const seq = connectSeq;
        const r = await api(`/api/app/matches/${matchId}`);
        if (!ctx.isActive() || seq !== connectSeq || connectGate.busy || document.querySelector('dialog[open]')) return;
        if (JSON.stringify(r.connection) !== JSON.stringify(conn)) showConnection(r.connection);
        else { const left = $('[data-remaining]', main); if (left) left.textContent = remainingText(conn.deadlineAt, Date.now()); }
      } catch (err) {
        if (!ctx.isActive() || isAccountChangedError(err)) { clearInterval(guideTimer); return; } // 화면 전체 잠금 안내만 남긴다
        if (err.status === 403 || err.status === 404) { clearInterval(guideTimer); toast(err.message, 'danger'); }
      } finally { guideGate.end(); }
    }, GUIDE_REREAD_MS);
    ctx.setCleanup(() => clearInterval(guideTimer));
    return;
  }

  // ---------------- 시작 + 3초 폴링
  applyRead(data.messages);
  if (!data.messages.length) log.innerHTML = `<div class="notice-box self-center text-center" data-hello>${esc(partner.nickname)}님과 매칭됐어요! 바다의 추천 이유에 나온 공통 관심사로 인사를 건네 보세요.</div>`;
  await checkFeedback();
  if (!ctx.isActive()) return; // 다 그리기 전에 떠난 화면은 타이머를 켜지 않는다 (보지 않는 대화가 읽음 처리되지 않게)
  drawPlan();
  log.scrollTop = log.scrollHeight;
  const timer = setInterval(async () => {
    if (!pollGate.tryStart()) return; // 앞의 읽기가 아직 끝나지 않았으면 겹쳐 보내지 않는다
    try {
      const r = await pullNew();
      if (!r) return; // 읽는 사이 화면을 떠났다
      const changed = JSON.stringify(r.appointment) !== JSON.stringify(appt);
      if (changed && !planGate.busy && !feedbackKept && !$('[data-feedback]', main)?.contains(document.activeElement)) {
        appt = r.appointment;
        await checkFeedback();
        if (!ctx.isActive()) return;
        if (planStale) planStale = false;
        drawPlan();
      }
    } catch (err) {
      if (err.status === 403 || err.status === 404) { clearInterval(timer); if (ctx.isActive()) toast(err.message, 'danger'); }
    } finally { pollGate.end(); }
  }, 3000);
  ctx.setCleanup(() => clearInterval(timer));
}
