// 관리자 로그인
import { api } from '../common/api.js';
import { $, esc } from '../common/dom.js';
import { createFormLock } from '../../../shared/edit-guard.js';

const root = document.getElementById('root');
root.innerHTML = `<div class="admin-login"><div class="auth-card">
  <a class="brand" href="/"><img src="/assets/brand/logo-128.png" alt="" width="40" height="40"><span class="brand-name">썸바다 관리자</span></a>
  <h1>관리자 로그인</h1>
  <p class="sub">처음 로그인하면 비밀번호를 바꾸게 돼요. 초기 비밀번호는 서버를 만든 사람이 정해 두었어요.</p>
  <form class="form card-bare mt-6" data-form novalidate>
    <div class="form-row"><label for="u">아이디</label><input id="u" type="text" name="username" autocomplete="username" required></div>
    <div class="form-row"><label for="p">비밀번호</label><input id="p" type="password" name="password" autocomplete="current-password" required></div>
    <p class="error-text" data-err role="alert"></p>
    <button class="btn btn-dark btn-block mt-3" type="submit">로그인</button>
  </form>
  <p class="auth-foot"><a href="/">← 홈페이지로</a></p>
</div></div>`;

const loginForm = $('[data-form]', root);
const lock = createFormLock(loginForm); // 요청을 보내는 동안 두 입력칸과 단추를 모두 잠근다
loginForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = ev.target;
  if (lock.busy) return;
  $('[data-err]', root).textContent = '';
  const body = { username: f.username.value.trim(), password: f.password.value }; // 잠그기 전에 읽는다
  lock.setBusy(true);
  try {
    await api('/api/admin/auth/login', { method: 'POST', body });
    location.href = '/admin'; // 성공하면 화면이 넘어가므로 칸은 풀지 않는다
  } catch (err) {
    $('[data-err]', root).innerHTML = esc(err.message);
    lock.setBusy(false);
  }
});
