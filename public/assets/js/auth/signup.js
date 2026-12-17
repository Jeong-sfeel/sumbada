// 가입 — 4단계: 휴대폰 인증 → 기본 정보 → (선택) 학교·회사 이메일 → 비밀번호
import { api } from '../common/api.js';
import { $, $$, esc, toast } from '../common/dom.js';
import { isStaleResponse, unverifiedAddressMessage, isBlankAddress } from '../../../shared/edit-guard.js';
import { DISTRICT_LIST } from './districts.js';

const root = document.getElementById('root');
const state = { step: 1, phone: '', phoneToken: '', emailToken: '', email: '', info: {}, range: [1996, 2007], verifyMode: 'demo' };

function shell(inner) {
  root.innerHTML = `<div class="auth-page">
    <div class="auth-top"><a class="brand" href="/"><img src="/assets/brand/logo-128.png" alt="" width="40" height="40"><span class="brand-name">썸바다</span></a><a class="link-btn" href="/login">로그인</a></div>
    <div class="auth-wrap"><div class="auth-card">
      <p class="step-label">STEP ${state.step} / 4</p>
      <ol class="stepper" aria-hidden="true">${[1, 2, 3, 4].map((i) => `<li class="${i < state.step ? 'is-done' : i === state.step ? 'is-on' : ''}"></li>`).join('')}</ol>
      ${inner}
    </div></div></div>`;
}

const errBox = () => '<p class="error-text mt-3" data-err role="alert"></p>';
const showErr = (msg) => { const el = $('[data-err]', root); if (el) el.textContent = msg || ''; };

// 인증번호 요청·인증 확인이 진행 중인 동안에는 [인증번호 받기]·[확인] 과 [이전]·[다음] 을 잠그고, 번호·주소·인증번호 입력칸도 고칠 수 없게 한다
// (같은 단계에서 요청이 겹치지 않게, 응답을 기다리는 동안 단계나 주소가 바뀌지 않게). 입력칸은 disabled 가 아니라 읽기 전용이라 [인증번호 받기] 뒤에 인증번호 칸으로 포커스를 옮길 수 있다.
function setBusy(form, on) {
  form.dataset.busy = on ? '1' : '';
  $$('[data-send], [data-verify], [data-back], [data-next], button[type=submit]', form).forEach((b) => { b.disabled = on; });
  $$('input', form).forEach((i) => { i.readOnly = on; });
}

// 요청을 보낸 단계(step)와 지금 단계가 다르면 true. 그때 온 응답은 화면에 쓰지 않는다 (다른 단계에 적던 값이 지워지거나 엉뚱한 칸에 글이 찍히지 않게).
const stepChanged = (step) => isStaleResponse(step, state.step);

