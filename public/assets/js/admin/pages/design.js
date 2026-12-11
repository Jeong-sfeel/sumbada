// 디자인 — 색 5가지(대비 경고), 글꼴, 기본 글자 크기, 로고·파비콘. 미리보기에 바로 반영.
import { api } from '../../common/api.js';
import { $, $$, esc, toast } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { pickMedia } from '../form-builder.js';
import { FONT_OPTIONS } from '../../../../shared/sections.js';
import { themeVars, themeContrast, THEME_RULES, isHexColor, DEFAULT_THEME } from '../../../../shared/theme.js';

export async function render(ctx) {
  const { main } = ctx;
  const data = await api('/api/admin/content');
  const doc = structuredClone(data.draft.doc);
  const s = doc.settings;
  const locked = data.draft.status === 'pending';

  main.innerHTML = `<div class="page-head"><div><h1>디자인</h1><p>색과 글꼴을 바꾸면 오른쪽 미리보기에 바로 보여요. 저장 후 승인을 받으면 홈페이지에 반영돼요.</p></div>
      <div class="page-actions"><button class="btn btn-ghost btn-sm" type="button" data-reset ${locked ? 'disabled' : ''}>기본 색으로</button><button class="btn btn-primary btn-sm" type="button" data-save ${locked ? 'disabled' : ''}>${ICONS.check} 초안 저장</button></div></div>
    ${locked ? '<div class="lock-banner">승인 대기 중이라 수정할 수 없어요.</div>' : ''}
    <div class="editor" style="grid-template-columns:minmax(0,1fr) minmax(0,1.3fr)">
      <div class="card card-flat"><div class="fb">
        ${THEME_RULES.map((c) =>`<div class="fb-field"><span class="fb-label">${c.label}</span><div class="color-row"><input type="color" data-color="${c.key}" value="${esc(s.theme[c.key])}" aria-label="${c.label} 고르기"><input class="input" type="text" data-hex="${c.key}" value="${esc(s.theme[c.key])}" maxlength="7" aria-label="${c.label} 값"><span class="contrast" data-contrast="${c.key}"></span></div><p class="fb-help">${c.help}</p></div>`).join('')}
        <div class="fb-field"><label for="font">글꼴</label><select class="input" id="font" data-font>${FONT_OPTIONS.map((f) => `<option value="${esc(f.family)}"${f.family === s.font.family ? ' selected' : ''}>${esc(f.label)}</option>`).join('')}</select></div>
        <div class="fb-field"><label for="size">기본 글자 크기</label><select class="input" id="size" data-size>${[15, 16, 17].map((n) => `<option${n === s.font.baseSize ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
        <div class="fb-field"><span class="fb-label">로고</span><div class="fb-row"><img class="fb-thumb" style="object-fit:contain" src="${esc(s.logo || '/assets/brand/logo-128.png')}" alt="" data-logo-thumb><input class="input" type="text" data-logo value="${esc(s.logo)}"><button class="btn btn-ghost btn-xs" type="button" data-pick="logo">고르기</button></div><p class="fb-help">투명 배경 PNG 권장. 기본값: /assets/brand/logo-128.png</p></div>
        <div class="fb-field"><span class="fb-label">파비콘 (브라우저 탭 아이콘)</span><div class="fb-row"><input class="input" type="text" data-favicon value="${esc(s.favicon)}"><button class="btn btn-ghost btn-xs" type="button" data-pick="favicon">고르기</button></div></div>
      </div></div>
      <div class="preview-col"><div class="preview-head"><span>미리보기</span><a class="btn btn-ghost btn-xs" href="/?preview=draft" target="_blank" rel="noopener">새 탭</a></div><iframe class="preview-frame" data-frame title="미리보기" src="/?preview=draft"></iframe></div>
    </div>`;
  if (locked) $$('input,select,button[data-pick]', main).forEach((el) => { el.disabled = true; });
  const frame = $('[data-frame]', main);

  function live() {
    const doc2 = frame.contentDocument;
    if (doc2?.documentElement) for (const [k, v] of Object.entries(themeVars(s))) doc2.documentElement.style.setProperty(k, v);
    const checks = themeContrast(s.theme);
    for (const c of THEME_RULES) {
      const el = $(`[data-contrast="${c.key}"]`, main);
      const r = checks[c.key];
      if (!isHexColor(s.theme[c.key])) { el.className = 'contrast contrast-danger'; el.textContent = '#RRGGBB 형식'; continue; }
      el.className = `contrast ${r.ok ? 'contrast-ok' : 'contrast-danger'}`;
      el.textContent = r.valid ? `대비 ${r.ratio.toFixed(1)}:1 ${r.ok ? '좋아요' : '낮아요'}` : '다른 색 형식을 확인하세요';
    }
  }
  frame.addEventListener('load', live);
  const changed = () => { ctx.setDirty(true); live(); };

  main.addEventListener('input', (ev) => {
    const c = ev.target.closest('[data-color]');
    if (c) { s.theme[c.dataset.color] = c.value.toUpperCase(); $(`[data-hex="${c.dataset.color}"]`, main).value = c.value.toUpperCase(); changed(); }
    const hx = ev.target.closest('[data-hex]');
    if (hx) { s.theme[hx.dataset.hex] = hx.value.trim(); if (isHexColor(hx.value.trim())) $(`[data-color="${hx.dataset.hex}"]`, main).value = hx.value.trim(); changed(); }
    if (ev.target.matches('[data-logo]')) { s.logo = ev.target.value; $('[data-logo-thumb]', main).src = ev.target.value || '/assets/brand/logo-128.png'; ctx.setDirty(true); }
    if (ev.target.matches('[data-favicon]')) { s.favicon = ev.target.value; ctx.setDirty(true); }
  });
  main.addEventListener('change', (ev) => {
    if (ev.target.matches('[data-font]')) { s.font.family = ev.target.value; changed(); }
    if (ev.target.matches('[data-size]')) { s.font.baseSize = Number(ev.target.value); changed(); }
  });
  main.addEventListener('click', async (ev) => {
    const p = ev.target.closest('[data-pick]');
    if (p) {
      const url = await pickMedia();
      if (url) { s[p.dataset.pick] = url; $(`[data-${p.dataset.pick}]`, main).value = url; if (p.dataset.pick === 'logo') $('[data-logo-thumb]', main).src = url; ctx.setDirty(true); }
    }
    if (ev.target.closest('[data-reset]')) {
      Object.assign(s.theme, DEFAULT_THEME);
      for (const c of COLORS) { $(`[data-color="${c.key}"]`, main).value = s.theme[c.key]; $(`[data-hex="${c.key}"]`, main).value = s.theme[c.key]; }
      changed();
    }
    if (ev.target.closest('[data-save]')) {
      const bad = COLORS.find((c) => !isHexColor(s.theme[c.key]));
      if (bad) { toast(`${bad.label}은(는) #RRGGBB 형식이어야 해요.`, 'danger'); return; }
      try {
        const fresh = await api('/api/admin/content');
        await api('/api/admin/content/draft', { method: 'PUT', body: { doc: { ...fresh.draft.doc, settings: s } } });
        ctx.setDirty(false);
        toast('디자인을 초안에 저장했어요. 승인을 받으면 홈페이지에 반영돼요.', 'ok');
        frame.src = `/?preview=draft&t=${Date.now()}`;
        ctx.refreshStatus();
      } catch (err) { toast(err.message, 'danger', 5000); }
    }
  });
  live();
}
