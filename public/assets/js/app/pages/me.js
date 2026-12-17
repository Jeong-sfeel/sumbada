// 마이페이지 — 프로필 수정·사진, '바다가 배운 내 취향'(차트·신호 표), 약속·피드백, 연결 내역(모의 결제), 차단·신고
import { api } from '../../common/api.js';
import { $, $$, esc, toast, fmtDate, confirmDialog } from '../../common/dom.js';
import { weightBarChart, historyLineChart } from '../charts.js';
import { avatarOf, slotLabel, APPT_STATUS, SIGNAL_LABEL } from '../ui.js';
import { KEYWORDS, PASS_REASONS, REPORT_REASONS, SEEKING_LABELS, TRAIT_AXES, VALUE_OPTIONS, LIFESTYLE_OPTIONS } from '../../../../shared/labels.js';
import { createInFlight, rereadAfterWrite, SAVED_BUT_STALE_MESSAGE } from '../../../../shared/edit-guard.js';
import { buildPrefBody, buildProfileBody, profileBaseOf, prefBaseOf, prefAgeBounds, prefStateOf, clonePrefState, ageRangeNote, PREF_UNCHANGED_NOTICE, PREF_AFTER_NOTE, IDEAL_NOTE, INTERVIEW_FIRST_NOTE, PREF_SAVED_NOTICE, INTERVIEW_REQUIRED_FALLBACK } from '../../../../shared/pref-form.js';
import { keepNoteHtml, isAccountChangedError } from '../../../../shared/member-guard.js';
import { paymentText } from '../../../../shared/connection-view.js';
import { DISTRICT_LIST } from '../../auth/districts.js';
import { logout } from '../logout.js';