// ---------------------------------------------------------------- 1. 휴대폰
function stepPhone() {
  shell(`<h1>휴대폰 인증</h1><p class="sub">바다가 안전한 만남을 위해 가입할 때 휴대폰 번호를 인증해요.</p>
    <form class="form card-bare mt-6" data-form novalidate>
      <div class="form-row"><label for="phone">휴대폰 번호</label>
        <div class="inline-field"><input id="phone" name="phone" type="tel" inputmode="numeric" placeholder="010-0000-0000" autocomplete="tel" value="${esc(state.phone)}" required>
        <button class="btn btn-dark btn-sm" type="button" data-send>인증번호 받기</button></div></div>
      <div data-code-area hidden>
        <div class="form-row"><label for="code">인증번호 6자리</label>
          <div class="inline-field"><input id="code" name="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="000000">
          <button class="btn btn-primary btn-sm" type="submit">확인</button></div></div>
        <div data-demo></div>
      </div>
      ${errBox()}
      <p class="hint mt-4">데모 버전에서는 실제 문자를 보내지 않아요.</p>
    </form>
    <p class="auth-foot">이미 가입했나요? <a href="/login">로그인</a></p>`);
  const form = $('[data-form]', root);
  $('[data-send]', root).addEventListener('click', async () => {
    if (form.dataset.busy) return;
    showErr('');
    // 이 요청의 주소를 지역 변수에 잡아 둔다. 응답이 왔을 때 입력칸에 보이는 번호가 다르면 그 응답은 버린다.
    const requested = form.phone.value.trim();
    const step = state.step;
    state.phone = requested;
    setBusy(form, true);
    try {
      const r = await api('/api/auth/request-code', { method: 'POST', body: { target: requested, purpose: 'phone' } });
      if (isStaleResponse(requested, form.phone.value.trim()) || stepChanged(step)) return;
      $('[data-code-area]', root).hidden = false;
      $('[data-demo]', root).innerHTML = r.demoCode
        ? `<div class="demo-code"><span class="dot-bada"></span><span>데모 인증번호</span><b>${esc(r.demoCode)}</b></div><p class="hint mt-2">실제 문자는 보내지 않습니다. 5분 안에 입력해 주세요.</p>`
        : '<div class="notice-box mt-3">운영자 확인 방식이에요. 인증번호는 운영자에게 받아 주세요. (5분 안에 입력)</div>';
      form.code.focus();
      $('[data-send]', form).textContent = '다시 받기';
    } catch (err) { if (!isStaleResponse(requested, form.phone.value.trim()) && !stepChanged(step)) showErr(err.message); } finally { setBusy(form, false); }
  });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (form.dataset.busy) return;
    showErr('');
    // 인증번호를 받은 번호(state.phone)와 입력칸의 번호가 같을 때만 확인한다. 받은 뒤에 번호를 고쳤다면 그 번호는 아직 인증하지 않은 것이다.
    const notVerified = unverifiedAddressMessage('phone', form.phone.value, state.phone);
    if (notVerified) return showErr(notVerified);
    const target = state.phone;
    const step = state.step;
    setBusy(form, true);
    try {
      const r = await api('/api/auth/verify-code', { method: 'POST', body: { target, purpose: 'phone', code: form.code.value.trim() } });
      if (isStaleResponse(target, form.phone.value.trim()) || stepChanged(step)) return;
      state.phoneToken = r.token;
      state.step = 2;
      render();
    } catch (err) { if (!isStaleResponse(target, form.phone.value.trim()) && !stepChanged(step)) showErr(err.message); } finally { setBusy(form, false); }
  });
}

// ---------------------------------------------------------------- 2. 기본 정보
function stepInfo() {
  const i = state.info;
  const years = [];
  for (let y = state.range[1]; y >= state.range[0]; y--) years.push(y);
  const radio = (name, value, label) => `<label class="opt"><input type="radio" name="${name}" value="${value}"${i[name] === value ? ' checked' : ''}><span>${label}</span></label>`;
  shell(`<h1>기본 정보</h1><p class="sub">실명은 상대에게 절대 보이지 않아요. 닉네임으로 활동해요.</p>
    <form class="form card-bare mt-6" data-form novalidate>
      <div class="form-grid">
        <div class="form-row"><label for="realName">실명 <span class="hint">(비공개)</span></label><input id="realName" name="realName" maxlength="20" autocomplete="name" value="${esc(i.realName || '')}" required></div>
        <div class="form-row"><label for="nickname">닉네임 (2~12자)</label><input id="nickname" name="nickname" maxlength="12" value="${esc(i.nickname || '')}" required></div>
      </div>
      <div class="form-row"><span class="field-label">성별</span><div class="opt-group">${radio('gender', 'M', '남성')}${radio('gender', 'F', '여성')}</div></div>
      <div class="form-row"><span class="field-label">만나고 싶은 상대</span><div class="opt-group">${radio('seeking', 'F', '여성')}${radio('seeking', 'M', '남성')}${radio('seeking', 'ANY', '모두')}</div></div>
      <div class="form-grid">
        <div class="form-row"><label for="birthYear">출생연도</label><select id="birthYear" name="birthYear" required><option value="">선택</option>${years.map((y) => `<option${Number(i.birthYear) === y ? ' selected' : ''}>${y}</option>`).join('')}</select></div>
        <div class="form-row"><label for="district">주로 활동하는 곳 (부산)</label><select id="district" name="district" required><option value="">선택</option>${DISTRICT_LIST.map((d) => `<option${i.district === d ? ' selected' : ''}>${d}</option>`).join('')}</select></div>
      </div>
      <div class="form-row"><span class="field-label">지금 나는</span><div class="opt-group">${radio('jobType', 'student', '대학생')}${radio('jobType', 'worker', '직장인')}</div></div>
      <label class="check mt-2"><input type="checkbox" name="busanConfirm"${i.busanConfirm ? ' checked' : ''}><span>부산에서 생활하거나 활동하고 있어요.</span></label>
      ${errBox()}
      <div class="row mt-6"><button class="btn btn-ghost" type="button" data-back>이전</button><button class="btn btn-primary flex-1" type="submit">다음</button></div>
    </form>`);
  const form = $('[data-form]', root);
  $('[data-back]', root).addEventListener('click', () => { state.step = 1; render(); });
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const fd = new FormData(form);
    const info = {
      realName: fd.get('realName')?.trim(), nickname: fd.get('nickname')?.trim(), gender: fd.get('gender'), seeking: fd.get('seeking'),
      birthYear: Number(fd.get('birthYear')), district: fd.get('district'), jobType: fd.get('jobType'), busanConfirm: fd.get('busanConfirm') === 'on',
    };
    state.info = info;
    const missing = !info.realName ? '실명' : [...(info.nickname || '')].length < 2 ? '닉네임(2자 이상)' : !info.gender ? '성별' : !info.seeking ? '만나고 싶은 상대'
      : !info.birthYear ? '출생연도' : !info.district ? '활동 지역' : !info.jobType ? '대학생/직장인' : '';
    if (missing) return showErr(`${missing}을(를) 입력해 주세요.`);
    if (!info.busanConfirm) return showErr('부산에서 활동하는지 확인해 주세요.');
    state.step = 3;
    render();
  });
}

