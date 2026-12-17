// 설정 — 데모 모드, 데모 상대 수락률, 하루 관심 한도, 가입 출생연도 범위, 인증 방식, 연결 요금 네 칸 (최고관리자, 바로 반영)
import { api } from '../../common/api.js';
import { $, $$, esc, toast, confirmDialog } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { createInFlight, isConflictError, rereadAfterWrite } from '../../../../shared/edit-guard.js';
import { pickKeys, describeSettings, changedSettings, reconcileSaved, readSettingsForm } from '../../../../shared/settings-form.js';

export async function render(ctx) {
  const { main } = ctx;
  const { settings: s } = await api('/api/admin/settings');
  // 화면이 읽어 온 값. 저장할 때 이번에 보내는 키들의 값을 base 로 함께 보낸다 (그 사이 다른 최고관리자가 바꿨으면 서버가 409 settings_changed 로 거절한다).
  let base = { ...s };
  main.innerHTML = `<div class="page-head"><div><h1>설정</h1><p>저장하면 바로 반영되고 감사 로그에 남아요.</p></div></div>
    <form class="card" data-f style="max-width:720px"><div class="fb">
      <div class="fb-field"><span class="fb-label">데모 모드</span><label class="switch"><input type="checkbox" name="demo_mode"${s.demo_mode ? ' checked' : ''}><span></span></label>
        <p class="fb-help">켜면 회원이 [하루 넘기기]와 약속 전 [만났어요]를 쓸 수 있어요. 시연용이에요. 가입 화면에 인증번호가 보이는 것은 인증 방식이 '데모'일 때뿐이에요. 끄면 인증 방식이 '데모'여도 인증번호는 화면에 나가지 않고 '관리자 확인'처럼 [인증 코드 조회]에서만 보여요.</p></div>
      <div class="fb-field"><label for="ar">데모 상대 최소 수락률 (0~1)</label><input class="input input-narrow" id="ar" type="number" name="demo_accept_rate" min="0" max="1" step="0.1" value="${s.demo_accept_rate}"><p class="fb-help">데모 프로필이 수락할 최소 확률이에요. 1이면 항상 수락해요.</p></div>
      <div class="fb-field"><label for="il">하루 관심 표시 한도</label><input class="input input-narrow" id="il" type="number" name="interest_daily_limit" min="0" max="20" step="1" value="${s.interest_daily_limit}"></div>
      <div class="form-grid"><div class="fb-field"><label for="b1">가입 가능 출생연도 (부터)</label><input class="input" id="b1" type="number" name="birth_year_min" min="1950" max="2010" value="${s.birth_year_min}"></div>
        <div class="fb-field"><label for="b2">가입 가능 출생연도 (까지)</label><input class="input" id="b2" type="number" name="birth_year_max" min="1950" max="2010" value="${s.birth_year_max}"></div></div>
      <div class="fb-field"><label for="vm">인증 방식</label><select class="input" id="vm" name="verify_mode" style="max-width:320px">
        <option value="demo"${s.verify_mode === 'demo' ? ' selected' : ''}>데모 — 데모 모드일 때 화면 표시</option>
        <option value="admin"${s.verify_mode === 'admin' ? ' selected' : ''}>관리자 확인 — [인증 코드 조회]에서 운영자가 전달</option>
        <option value="sms"${s.verify_mode === 'sms' ? ' selected' : ''}>외부 SMS (아직 연결 안 됨)</option></select>
        <p class="fb-help">외부 SMS는 연동 전이라, 고르면 인증번호 요청이 거절돼 가입이 막혀요. 연동 방법은 docs/REFERENCE.md 를 보세요.</p></div>
      <div class="fb-field"><span class="fb-label">연결 요금 (모의 결제)</span><label class="switch"><input type="checkbox" name="connection_fee_enabled"${s.connection_fee_enabled ? ' checked' : ''}><span></span></label>
        <p class="fb-help">켜 둔 동안 생긴 매칭은 [연결하기]로 연결돼야 대화방이 열려요. 모의 결제라 실제 돈은 나가지 않아요. 끄면 연결 전인 대화방이 모두 요금 없이 열려요.</p></div>
      <div class="form-grid"><div class="fb-field"><label for="cfa">연결 요금 금액 (1인, 원)</label><input class="input" id="cfa" type="number" name="connection_fee_amount" min="0" max="100000" step="1" value="${esc(s.connection_fee_amount)}"></div>
        <div class="fb-field"><label for="cfc">무료 연결 횟수 (회원마다)</label><input class="input" id="cfc" type="number" name="connection_free_count" min="0" max="10" step="1" value="${esc(s.connection_free_count)}"></div></div>
      <div class="fb-field"><label for="cwd">연결을 기다리는 기간 (일)</label><input class="input input-narrow" id="cwd" type="number" name="connection_wait_days" min="1" max="14" step="1" value="${esc(s.connection_wait_days)}"></div>
      <div class="notice-box"><b>AI 바다 (Claude 연결)</b> — 서버의 <code>.env</code> 파일에 <code>ANTHROPIC_API_KEY</code>를 넣고 다시 시작하면 Claude 모드로 바뀌어요. 키는 이 화면에서 다루지 않아요.</div>
    </div><button class="btn btn-primary btn-sm mt-5" type="submit">${ICONS.check} 저장</button></form>`;
  const form = $('[data-f]', main);
  const gate = createInFlight();
  const setBusy = (on) => { $$('input, select, button', form).forEach((el) => { el.disabled = on || form.dataset.frozen === '1'; }); };
  // 서버의 값으로 칸을 다시 채운다 (저장이 409 로 거절된 뒤).
  function fillForm(values) {
    form.demo_mode.checked = Boolean(values.demo_mode);
    form.demo_accept_rate.value = values.demo_accept_rate;
    form.interest_daily_limit.value = values.interest_daily_limit;
    form.birth_year_min.value = values.birth_year_min;
    form.birth_year_max.value = values.birth_year_max;
    form.verify_mode.value = values.verify_mode;
    form.connection_fee_enabled.checked = Boolean(values.connection_fee_enabled);
    form.connection_fee_amount.value = values.connection_fee_amount;
    form.connection_free_count.value = values.connection_free_count;
    form.connection_wait_days.value = values.connection_wait_days;
  }
  // 거절된 저장에 적었던 값은 칸이 서버의 지금 값으로 바뀌어도 사라지지 않게 안내에 남긴다 (읽고 복사할 수 있다).
  function showRejected(lines) {
    $('[data-rejected]', main)?.remove();
    form.insertAdjacentHTML('afterbegin', `<div class="notice-box mb-4" data-rejected role="status"><b>저장되지 않은 값 (방금 적은 값)</b><ul class="mt-2">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></div>`);
  }
  // 서버의 지금 값을 읽지 못하면 화면은 옛 값이다 → 칸을 잠그고 안내를 남긴다.
  function freeze(message) {
    form.dataset.frozen = '1';
    if (!$('[data-conflict]', main)) $('.page-head', main).insertAdjacentHTML('afterend', `<div class="lock-banner lock-banner-accent" data-conflict>${ICONS.alert}<span>${esc(message)}</span></div>`);
    setBusy(false);
  }
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (form.dataset.frozen === '1' || gate.busy) return;
    const f = ev.target;
    // 칸에 적은 값 전부 (칸을 잠그기 전에 읽는다). 숫자 칸이 비었으면 0 이 아니라 '값 없음' 이다: 보내지 않고 어느 칸인지 알린다.
    const { values, missing } = readSettingsForm({
      demo_mode: f.demo_mode.checked, demo_accept_rate: f.demo_accept_rate.value, interest_daily_limit: f.interest_daily_limit.value,
      birth_year_min: f.birth_year_min.value, birth_year_max: f.birth_year_max.value, verify_mode: f.verify_mode.value,
      connection_fee_enabled: f.connection_fee_enabled.checked, connection_fee_amount: f.connection_fee_amount.value,
      connection_free_count: f.connection_free_count.value, connection_wait_days: f.connection_wait_days.value,
    });
    if (missing.length) { toast(`값을 적어 주세요: ${missing.join(', ')}`, 'danger', 5000); return; }
    // 내가 바꾼 칸만 보낸다: 고치지 않은 칸을 화면이 읽어 온 옛 값으로 채워 보내면 다른 최고관리자가 그 칸을 바꿨을 때 이유 없이 거절되거나 (서버가 맞추면) 되돌려진다.
    const changed = changedSettings(values, base);
    if (!Object.keys(changed).length) { toast('바뀐 칸이 없어요. 고친 뒤에 저장해 주세요.', 'info'); return; }
    // 보낼 본문과 기준값(base)은 단추를 누른 이 순간에 잡는다 (아래 확인창이 열려 있는 동안 바뀌지 않는다).
    const request = { method: 'PUT', body: { ...changed, base: pickKeys(base, Object.keys(changed)) } };
    if (!gate.tryStart()) return;
    try {
      // 연결 요금을 끄는 저장은 먼저 묻는다 (서버가 같은 저장에서 연결 전인 대화방을 모두 연다). 확인창은 gate 를 잡은 뒤라 열려 있는 동안 다른 저장이 시작되지 않는다.
      if (changed.connection_fee_enabled === false) {
        const ok = await confirmDialog({ title: '연결 요금을 끌까요?', message: '연결 요금을 끄면 기다리는 중이거나 닫힌 매칭의 대화방이 모두 요금 없이 열려요. 다시 켜도 이미 열린 대화방은 열린 채예요.', okLabel: '끄고 저장', danger: true });
        if (!ok || !ctx.isActive()) return;
      }
      setBusy(true);
      const r = await api('/api/admin/settings', request);
      if (!ctx.isActive()) return;
      // 기준값과 칸을 함께 서버의 지금 값으로 맞춘다 (요청 중에는 칸이 잠겨 있어 잃는 입력이 없다). 칸을 옛 값으로 두면 그 사이 다른 최고관리자가 바꾼 칸이 다음 저장 때 되돌려 저장된다.
      const rec = reconcileSaved(base, Object.keys(changed), r.settings);
      base = rec.base;
      fillForm(base);
      $('[data-rejected]', main)?.remove(); // 지난번 거절된 값 안내는 저장에 성공하면 더는 맞지 않다
      toast('설정을 저장했어요.', 'ok');
      if (rec.labels.length) toast(`다른 관리자가 바꾼 값이 반영됐어요: ${rec.labels.join(', ')}. 칸을 서버의 지금 값으로 바꿨어요.`, 'info', 7000);
    } catch (err) {
      if (!ctx.isActive()) return;
      toast(err.message, 'danger', 5000);
      if (isConflictError(err) || err.code === 'base_required') {
        // 그 사이 다른 곳에서 설정이 바뀌었다. 서버의 지금 값을 다시 읽어 칸을 그 값으로 그린다 (읽지 못하면 잠근다).
        // 칸을 바꾸기 전에 적었던 값(values)을 안내로 남긴다: 칸이 서버의 값으로 바뀌어도 적은 값은 사라지지 않는다.
        const rejected = describeSettings(values);
        showRejected(rejected);
        const fresh = await rereadAfterWrite(async () => {
          const g = await api('/api/admin/settings');
          if (!ctx.isActive()) return;
          base = { ...g.settings };
          fillForm(base);
        }, (msg) => { toast(msg, 'danger', 6000); freeze(msg); });
        if (fresh && ctx.isActive()) toast('그 사이 다른 곳에서 설정이 바뀌어 저장하지 않았어요. 칸을 서버의 지금 값으로 바꿨어요. 방금 적은 값은 위 안내에 남겨 뒀어요. 확인하고 다시 저장해 주세요.', 'info', 6000);
      }
    } finally { gate.end(); if (ctx.isActive()) setBusy(false); }
  });
}
