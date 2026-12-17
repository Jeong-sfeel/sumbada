// 인증 코드 조회 — '관리자 확인' 방식일 때 회원에게 전달할 인증번호 (5초마다 새로고침)
import { api } from '../../common/api.js';
import { $, esc } from '../../common/dom.js';
import { createLatestRead, isAccountChanged } from '../../../../shared/edit-guard.js';

export async function render(ctx) {
  const { main } = ctx;
  main.innerHTML = `<div class="page-head"><div><h1>인증 코드 조회</h1><p>실제 문자 발송이 없는 동안 쓰는 화면이에요. 본인 확인 후 코드를 전달해 주세요.</p></div></div><p class="error-text" data-read-error role="alert" hidden></p><div data-body></div>`;
  // 읽기는 가장 나중에 보낸 요청의 응답만 그린다 (늦게 온 옛 응답이 지금 조건의 목록을 덮지 못하게, 늦은 옛 요청의 오류도 알리지 않는다).
  const readLatest = createLatestRead();
  async function load() {
    const got = await readLatest(() => api('/api/admin/verification-codes'));
    if (got.stale) return;
    const r = got.value;
    $('[data-read-error]', main).hidden = true;
    const modeNote = r.mode === 'admin'
      ? '<div class="notice-box notice-box-ok mb-4">지금은 <b>관리자 확인</b> 방식이에요. 회원 화면에는 코드가 보이지 않아요.</div>'
      : `<div class="notice-box notice-box-warn mb-4">지금은 <b>${r.mode === 'demo' ? '데모' : '외부 SMS'}</b> 방식이라 이 화면에 코드가 쌓이지 않아요. [설정]에서 인증 방식을 '관리자 확인'으로 바꾸면 여기에 보여요.</div>`;
    $('[data-body]', main).innerHTML = modeNote + (r.items.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>종류</th><th>대상</th><th>코드</th><th>남은 시간</th></tr></thead><tbody>
      ${r.items.map((c) => `<tr><td>${c.purpose === 'phone' ? '휴대폰' : '이메일'}</td><td class="num">${esc(c.target)}</td><td><b class="num code-digits">${esc(c.code)}</b></td><td>${Math.max(0, Math.ceil((c.expiresAt - Date.now()) / 60000))}분</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty"><p class="empty-desc">대기 중인 인증 코드가 없어요.</p></div>');
  }
  // 5초마다 읽는다. 읽지 못하는 동안에는 표에 옛 코드가 남아 있으니 그렇다고 알린다 (오류를 버리지 않는다). 다시 읽히면 안내가 사라진다.
  const showReadError = (err) => {
    if (!ctx.isActive()) return;
    if (isAccountChanged(err)) return; // 계정이 바뀌어 잠긴 화면: 잠금 안내 위에 읽기 오류를 더 띄우지 않는다
    const note = $('[data-read-error]', main);
    note.textContent = `지금 목록을 읽지 못하고 있어요. 아래 코드는 마지막으로 읽은 것이에요. (${err.message})`;
    note.hidden = false;
  };
  await load();
  const t = setInterval(() => load().catch((err) => showReadError(err)), 5000);
  ctx.setCleanup(() => clearInterval(t));
}