// ---------------------------------------------------------------- 3. 이메일 배지 (선택)
function stepEmail() {
  shell(`<h1>학교·회사 인증 <span class="badge badge-line v-middle">선택</span></h1>
    <p class="sub">학교나 회사 이메일로 인증하면 프로필에 인증 배지가 붙어요. 이메일 주소는 공개되지 않아요.</p>
    ${state.emailToken ? `<p class="verified-line mt-5">✓ ${esc(state.email)} 인증 완료</p>` : ''}
    <form class="form card-bare mt-6" data-form novalidate>
      <div class="form-row"><label for="email">학교·회사 이메일</label>
        <div class="inline-field"><input id="email" name="email" type="email" placeholder="name@pusan.ac.kr" value="${esc(state.email)}"><button class="btn btn-dark btn-sm" type="button" data-send>인증번호 받기</button></div></div>
      <div data-code-area hidden><div class="form-row"><label for="code">인증번호</label><div class="inline-field"><input id="code" name="code" inputmode="numeric" maxlength="6"><button class="btn btn-primary btn-sm" type="button" data-verify>확인</button></div></div><div data-demo></div></div>
      ${errBox()}
      <div class="row mt-6"><button class="btn btn-ghost" type="button" data-back>이전</button><button class="btn btn-primary flex-1" type="button" data-next>${state.emailToken ? '다음' : '건너뛰고 다음'}</button></div>
    </form>`);
  const form = $('[data-form]', root);
  $('[data-back]', root).addEventListener('click', () => { state.step = 2; render(); });
  $('[data-next]', root).addEventListener('click', () => {
    // 가입 때 저장되는 주소는 인증을 마친 주소뿐이다. 입력칸이 그 주소와 다르면 그대로 넘어가지 않는다.
    // 이메일은 선택 항목이라, 인증을 마친 뒤 입력칸을 비웠으면 인증을 버리고 이메일 없이 넘어간다 (인증 토큰과 주소를 비운다).
    if (state.emailToken) {
      if (isBlankAddress(form.email.value)) { state.emailToken = ''; state.email = ''; } else {
        const notVerified = unverifiedAddressMessage('email', form.email.value, state.email);
        if (notVerified) return showErr(notVerified);
      }
    }
    state.step = 4;
    render();
  });
  $('[data-send]', root).addEventListener('click', async () => {
    if (form.dataset.busy) return;
    showErr('');
    // 이 요청의 주소를 지역 변수에 잡아 둔다. 응답이 왔을 때 입력칸에 보이는 주소가 다르면 그 응답은 버린다 (토큰·안내를 바꾸지 않는다).
    const requested = form.email.value.trim();
    const step = state.step;
    setBusy(form, true);
    try {
      const next = requested;
      if (next !== state.email) {
        // 다른 주소로 인증번호를 다시 받으면 앞서 받은 인증은 쓸 수 없다. 새 주소 인증을 마치지 않으면 이메일 없이 가입된다.
        state.emailToken = null;
        $('.verified-line', root)?.remove();
        $('[data-next]', root).textContent = '건너뛰고 다음';
      }
      state.email = next;
      const r = await api('/api/auth/request-code', { method: 'POST', body: { target: requested, purpose: 'email' } });
      if (isStaleResponse(requested, form.email.value.trim()) || stepChanged(step)) return;
      $('[data-code-area]', root).hidden = false;
      $('[data-demo]', root).innerHTML = r.demoCode ? `<div class="demo-code"><span class="dot-bada"></span><span>데모 인증번호</span><b>${esc(r.demoCode)}</b></div><p class="hint mt-2">실제 메일은 보내지 않습니다.</p>` : '<div class="notice-box">운영자에게 인증번호를 받아 주세요.</div>';
    } catch (err) { if (!isStaleResponse(requested, form.email.value.trim()) && !stepChanged(step)) showErr(err.message); } finally { setBusy(form, false); }
  });
  $('[data-verify]', root).addEventListener('click', async () => {
    if (form.dataset.busy) return;
    showErr('');
    // 인증번호를 받은 주소(state.email)와 입력칸의 주소가 같을 때만 확인한다.
    const notVerified = unverifiedAddressMessage('emailCode', form.email.value, state.email);
    if (notVerified) return showErr(notVerified);
    const target = state.email;
    const step = state.step;
    setBusy(form, true);
    try {
      const { token } = await api('/api/auth/verify-code', { method: 'POST', body: { target, purpose: 'email', code: form.code.value.trim() } });
      if (isStaleResponse(target, form.email.value.trim())) return; // 입력칸이 다른 주소를 보이고 있으면 이 인증은 쓰지 않는다
      state.emailToken = token;
      if (stepChanged(step)) return; // 다른 단계로 넘어간 뒤에 온 응답: 인증 결과만 기억하고 화면은 다시 그리지 않는다
      toast('이메일 인증을 마쳤어요.', 'ok');
      render();
    } catch (err) { if (!isStaleResponse(target, form.email.value.trim()) && !stepChanged(step)) showErr(err.message); } finally { setBusy(form, false); }
  });
}