export async function render(ctx) {
  const { main } = ctx;
  const d = await api('/api/app/me');
  const u = d.user;
  let picked = new Set(u.keywords);
  const charts = [];
  // 추천 조건 (인터뷰를 마친 회원만): saved 는 서버에 저장된 값, prefState 는 고르는 중인 값. 나이는 입력칸에서 읽는다.
  // 가입 가능 나이 범위는 글로만 안내하고 칸에 min·max 를 넣지 않는다 (저장된 나이가 범위 밖이어도 다른 조건을 저장할 수 있게). 저장은 바뀐 묶음만 보낸다.
  const bounds = prefAgeBounds(d);
  let saved = prefStateOf(u);
  let prefState = clonePrefState(saved);
  // 저장할 때 보내는 기준값: 서버가 준 원본 그대로 (걸러 낸 saved 가 아니다). 저장되면 응답으로 함께 옮긴다.
  let prefBase = prefBaseOf(u);
  let profileBase = profileBaseOf(u);

  const choiceRow = (group, key, label, options) => `<div class="form-row"><span class="field-label">${label}</span><div class="chips">${Object.entries(options).map(([v, text]) => {
    const on = prefState[group][key] === v;
    return `<button type="button" class="chip${on ? ' is-on' : ''}" data-pg="${group}" data-pk="${key}" data-pv="${v}" aria-pressed="${on}">${esc(text)}</button>`;
  }).join('')}</div></div>`;
  const prefFormHtml = () => `<form data-pref class="form card-bare mt-6" novalidate>
        <h3 class="text-md">추천 조건</h3>
        <p class="hint">인터뷰에서 답한 내용이에요. 바꾸면 바다가 이 조건으로 추천해요.</p>
        ${Object.entries(TRAIT_AXES).map(([k, a]) => choiceRow('traits', k, esc(a.label), a.options)).join('')}
        ${choiceRow('values', 'contact', '연락 방식', VALUE_OPTIONS.contact)}
        ${choiceRow('values', 'date', '데이트 방식', VALUE_OPTIONS.date)}
        ${choiceRow('lifestyle', 'drink', '음주', LIFESTYLE_OPTIONS.drink)}
        ${choiceRow('lifestyle', 'smoke', '흡연', LIFESTYLE_OPTIONS.smoke)}
        <div class="form-grid">
          <div class="form-row"><label for="age-min">상대 최소 나이</label><input id="age-min" name="ageMin" type="number" inputmode="numeric" step="1" value="${esc(prefState.ageMin)}"></div>
          <div class="form-row"><label for="age-max">상대 최대 나이</label><input id="age-max" name="ageMax" type="number" inputmode="numeric" step="1" value="${esc(prefState.ageMax)}"></div>
        </div>
        ${bounds ? `<p class="hint">${ageRangeNote(bounds)}</p>` : ''}
        <p class="error-text" data-pref-msg role="alert"></p>
        <button class="btn btn-primary btn-sm" type="submit">추천 조건 저장</button>
        <p class="hint">${PREF_AFTER_NOTE}</p>
      </form>`;
  const prefLockedHtml = () => `<div class="notice-box mt-6">${INTERVIEW_FIRST_NOTE} <a href="/app/interview">AI 인터뷰 하러 가기 →</a></div>`;

  main.innerHTML = `<div class="page-head"><div><h1>마이페이지</h1><p>프로필을 다듬고, 바다가 배운 내 취향을 확인해 보세요.</p></div></div>
  <div class="me-grid">
    <section class="card wide" aria-labelledby="learn-title">
      <p class="kicker">LEARNING</p>
      <h2 class="card-title card-title-lg mt-2" id="learn-title">바다가 배운 내 취향</h2>
      <p class="muted mt-2">수락·패스·관심·만남 후 피드백이 쌓일 때마다 바다가 8가지 기준의 중요도를 스스로 조정해요. 인터뷰에서 중요하다고 고른 항목은 1.5, 나머지는 1.0에서 시작해요.</p>
      <div class="me-grid mt-4">
        <div><p class="field-label">지금의 중요도</p><div class="chart-box tall"><canvas data-bar aria-label="항목별 중요도 막대 차트" role="img"></canvas></div>
          <p class="legend-inline"><span><i style="background:var(--accent)"></i>기준(1.0)보다 더 중요하게 봐요</span><span><i style="background:var(--series-1)"></i>기준(1.0)보다 덜 중요하게 봐요</span></p></div>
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
        <div class="form-row"><label for="ideal">이상형</label><textarea id="ideal" name="idealType" maxlength="500" rows="3">${esc(u.idealType)}</textarea><p class="hint">${IDEAL_NOTE}</p></div>
        <button class="btn btn-primary btn-sm" type="submit">프로필 저장</button>
      </form>
      ${u.interviewDone ? prefFormHtml() : prefLockedHtml()}
    </section>

    <div class="stack stack-5">
      <section class="card">
        <h2 class="card-title">약속과 피드백</h2>
        <div class="mt-3 stack stack-3">${d.appointments.length ? d.appointments.map((a) => `<a class="match-row" style="grid-template-columns:1fr auto" href="/app/matches/${a.match_id}">
          <div><b>${esc(a.partner.nickname)}</b><p>${esc(slotLabel(a.slot_key))} · ${esc(a.venue?.name || '')}</p></div>
          <div class="match-side">${APPT_STATUS[a.status] || ''}${a.status === 'done' ? (a.feedbackGiven ? `<span class="small muted">내 별점 ${'★'.repeat(a.myRating || 0)}</span>` : '<span class="badge badge-soft">피드백 남기기</span>') : ''}</div></a>`).join('')
          : '<p class="muted small">아직 약속이 없어요. 약속은 대화방에서 바다에게 부탁해요.</p>'}</div>
      </section>
      <section class="card">
        <h2 class="card-title">연결 내역</h2>
        <p class="hint mt-2">모의 결제 — 실제 돈은 나가지 않아요.</p>
        <div class="mt-3" data-payments><p class="muted small">불러오는 중…</p></div>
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
      <section class="card">
        <h2 class="card-title">로그아웃</h2>
        <p class="muted small mt-2">이 기기에서 썸바다를 나가요. 다시 들어오려면 로그인해야 해요.</p>
        <button class="btn btn-ghost mt-4" type="button" data-logout-page>로그아웃</button>
      </section>
    </div>
  </div>`;

  // 차트
  try {
    charts.push(weightBarChart($('[data-bar]', main), d.model.w, d.labels));
    const line = historyLineChart($('[data-line]', main), d.history, d.labels);
    charts.push(line.chart);
    $('[data-line-note]', main).textContent = d.history.length > 1
      ? `가장 많이 바뀐 ${line.keys.map((k) => d.labels[k]).join('·')}만 보여요. 점선은 기준(1.0)이에요.`
      : '아직 학습 기록이 없어요. 신호가 쌓이면 선이 움직이기 시작해요.';
  } catch (err) {
    $$('.chart-box', main).forEach((b) => { b.innerHTML = `<div class="empty" style="height:100%"><p class="empty-desc">${esc(err.message)}</p></div>`; });
  }
  ctx.setCleanup(() => charts.forEach((c) => c.destroy()));

  // 연결 내역 (모의 결제 장부, 최신순): 화면을 그린 뒤 따로 읽는다. 읽지 못하면 이 묶음에만 오류 안내를 둔다 (다른 묶음은 그대로).
  async function loadPayments() {
    const box = $('[data-payments]', main);
    try {
      const { items } = await api('/api/app/me/payments');
      if (!ctx.isActive()) return;
      box.innerHTML = items.length
        ? `<ul class="list-reset">${items.map((p) => `<li class="pay-row"><span>${fmtDate(p.createdAt)} · ${esc(p.partnerNickname)}</span><span class="small">${esc(paymentText(p))}</span></li>`).join('')}</ul>`
        : '<p class="muted small">아직 연결 내역이 없어요.</p>';
    } catch (err) {
      if (!ctx.isActive() || isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다
      box.innerHTML = `<p class="error-text">연결 내역을 불러오지 못했어요. (${esc(err.message)})</p>`;
    }
  }
  loadPayments();

  // 프로필
  $('[data-kw]', main).addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-k]');
    if (!b || profileGate.busy || profileLocked) return; // 저장 중이거나 잠긴 폼의 관심사는 바뀌지 않는다
    const k = b.dataset.k;
    if (picked.has(k)) picked.delete(k); else if (picked.size < 5) picked.add(k); else { toast('관심사는 5개까지 고를 수 있어요.', 'info'); return; }
    b.classList.toggle('is-on', picked.has(k));
    b.setAttribute('aria-pressed', String(picked.has(k)));
  });
  // 추천 조건: 고르기·저장. 저장은 네 묶음을 한 번에 보낸다. 요청 중에는 칸·단추를 잠그고, 화면을 떠난 뒤의 응답은 그리지 않는다.
  const prefGate = createInFlight();
  let prefLocked = false; // 인터뷰를 마치지 않았다고 서버가 거절했다 (409 interview_required)
  const prefForm = $('[data-pref]', main);
  const prefMessage = (text, kind) => { const el = $('[data-pref-msg]', main); if (el) el.textContent = kind === 'ok' ? '' : text; toast(text, kind); };
  // 요청 중이거나 잠겼을 때: 나이 칸은 읽기 전용(적은 값을 선택·복사할 수 있다), 단추는 막는다. [새로 고침] 은 늘 눌린다.
  const applyPrefLock = () => {
    if (!prefForm) return;
    const on = prefGate.busy || prefLocked;
    $$('button, input', prefForm).forEach((el) => {
      if (el.matches('[data-reload]')) return;
      if (el.tagName === 'INPUT') el.readOnly = on; else el.disabled = on;
    });
  };
  // 저장 응답의 서버 값(prefState)에 맞춰 선택 단추 표시를 다시 맞춘다 (다른 창에서 바뀐 묶음도 서버 값으로 보인다).
  const syncPrefChips = () => {
    if (!prefForm) return;
    $$('[data-pg]', prefForm).forEach((x) => {
      const on = prefState[x.dataset.pg][x.dataset.pk] === x.dataset.pv;
      x.classList.toggle('is-on', on);
      x.setAttribute('aria-pressed', String(on));
    });
  };
  function lockPref(message) {
    prefLocked = true;
    applyPrefLock();
    const el = $('[data-pref-msg]', main);
    if (el) el.textContent = message;
  }
  prefForm?.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-pg]');
    if (!b || prefGate.busy || prefLocked) return;
    prefState[b.dataset.pg][b.dataset.pk] = b.dataset.pv;
    $$(`[data-pg="${b.dataset.pg}"][data-pk="${b.dataset.pk}"]`, prefForm).forEach((x) => { const on = x === b; x.classList.toggle('is-on', on); x.setAttribute('aria-pressed', String(on)); });
  });
  $('[data-pref]', main)?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (prefLocked) return;
    const built = buildPrefBody({ ...prefState, ageMin: prefForm.ageMin.value, ageMax: prefForm.ageMax.value }, saved, bounds, prefBase);
    if (!built.ok) { prefMessage(built.message, 'danger'); return; }
    if (built.unchanged) { prefMessage(PREF_UNCHANGED_NOTICE, 'info'); return; }
    if (!prefGate.tryStart()) return;
    applyPrefLock();
    try {
      const r = await api('/api/app/me', { method: 'PUT', body: built.body });
      if (!ctx.isActive()) return;
      // 서버가 저장한 값으로 추천 조건 폼만 맞춘다: 기준값, 고른 값, 나이 칸, 선택 단추 표시 (프로필 칸에 적던 글은 건드리지 않는다)
      saved = prefStateOf(r.user);
      prefBase = prefBaseOf(r.user);
      prefState = clonePrefState(saved);
      prefForm.ageMin.value = prefState.ageMin;
      prefForm.ageMax.value = prefState.ageMax;
      syncPrefChips();
      prefMessage(PREF_SAVED_NOTICE, 'ok');
    } catch (err) {
      if (!ctx.isActive()) return;
      if (isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다 (고르던 값은 그대로)
      if (err.code === 'interview_required') lockPref(err.message || INTERVIEW_REQUIRED_FALLBACK);
      else if (err.code === 'profile_changed') {
        // 그 사이 다른 창에서 내 정보가 바뀌었다 (409 profile_changed): 고르던 값은 지우지 않고 폼을 잠근 채 안내를 남긴다 (복사해 둘 수 있게)
        lockPref(err.message);
        prefForm.querySelector('[data-keep-note]')?.remove();
        $('button[type=submit]', prefForm).insertAdjacentHTML('beforebegin', keepNoteHtml(err.message));
      }
      prefMessage(err.message, 'danger'); // 400 이면 서버 문장을 보여 주고 고르던 값은 그대로 둔다
    } finally { prefGate.end(); applyPrefLock(); }
  });
  // 프로필 폼: 요청 중이거나 거절돼 잠겼을 때 모든 칸을 막는다. 글 칸은 읽기 전용이라 적은 내용을 선택·복사할 수 있다.
  const profileGate = createInFlight();
  const profileForm = $('[data-profile]', main);
  let profileLocked = false; // 그 사이 내 정보가 바뀌었다고 서버가 거절했다 (409·404)
  const applyProfileLock = () => {
    const on = profileGate.busy || profileLocked;
    $$('input, textarea, select, button', profileForm).forEach((el) => {
      if (el.matches('[data-reload]')) return;
      if (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && el.type === 'text')) el.readOnly = on; else el.disabled = on;
    });
  };
  const readProfile = (f) => ({ nickname: f.nickname.value, district: f.district.value, intro: f.intro.value, idealType: f.idealType.value, keywords: [...picked] });
  // 서버가 저장한 값으로 프로필 칸과 관심사 단추를 맞춘다 (기준값과 같은 값을 보여 주려고)
  const showProfile = (user) => {
    profileForm.nickname.value = user.nickname;
    profileForm.district.value = user.district;
    profileForm.intro.value = user.intro;
    profileForm.idealType.value = user.idealType;
    picked = new Set(user.keywords);
    $$('[data-k]', profileForm).forEach((b) => { const on = picked.has(b.dataset.k); b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
  };
  $('[data-profile]', main).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (profileLocked) return;
    const f = ev.target;
    const built = buildProfileBody(readProfile(f), profileBase); // 바뀐 칸만, 읽어 온 기준값과 함께
    if (!built.ok) { toast(built.message, 'danger'); return; }
    if (built.unchanged) { toast(PREF_UNCHANGED_NOTICE, 'info'); return; }
    if (!profileGate.tryStart()) return;
    applyProfileLock();
    try {
      const r = await api('/api/app/me', { method: 'PUT', body: built.body });
      if (!ctx.isActive()) return;
      profileBase = profileBaseOf(r.user);
      showProfile(r.user);
      // 저장은 끝났다. 그 뒤 내 정보를 다시 읽지 못해도 실패로 알리지 않는다.
      const fresh = await rereadAfterWrite(() => ctx.refreshMe(), () => toast(SAVED_BUT_STALE_MESSAGE, 'info', 6000));
      if (fresh && ctx.isActive()) toast('프로필을 저장했어요.', 'ok');
    } catch (err) {
      if (!ctx.isActive()) return;
      if (isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다 (적던 글은 그대로)
      if (err.code === 'profile_changed') {
        // 그 사이 다른 창에서 내 정보가 바뀌었다 (409): 적던 글은 지우지 않고 폼을 잠근 채 안내를 남긴다 (복사해 둘 수 있게)
        profileLocked = true;
        profileForm.querySelector('[data-keep-note]')?.remove();
        $('button[type=submit]', profileForm).insertAdjacentHTML('beforebegin', keepNoteHtml(err.message));
      }
      toast(err.message, 'danger');
    } finally { profileGate.end(); if (ctx.isActive()) applyProfileLock(); }
  });
  const photoGate = createInFlight();
  $('#photo-file', main).addEventListener('change', async (ev) => {
    const input = ev.target;
    const file = input.files[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { toast('5MB 이하 사진만 올릴 수 있어요.', 'danger'); return; }
    if (!photoGate.tryStart()) return;
    input.disabled = true; // 올리는 동안 파일 칸도 잠근다
    const form = new FormData();
    form.append('photo', file);
    try {
      const r = await api('/api/app/me/photo', { method: 'POST', form });
      if (!ctx.isActive()) return;
      $('[data-photo]', main).src = r.photoUrl;
      const fresh = await rereadAfterWrite(() => ctx.refreshMe(), () => toast(SAVED_BUT_STALE_MESSAGE, 'info', 6000));
      if (fresh && ctx.isActive()) toast('사진을 바꿨어요.', 'ok');
    } catch (err) {
      if (!ctx.isActive() || isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다
      toast(err.message, 'danger');
    } finally { photoGate.end(); input.disabled = false; input.value = ''; }
  });
  const unblockGate = createInFlight();
  main.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-unblock]');
    if (!b || !unblockGate.tryStart()) return;
    // 누른 순간의 번호와 이름을 변수에 잡는다. 확인창이 떠 있는 동안 줄이 바뀌어도 사용자가 본 그 회원의 차단만 푼다.
    const targetId = b.dataset.unblock;
    const targetName = b.dataset.name;
    try {
      if (!(await confirmDialog({ title: `${targetName}님 차단을 해제할까요?`, message: '해제하면 다시 추천에 나타날 수 있어요.', okLabel: '해제' }))) return;
      await api(`/api/app/blocks/${targetId}`, { method: 'DELETE' });
      if (!ctx.isActive()) return;
      toast('차단을 해제했어요.', 'ok');
      ctx.navigate('/app/me', { replace: true });
    } catch (err) {
      if (!ctx.isActive() || isAccountChangedError(err)) return; // 화면 전체 잠금 안내만 남긴다
      toast(err.message, 'danger');
    } finally { unblockGate.end(); }
  });
  // [로그아웃]: 옆 메뉴(좁은 폭에서는 숨겨진다)의 단추와 같은 함수. 요청 중 잠금과 계정이 바뀐 거절 처리는 그 함수가 한다.
  $('[data-logout-page]', main).addEventListener('click', () => {
    logout();
  });
}
