// 로그인 — 휴대폰 번호 + 비밀번호
import { api } from '../common/api.js';
import { $, esc } from '../common/dom.js';

const root = document.getElementById('root');
const next = (() => {
  const n = new URLSearchParams(location.search).get('next') || '/app';
  return n.startsWith('/') && !n.startsWith('//') ? n : '/app';
})();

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
form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const err = $('[data-err]', root);
  err.textContent = '';
  try {
    await api('/api/auth/login', { method: 'POST', body: { phone: form.phone.value, password: form.pw.value } });
    location.href = next;
  } catch (e) {
    err.innerHTML = esc(e.message);
  }
});
api('/api/auth/me').then((me) => { if (me.user) location.href = next; }).catch(() => {});
