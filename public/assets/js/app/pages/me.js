// 마이페이지 — 프로필 수정·사진, '바다가 배운 내 취향'(차트·신호 표), 약속·피드백, 차단·신고
import { api } from '../../common/api.js';
import { $, $$, esc, toast, fmtDate, confirmDialog } from '../../common/dom.js';
import { weightBarChart, historyLineChart } from '../charts.js';
import { avatarOf, slotLabel, APPT_STATUS, SIGNAL_LABEL } from '../ui.js';
import { KEYWORDS, PASS_REASONS, REPORT_REASONS, SEEKING_LABELS } from '../../../../shared/labels.js';
import { DISTRICT_LIST } from '../../auth/districts.js';

export async function render(ctx) {
  const { main } = ctx;
  const d = await api('/api/app/me');
  const u = d.user;
  let picked = new Set(u.keywords);
  const charts = [];

  main.innerHTML = `<div class="page-head"><div><h1>마이페이지</h1><p>프로필을 다듬고, 바다가 배운 내 취향을 확인해 보세요.</p></div></div>
  <div class="me-grid">
    <section class="card wide" aria-labelledby="learn-title">
      <p class="kicker">LEARNING</p>
      <h2 class="card-title card-title-lg mt-2" id="learn-title">바다가 배운 내 취향</h2>
      <p class="muted mt-2">수락·패스·관심·만남 후 피드백이 쌓일 때마다 바다가 8가지 기준의 중요도를 스스로 조정해요. 처음엔 모두 1.0에서 시작해요.</p>
      <div class="me-grid mt-4">
        <div><p class="field-label">지금의 중요도</p><div class="chart-box tall"><canvas data-bar aria-label="항목별 중요도 막대 차트" role="img"></canvas></div>
          <p class="legend-inline"><span><i style="background:var(--accent)"></i>처음보다 더 중요하게 봐요</span><span><i style="background:var(--series-1)"></i>처음보다 덜 중요하게 봐요</span></p></div>
        <div><p class="field-label">어떻게 바뀌어 왔나요</p><div class="chart-box tall"><canvas data-line aria-label="학습 이력 선 차트" role="img"></canvas></div>
          <p class="chart-note" data-line-note></p></div>
      </div>
      <h3 class="text-base mt-6">최근 신호 <span class="small muted">(표로 보기)</span></h3>
      <div class="table-wrap mt-3">${d.events.length ? `<table class="table"><thead><tr><th>날짜</th><th>상대</th><th>신호</th><th>패스 이유</th><th class="num">바다의 예측</th></tr></thead><tbody>
        ${d.events.slice(0, 12).map((e) => `<tr><td>${fmtDate(e.at, true)}</td><td>${esc(e.candidate || '-')}</td><td><span class="signal-pill sig-${e.signal}">${SIGNAL_LABEL[e.signal]}</span></td><td>${e.passReason ? esc(PASS_REASONS[e.passReason] || e.passReason) : '-'}</td><td class="num">${Math.round(e.predicted * 100)}%</td></tr>`).join('')}
      </tbody></table>` : '<div class="empty border-0"><p class="empty-desc">아직 신호가 없어요. 오늘의 추천에서 수락이나 패스를 해 보세요.</p></div>'}</div>
    </section>

    <section class="card">
      <h2 class="card-title">프로필</h2>
      <div class="profile-photo mt-4"><img src="${avatarOf(u)}" alt="내 사진" data-photo>
        <div><label class="btn btn-ghost btn-xs cursor-pointer" for="photo-file">사진 바꾸기</label><input id="photo-file" type="file" accept="image/jpeg,image/png,image/webp" hidden>
        <p class="hint mt-2">jpg·png·webp, 5MB 이하. 추천 카드에 그대로 보여요.</p></div></div>
      <form data-profile class="form card-bare">
        <div class="form-grid">
          <div class="form-row"><label for="nick">닉네임</label><input id="nick" type="text" name="nickname" maxlength="12" value="${esc(u.nickname)}"></div>
          <div class="form-row"><label for="dist">활동 지역</label><select id="dist" name="district">${DISTRICT_LIST.map((x) => `<option${x === u.district ? ' selected' : ''}>${x}</option>`).join('')}</select></div>
        </div>
        <div class="form-row"><span class="field-label">관심사 (1~5개)</span><div class="chips" data-kw>${KEYWORDS.map((k) => `<button type="button" class="chip${picked.has(k) ? ' is-on' : ''}" data-k="${esc(k)}" aria-pressed="${picked.has(k)}">${esc(k)}</button>`).join('')}</div></div>
        <div class="form-row"><label for="intro">자기소개</label><textarea id="intro" name="intro" maxlength="500" rows="5">${esc(u.intro)}</textarea></div>
        <div class="form-row"><label for="ideal">이상형</label><textarea id="ideal" name="idealType" maxlength="500" rows="3">${esc(u.idealType)}</textarea></div>
        <button class="btn btn-primary btn-sm" type="submit">프로필 저장</button>
      </form>
    </section>

    <div class="stack stack-5">
      <section class="card">
        <h2 class="card-title">약속과 피드백</h2>
        <div class="mt-3 stack stack-3">${d.appointments.length ? d.appointments.map((a) => `<a class="match-row" style="grid-template-columns:1fr auto" href="/app/matches/${a.match_id}">
          <div><b>${esc(a.partner.nickname)}</b><p>${esc(slotLabel(a.slot_key))} · ${esc(a.venue?.name || '')}</p></div>
          <div class="match-side">${APPT_STATUS[a.status] || ''}${a.status === 'done' ? (a.feedbackGiven ? `<span class="small muted">내 별점 ${'★'.repeat(a.myRating || 0)}</span>` : '<span class="badge badge-soft">피드백 남기기</span>') : ''}</div></a>`).join('')
          : '<p class="muted small">아직 약속이 없어요. 매칭된 분과 대화방에서 바다에게 약속을 부탁해 보세요.</p>'}</div>
      </section>
      <section class="card">
        <h2 class="card-title">계정</h2>
        <dl class="info-list m-0 mt-4">
          <dt class="muted">휴대폰</dt><dd class="m-0">${esc(u.phoneMasked || '-')}</dd>
          <dt class="muted">출생연도</dt><dd class="m-0">${u.birthYear}</dd>
          <dt class="muted">만나고 싶은 상대</dt><dd class="m-0">${esc(SEEKING_LABELS[u.seeking] || '-')}</dd>
          <dt class="muted">인증 배지</dt><dd class="m-0">${u.badge ? '✓ 있음' : '없음'}</dd>
        </dl>
      </section>
      <section class="card">
        <h2 class="card-title">차단·신고</h2>
        <h3 class="text-md mt-4">차단한 회원</h3>
        <div data-blocks class="mt-2">${d.blocks.length ? d.blocks.map((b) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)"><span>${esc(b.nickname)} <span class="small muted">${fmtDate(b.created_at)}</span></span><button class="btn btn-ghost btn-xs" type="button" data-unblock="${b.id}" data-name="${esc(b.nickname)}">해제</button></div>`).join('') : '<p class="muted small">차단한 회원이 없어요.</p>'}</div>
        <h3 class="text-md mt-4">내가 한 신고</h3>
        <div class="mt-2">${d.reports.length ? d.reports.map((r) => `<p class="small" style="padding:6px 0">${esc(r.target)} · ${esc(REPORT_REASONS[r.reason] || r.reason)} · <span class="badge ${r.status === 'done' ? 'badge-ok' : 'badge-warn'}">${r.status === 'done' ? '처리 완료' : '확인 중'}</span></p>`).join('') : '<p class="muted small">신고 내역이 없어요.</p>'}</div>
      </section>
    </div>
  </div>`;

  // 차트
  try {
    charts.push(weightBarChart($('[data-bar]', main), d.model.w, d.labels));
    const line = historyLineChart($('[data-line]', main), d.history, d.labels);
    charts.push(line.chart);
    $('[data-line-note]', main).textContent = d.history.length > 1
      ? `가장 많이 바뀐 ${line.keys.map((k) => d.labels[k]).join('·')}만 보여요. 점선은 처음 기준(1.0)이에요.`
      : '아직 학습 기록이 없어요. 신호가 쌓이면 선이 움직이기 시작해요.';
  } catch (err) {
    $$('.chart-box', main).forEach((b) => { b.innerHTML = `<div class="empty" style="height:100%"><p class="empty-desc">${esc(err.message)}</p></div>`; });
  }
  ctx.setCleanup(() => charts.forEach((c) => c.destroy()));

  // 프로필
  $('[data-kw]', main).addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-k]');
    if (!b) return;
    const k = b.dataset.k;
    if (picked.has(k)) picked.delete(k); else if (picked.size < 5) picked.add(k); else { toast('관심사는 5개까지 고를 수 있어요.', 'info'); return; }
    b.classList.toggle('is-on', picked.has(k));
    b.setAttribute('aria-pressed', String(picked.has(k)));
  });
  $('[data-profile]', main).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    try {
      await api('/api/app/me', { method: 'PUT', body: { nickname: f.nickname.value.trim(), district: f.district.value, intro: f.intro.value.trim(), idealType: f.idealType.value.trim(), keywords: [...picked] } });
      await ctx.refreshMe();
      toast('프로필을 저장했어요.', 'ok');
    } catch (err) { toast(err.message, 'danger'); }
  });
  $('#photo-file', main).addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { toast('5MB 이하 사진만 올릴 수 있어요.', 'danger'); return; }
    const form = new FormData();
    form.append('photo', file);
    try {
      const r = await api('/api/app/me/photo', { method: 'POST', form });
      $('[data-photo]', main).src = r.photoUrl;
      await ctx.refreshMe();
      toast('사진을 바꿨어요.', 'ok');
    } catch (err) { toast(err.message, 'danger'); }
  });
  main.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-unblock]');
    if (!b) return;
    if (!(await confirmDialog({ title: `${b.dataset.name}님 차단을 해제할까요?`, message: '해제하면 다시 추천에 나타날 수 있어요.', okLabel: '해제' }))) return;
    try { await api(`/api/app/blocks/${b.dataset.unblock}`, { method: 'DELETE' }); toast('차단을 해제했어요.', 'ok'); ctx.navigate('/app/me', { replace: true }); } catch (err) { toast(err.message, 'danger'); }
  });
}
