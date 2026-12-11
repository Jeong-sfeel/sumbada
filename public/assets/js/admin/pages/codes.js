// 인증 코드 조회 — '관리자 확인' 방식일 때 회원에게 전달할 인증번호 (5초마다 새로고침)
import { api } from '../../common/api.js';
import { $, esc } from '../../common/dom.js';

export async function render(ctx) {
  const { main } = ctx;
  main.innerHTML = `<div class="page-head"><div><h1>인증 코드 조회</h1><p>실제 문자 발송이 없는 동안 쓰는 화면이에요. 본인 확인 후 코드를 전달해 주세요.</p></div></div><div data-body></div>`;
  async function load() {
    const r = await api('/api/admin/verification-codes');
    const modeNote = r.mode === 'admin'
      ? '<div class="notice-box notice-box-ok mb-4">지금은 <b>관리자 확인</b> 방식이에요. 회원 화면에는 코드가 보이지 않아요.</div>'
      : `<div class="notice-box notice-box-warn mb-4">지금은 <b>${r.mode === 'demo' ? '데모' : '외부 SMS'}</b> 방식이라 이 화면에 코드가 쌓이지 않아요. [설정]에서 인증 방식을 '관리자 확인'으로 바꾸면 여기에 보여요.</div>`;
    $('[data-body]', main).innerHTML = modeNote + (r.items.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>종류</th><th>대상</th><th>코드</th><th>남은 시간</th></tr></thead><tbody>
      ${r.items.map((c) => `<tr><td>${c.purpose === 'phone' ? '휴대폰' : '이메일'}</td><td class="num">${esc(c.target)}</td><td><b class="num code-digits">${esc(c.code)}</b></td><td>${Math.max(0, Math.ceil((c.expiresAt - Date.now()) / 60000))}분</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty"><p class="empty-desc">대기 중인 인증 코드가 없어요.</p></div>');
  }
  await load();
  const t = setInterval(() => load().catch(() => {}), 5000);
  ctx.setCleanup(() => clearInterval(t));
}