// ---------------------------------------------------------------- 4. 비밀번호
function stepPassword() {
  shell(`<h1>비밀번호</h1><p class="sub">8자 이상으로 정해 주세요. 로그인할 때 휴대폰 번호와 함께 써요.</p>
    <form class="form card-bare mt-6" data-form novalidate>
      <div class="form-row"><label for="pw">비밀번호</label><input id="pw" name="pw" type="password" minlength="8" maxlength="64" autocomplete="new-password" required></div>
      <div class="form-row"><label for="pw2">비밀번호 확인</label><input id="pw2" name="pw2" type="password" autocomplete="new-password" required></div>
      ${errBox()}
      <div class="row mt-6"><button class="btn btn-ghost" type="button" data-back>이전</button><button class="btn btn-primary flex-1" type="submit">가입하고 바다 만나기</button></div>
    </form>`);
  const form = $('[data-form]', root);
  $('[data-back]', root).addEventListener('click', () => { state.step = 3; render(); });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    showErr('');
    if (form.pw.value.length < 8) return showErr('비밀번호는 8자 이상이어야 해요.');
    if (form.pw.value !== form.pw2.value) return showErr('비밀번호가 서로 달라요.');
    setBusy(form, true); // 요청 중에는 비밀번호 두 칸과 [이전]·제출 단추를 모두 잠근다 (다른 단계와 같은 잠금)
    let signedUp = false;
    try {
      await api('/api/auth/signup', { method: 'POST', body: { ...state.info, phoneToken: state.phoneToken, emailToken: state.emailToken || undefined, password: form.pw.value } });
      signedUp = true; // 가입이 끝났다: 페이지가 넘어가는 동안 단추를 다시 풀지 않는다 (한 번 더 누르면 phone_taken 으로 거절돼 첫 단계로 돌아간다)
      location.href = '/app/interview';
    } catch (err) {
      showErr(err.message);
      if (['invalid_token', 'phone_taken'].includes(err.code)) { state.step = 1; setTimeout(render, 1600); }
      if (['nickname_taken', 'invalid_birthYear', 'invalid_district'].includes(err.code)) { state.step = 2; setTimeout(render, 1600); }
    } finally { if (!signedUp) setBusy(form, false); }
  });
}

function render() {
  ({ 1: stepPhone, 2: stepInfo, 3: stepEmail, 4: stepPassword })[state.step]();
}

(async () => {
  try {
    const me = await api('/api/auth/me');
    if (me.user) { location.href = '/app'; return; }
    state.range = me.birthYearRange || state.range;
    state.verifyMode = me.verifyMode;
  } catch { /* 기본값 사용 */ }
  render();
})();
