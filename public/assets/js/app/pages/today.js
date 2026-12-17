// 오늘의 추천 — 하루 1명, 추천 이유, 수락 / 패스(이유 선택), 데모 [하루 넘기기]
import { api } from '../../common/api.js';
import { $, esc, toast, h, openDialog } from '../../common/dom.js';
import { avatarOf, personMeta, badges, keywordChips, traitChips } from '../ui.js';
import { PASS_REASONS } from '../../../../shared/labels.js';
import { createInFlight, isConflictError } from '../../../../shared/edit-guard.js';
import { mutualNotice } from '../../../../shared/pref-form.js';
import { isAccountChangedError } from '../../../../shared/member-guard.js';

const WD = ['일', '월', '화', '수', '목', '금', '토'];
const dayLabel = (key) => { const d = new Date(`${key}T00:00:00Z`); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 (${WD[d.getUTCDay()]})`; };

function reasonBox(reason) {
  const text = reason.polished || reason.sentence;
  return `<div class="reason"><p class="reason-title"><span class="dot-bada"></span>바다의 추천 이유</p><p>${esc(text)}</p>
    ${reason.top?.length ? `<ul class="chips">${reason.top.map((t) => `<li class="chip chip-accent">${esc(t.label)}</li>`).join('')}</ul>` : ''}</div>`;
}

function askPassReason() {
  return new Promise((resolve) => {
    const dlg = h(`<dialog class="modal"><div class="modal-inner">
      <button class="modal-close" type="button" data-x aria-label="닫기">×</button>
      <h2 class="modal-title">이번엔 패스할게요</h2>
      <p class="muted">패스하려면 이유를 하나 골라 주세요. 바다가 다음 추천에 반영해요. 고르지 않고 닫으면 패스하지 않아요.</p>
      <div class="chips mt-5">${Object.entries(PASS_REASONS).map(([k, v]) => `<button type="button" class="chip" data-reason="${k}">${esc(v)}</button>`).join('')}</div>
      <div class="modal-actions"><button class="btn btn-ghost btn-sm" type="button" data-x>취소</button></div>
    </div></dialog>`);
    let result = null;
    dlg.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-reason]');
      if (b) { result = b.dataset.reason; dlg.close(); } else if (ev.target.closest('[data-x]')) dlg.close();
    });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    document.body.appendChild(dlg);
    openDialog(dlg);
  });
}

export async function render(ctx) {
  const { main } = ctx;
  const data = await api('/api/app/today');
  if (!ctx.isActive()) return;
  const demo = data.demo.enabled;
  const pick = data.pick;

  const head = `<div class="page-head"><div><h1>오늘의 추천</h1><p>${dayLabel(data.day)} · 바다가 신중하게 고른 한 명</p></div>
    <div class="page-actions"><a class="btn btn-ghost btn-sm" href="/app/candidates">후보 리스트 · 관심 ${data.interestLeft}번 남음</a></div></div>
    ${demo ? `<div class="demo-bar"><span class="dot-bada"></span><span><b>데모 모드</b> — 추천 상대에는 시연용 가상 프로필이 섞여 있어요. 날짜를 넘겨 다음 추천을 미리 볼 수 있어요.</span><button class="btn btn-dark btn-xs" type="button" data-advance>하루 넘기기 →</button></div>` : ''}
    ${!ctx.me.interviewDone ? '<div class="notice-box notice-box-accent mb-5">AI 인터뷰를 마치면 바다가 훨씬 정확하게 추천해요. <a href="/app/interview">인터뷰 하러 가기 →</a></div>' : ''}`;

  if (!pick) {
    main.innerHTML = `${head}<div class="empty"><p class="empty-title">오늘은 소개할 분을 찾지 못했어요</p>
      <p class="empty-desc">${data.reasonCode === 'no_candidates' ? '조건에 맞는 새 후보가 아직 없어요. 마이페이지에서 만나고 싶은 조건을 확인하거나 내일 다시 와 주세요.' : '잠시 후 다시 확인해 주세요.'}</p>
      <a class="btn btn-ghost btn-sm" href="/app/me">마이페이지</a></div>`;
  } else {
    const c = pick.candidate;
    const pct = Math.round(pick.score * 100);
    const decided = pick.action;
    main.innerHTML = `${head}
    <article class="rec" aria-labelledby="rec-name">
      <div class="rec-photo"><img src="${avatarOf(c)}" alt="${esc(c.nickname)}님 사진"><div class="badges">${badges(c)}${pick.source === 'explore' ? '<span class="badge badge-line">새로운 인연 탐색</span>' : ''}</div></div>
      <div class="rec-body">
        <div class="rec-name"><h2 id="rec-name">${esc(c.nickname)}</h2><span>${personMeta(c)}</span></div>
        <div class="meter" aria-label="일치도 ${pct}%"><span class="small muted">일치도</span><div class="meter-bar"><span style="width:${pct}%"></span></div><b>${pct}%</b></div>
        ${mutualNotice(pick) ? `<div class="notice-box" data-mutual>${esc(mutualNotice(pick))}</div>` : ''}
        ${reasonBox(pick.reason)}
        <p class="rec-intro">${esc(c.intro)}</p>
        ${keywordChips(c.keywords)}
        ${traitChips(c)}
        <div class="rec-actions" data-actions>
          ${decided ? '' : '<button class="btn btn-ghost" type="button" data-pass>패스</button><button class="btn btn-primary" type="button" data-accept>수락하기</button>'}
        </div>
        <div data-result>${decided ? resultHtml(decided, pick.matchId) : ''}</div>
      </div>
    </article>`;
  }
  main.insertAdjacentHTML('beforeend', `<div class="mini-stats"><div class="mini-stat"><b>${data.interestLeft}</b><span>오늘 남은 관심 표시</span></div><div class="mini-stat"><b>하루 1명</b><span>신중한 추천 원칙</span></div><div class="mini-stat"><b>${demo ? `D+${data.demo.dayOffset}` : '실시간'}</b><span>${demo ? '데모 날짜' : '추천 기준'}</span></div></div>`);

  function resultHtml(action, matchId) {
    if (action === 'accept') {
      return matchId
        ? `<div class="result-card"><span class="emoji">💌</span><h3>매칭됐어요!</h3><p class="muted">서로 마음이 통했어요. [매칭·대화]에서 확인해 보세요.</p><a class="btn btn-primary btn-sm" href="/app/matches/${matchId}">매칭 보러 가기</a></div>`
        : '<div class="result-card"><span class="emoji">🌊</span><h3>수락했어요</h3><p class="muted">상대도 수락하면 매칭 알림을 보내 드릴게요. 새 추천이 있으면 내일 소개해요.</p></div>';
    }
    return '<div class="result-card"><span class="emoji">🫧</span><h3>패스했어요</h3><p class="muted">알려 주신 내용은 바다가 배워서 다음 추천에 반영해요.</p></div>';
  }

  const decideGate = createInFlight(); // 결정은 한 번에 하나만 보낸다
  const asking = createInFlight(); // 패스 이유 창은 하나만 연다
  const advanceGate = createInFlight();
  async function decide(decision, reason) {
    if (!decideGate.tryStart()) return;
    const actions = $('[data-actions]', main);
    actions.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      const r = await api('/api/app/today/decide', { method: 'POST', body: { decision, reason, candidateId: pick.candidate.id } });
      if (!ctx.isActive()) return;
      actions.innerHTML = '';
      $('[data-result]', main).innerHTML = resultHtml(decision, r.matchId);
    } catch (err) {
      if (!ctx.isActive()) return;
      if (isAccountChangedError(err)) return; // 다른 계정으로 로그인돼 화면 전체가 잠겼다: 잠금 안내만 남긴다 (다시 그리거나 알림을 겹쳐 띄우지 않는다)
      // 화면에 떠 있던 상대가 지금 서버의 오늘 추천이 아니다 (날짜가 넘어갔거나 추천이 바뀜, 또는 차단 등으로 추천이 없어짐)이거나, 이미 결정한 추천이다 (다른 창에서 먼저 결정함).
      // 어느 쪽이든 서버가 409 로 거절했으니 결정은 새로 기록되지 않았고, 화면의 단추는 옛 상태다 → 서버의 지금 오늘 추천을 다시 읽어 그린다.
      const changed = err.code === 'not_today_pick' || err.code === 'no_pick';
      toast(changed ? '추천이 바뀌었어요. 새 추천을 보여 드릴게요.' : err.message, 'danger');
      if (isConflictError(err)) { ctx.navigate('/app/today', { replace: true }); return; }
      actions.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    } finally { decideGate.end(); }
  }

  main.addEventListener('click', async (ev) => {
    if (ev.target.closest('[data-accept]')) decide('accept', null);
    if (ev.target.closest('[data-pass]')) {
      if (!asking.tryStart()) return;
      let reason = null;
      try { reason = await askPassReason(); } finally { asking.end(); }
      if (reason && ctx.isActive()) decide('pass', reason);
    }
    const advBtn = ev.target.closest('[data-advance]');
    if (advBtn) {
      if (!advanceGate.tryStart()) return;
      advBtn.disabled = true; // 요청 중에는 단추도 잠근다
      try {
        await api('/api/app/demo/advance-day', { method: 'POST' });
        if (!ctx.isActive()) return;
        toast('하루를 넘겼어요.', 'ok'); // 새 추천이 왔는지는 다음 화면이 말한다 (아직 모르는 결과를 먼저 말하지 않는다)
        ctx.navigate('/app/today', { replace: true });
      } catch (err) {
        if (!ctx.isActive() || isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다
        toast(err.message, 'danger');
      } finally { advanceGate.end(); advBtn.disabled = false; }
    }
  });
  if (!ctx.isActive()) return;
  const onMatch = () => { if ($('[data-result] .result-card', main)) ctx.navigate('/app/today', { replace: true }); };
  window.addEventListener('sumbada:match', onMatch);
  ctx.setCleanup(() => window.removeEventListener('sumbada:match', onMatch));
}
