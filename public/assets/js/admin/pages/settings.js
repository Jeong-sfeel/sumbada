// 설정 — 데모 모드, 데모 상대 수락률, 하루 관심 한도, 가입 출생연도 범위, 인증 방식 (최고관리자, 바로 반영)
import { api } from '../../common/api.js';
import { $, toast } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';

export async function render(ctx) {
  const { main } = ctx;
  const { settings: s } = await api('/api/admin/settings');
  main.innerHTML = `<div class="page-head"><div><h1>설정</h1><p>저장하면 바로 반영되고 감사 로그에 남아요.</p></div></div>
    <form class="card" data-f style="max-width:720px"><div class="fb">
      <div class="fb-field"><span class="fb-label">데모 모드</span><label class="switch"><input type="checkbox" name="demo_mode"${s.demo_mode ? ' checked' : ''}><span></span></label>
        <p class="fb-help">켜면 회원이 [하루 넘기기]와 약속 전 [만났어요]를 쓸 수 있어요. 시연용이에요. 가입 화면에 인증번호가 보이는 것은 인증 방식이 '데모'일 때뿐이에요. 끄면 인증번호는 화면에 나가지 않고, 인증 방식이 '관리자 확인'이면 [인증 코드 조회]에서 보여요.</p></div>
      <div class="fb-field"><label for="ar">데모 상대 최소 수락률 (0~1)</label><input class="input input-narrow" id="ar" type="number" name="demo_accept_rate" min="0" max="1" step="0.1" value="${s.demo_accept_rate}"><p class="fb-help">데모 프로필이 수락할 최소 확률이에요. 1이면 항상 수락해요.</p></div>
      <div class="fb-field"><label for="il">하루 관심 표시 한도</label><input class="input input-narrow" id="il" type="number" name="interest_daily_limit" min="0" max="20" step="1" value="${s.interest_daily_limit}"></div>
      <div class="form-grid"><div class="fb-field"><label for="b1">가입 가능 출생연도 (부터)</label><input class="input" id="b1" type="number" name="birth_year_min" min="1950" max="2010" value="${s.birth_year_min}"></div>
        <div class="fb-field"><label for="b2">가입 가능 출생연도 (까지)</label><input class="input" id="b2" type="number" name="birth_year_max" min="1950" max="2010" value="${s.birth_year_max}"></div></div>
      <div class="fb-field"><label for="vm">인증 방식</label><select class="input" id="vm" name="verify_mode" style="max-width:320px">
        <option value="demo"${s.verify_mode === 'demo' ? ' selected' : ''}>데모 — 화면에 인증번호 표시</option>
        <option value="admin"${s.verify_mode === 'admin' ? ' selected' : ''}>관리자 확인 — [인증 코드 조회]에서 운영자가 전달</option>
        <option value="sms"${s.verify_mode === 'sms' ? ' selected' : ''}>외부 SMS (아직 연결 안 됨)</option></select>
        <p class="fb-help">외부 SMS는 연동 전이라, 고르면 코드가 어디에도 보이지 않아 가입이 막혀요. 연동 방법은 docs/REFERENCE.md 를 보세요.</p></div>
      <div class="notice-box"><b>AI 바다 (Claude 연결)</b> — 서버의 <code>.env</code> 파일에 <code>ANTHROPIC_API_KEY</code>를 넣고 다시 시작하면 Claude 모드로 바뀌어요. 키는 이 화면에서 다루지 않아요.</div>
    </div><button class="btn btn-primary btn-sm mt-5" type="submit">${ICONS.check} 저장</button></form>`;
  $('[data-f]', main).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const body = {
      demo_mode: f.demo_mode.checked, demo_accept_rate: Number(f.demo_accept_rate.value), interest_daily_limit: Number(f.interest_daily_limit.value),
      birth_year_min: Number(f.birth_year_min.value), birth_year_max: Number(f.birth_year_max.value), verify_mode: f.verify_mode.value,
    };
    try { await api('/api/admin/settings', { method: 'PUT', body }); toast('설정을 저장했어요.', 'ok'); } catch (err) { toast(err.message, 'danger'); }
  });
}
