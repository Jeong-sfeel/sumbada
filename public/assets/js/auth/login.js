// 로그인 — 휴대폰 번호 + 비밀번호
import { api } from '../common/api.js';
import { $, esc } from '../common/dom.js';
import { createInFlight } from '../../../shared/edit-guard.js';
import { safeNextPath } from '../../../shared/safe-next.js';

const root = document.getElementById('root');
// 로그인 뒤 돌아갈 주소: 같은 사이트 안의 경로만 쓴다 ('/\\other.example' 처럼 브라우저가 다른 사이트로 읽는 값은 기본 주소로).
const next = safeNextPath(new URLSearchParams(location.search).get('next'), location.origin);

root.innerHTML = `<div class="auth-page">
  <div class="auth-top"><a class="brand" href="/"><img src="/assets/brand/logo-128.png" alt="" width="40" height="40"><span class="brand-name">썸바다</span></a><a class="link-btn" href="/signup">가입하기</a></div>
  <div class="auth-wrap"><div class="auth-card">
    <p class="kicker">WELCOME BACK</p>
    <h1>다시 만나서 반가워요</h1>
    <p class="sub">바다가 오늘의 한 명을 준비해 뒀어요.</p>
    <form class="form card-bare mt-6" data-form novalidate>
      <div class="form-row"><label for="phone">휴대폰 번호</label><input id="phone" name="phone" type="tel" inputmode="numeric" autocomplete="tel" placeholder="010-0000-0000" required></div>
      <div class="form-row"><label for="pw">비밀번호</label><input id="pw" name="pw" type="password" autocomplete="current-password" required></div>
      <p class="error-text" data-err role="alert"></p>
      <button class="btn btn-primary btn-block mt-3" type="submit">로그인</button>
    </form>
    <p class="auth-foot">처음이에요? <a href="/signup">바다와 시작하기</a></p>
  </div></div></div>`;

const form = $('[data-form]', root);
const gate = createInFlight(); // 로그인 요청은 한 번에 하나만 보낸다
const submitBtn = $('button[type=submit]', form);
form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!gate.tryStart()) return;
  form.phone.readOnly = true; form.pw.readOnly = true; submitBtn.disabled = true; // 요청 중에는 이 폼의 모든 칸을 잠근다 (읽기 전용: 적은 값은 그대로 보인다)
  const err = $('[data-err]', root);
  err.textContent = '';
  try {
    await api('/api/auth/login', { method: 'POST', body: { phone: form.phone.value, password: form.pw.value } });
    location.href = next; // 이동하는 동안에도 잠긴 채 둔다
  } catch (e) {
    err.innerHTML = esc(e.message);
    form.phone.readOnly = false; form.pw.readOnly = false; submitBtn.disabled = false; // 적은 값은 지우지 않고 다시 시도할 수 있게 푼다
    gate.end();
  }
});
api('/api/auth/me').then((me) => { if (me.user) location.href = next; }).catch(() => {});
