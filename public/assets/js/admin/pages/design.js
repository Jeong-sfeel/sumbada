// 디자인 — 색 5가지(대비 경고), 글꼴, 기본 글자 크기, 로고·파비콘. 색·글꼴·글자 크기는 미리보기에 바로 반영, 로고는 저장한 뒤 미리보기에, 파비콘은 승인·게시 뒤 브라우저 탭에 보인다.
import { api } from '../../common/api.js';
import { $, $$, esc, toast } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { pickMedia } from '../form-builder.js';
import { applyTheme } from '../../common/theme.js';
import { FONT_OPTIONS } from '../../../../shared/sections.js';
import { createEditCounter, saveOutcome, isConflictError, SAVE_CONFLICT_MESSAGE } from '../../../../shared/edit-guard.js';
import { themeContrast, THEME_RULES, isHexColor, DEFAULT_THEME } from '../../../../shared/theme.js';

export async function render(ctx) {
  const { main } = ctx;
  const data = await api('/api/admin/content');
  const doc = structuredClone(data.draft.doc);
  const s = doc.settings;
  const locked = data.draft.status === 'pending';
  let saving = false; // 저장 응답을 기다리는 중
  const edits = createEditCounter(); // 편집한 횟수 (저장 중에 고쳤는지 알기 위해)
  const markEdited = () => { edits.bump(); ctx.setDirty(true); };

  main.innerHTML = `<div class="page-head"><div><h1>디자인</h1><p>색과 글꼴을 바꾸면 오른쪽 미리보기에 바로 보여요. 저장 후 승인을 받으면 홈페이지에 반영돼요.</p></div>
      <div class="page-actions"><button class="btn btn-ghost btn-sm" type="button" data-reset ${locked ? 'disabled' : ''}>기본 색으로</button><button class="btn btn-primary btn-sm" type="button" data-save ${locked ? 'disabled' : ''}>${ICONS.check} 초안 저장</button></div></div>
    ${locked ? '<div class="lock-banner">승인 대기 중이라 수정할 수 없어요.</div>' : ''}
    <div class="editor editor-design">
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
  const setSaving = (on) => { saving = on; $('[data-save]', main).disabled = on || locked || conflicted; };
  // 저장이 409 로 거절됐다 (그 사이 초안이 바뀌었거나 승인 요청이 올라왔다). 서버의 내용으로 다시 그리면 고치던 내용이 사라지고, 기준값(updatedAt)만 새로 받으면 다음 저장이 남의 변경을 덮어쓴다.
  // 그래서 고치던 내용은 그대로 두고 모든 칸·버튼을 잠근 채 띠로 알린다. 새로 고치면 서버의 내용이 보인다.
  let conflicted = false;
  function freezeForConflict() {
    conflicted = true;
    if (!$('[data-conflict]', main)) $('.page-head', main).insertAdjacentHTML('afterend', `<div class="lock-banner lock-banner-accent" data-conflict>${ICONS.alert}<span>${esc(SAVE_CONFLICT_MESSAGE)}</span></div>`);
    // 글자·날짜 칸은 읽기 전용 (옮겨 적을 수 있게 읽고 복사할 수 있어야 한다), 나머지는 사용 못 하게 한다.
    $$('input, select, button, textarea', main).forEach((el) => { if (el.matches('textarea, input[type=text], input[type=date]')) el.readOnly = true; else el.disabled = true; });
  }

  function live() {
    // 미리보기 문서에 색·글자 크기(CSS 변수)와 글꼴 링크를 넣는다 (글꼴은 그 글꼴의 CSS 주소로 링크를 바꾼다). 문서가 아직 안 읽혔거나 읽을 수 없으면 건너뛴다 (아래 대비 표시는 계속 한다).
    try {
      const doc2 = frame.contentDocument;
      if (doc2?.documentElement) applyTheme(s, doc2.documentElement);
    } catch { /* 미리보기 문서를 읽을 수 없음 */ }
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
  const changed = () => { markEdited(); live(); };

  main.addEventListener('input', (ev) => {
    const c = ev.target.closest('[data-color]');
    if (c) { s.theme[c.dataset.color] = c.value.toUpperCase(); $(`[data-hex="${c.dataset.color}"]`, main).value = c.value.toUpperCase(); changed(); }
    const hx = ev.target.closest('[data-hex]');
    if (hx) { s.theme[hx.dataset.hex] = hx.value.trim(); if (isHexColor(hx.value.trim())) $(`[data-color="${hx.dataset.hex}"]`, main).value = hx.value.trim(); changed(); }
    if (ev.target.matches('[data-logo]')) { s.logo = ev.target.value; $('[data-logo-thumb]', main).src = ev.target.value || '/assets/brand/logo-128.png'; markEdited(); }
    if (ev.target.matches('[data-favicon]')) { s.favicon = ev.target.value; markEdited(); }
  });
  main.addEventListener('change', (ev) => {
    if (ev.target.matches('[data-font]')) { s.font.family = ev.target.value; changed(); }
    if (ev.target.matches('[data-size]')) { s.font.baseSize = Number(ev.target.value); changed(); }
  });
  main.addEventListener('click', async (ev) => {
    const p = ev.target.closest('[data-pick]');
    if (p) {
      const url = await pickMedia();
      if (url) { s[p.dataset.pick] = url; $(`[data-${p.dataset.pick}]`, main).value = url; if (p.dataset.pick === 'logo') $('[data-logo-thumb]', main).src = url; markEdited(); }
    }
    if (ev.target.closest('[data-reset]')) {
      Object.assign(s.theme, DEFAULT_THEME);
      for (const c of THEME_RULES) { $(`[data-color="${c.key}"]`, main).value = s.theme[c.key]; $(`[data-hex="${c.key}"]`, main).value = s.theme[c.key]; }
      changed();
    }
    if (ev.target.closest('[data-save]')) {
      if (saving || conflicted) return;
      const bad = THEME_RULES.find((c) => !isHexColor(s.theme[c.key]));
      if (bad) { toast(`${bad.label}은(는) #RRGGBB 형식이어야 해요.`, 'danger'); return; }
      setSaving(true);
      const sentEdits = edits.count;
      try {
        // 화면을 열 때 받은 초안(data)을 바탕으로 저장하고, 그때의 updatedAt 을 함께 보낸다 (그 사이 다른 관리자가 바꿨으면 서버가 409 로 막는다).
        const r = await api('/api/admin/content/draft', { method: 'PUT', body: { doc: { ...data.draft.doc, settings: s }, baseUpdatedAt: data.draft.updatedAt } });
        data.draft.doc = r.doc;
        data.draft.updatedAt = r.updatedAt; // 저장하는 동안 고쳤어도 새 updatedAt 은 받아 둔다 (다음 저장이 충돌로 막히지 않게)
        const outcome = saveOutcome(sentEdits, edits.count);
        // 저장하는 동안 고친 내용이 있으면 '저장 안 한 변경' 표시를 그대로 둔다
        if (outcome.redraw) ctx.setDirty(false);
        toast(outcome.redraw ? '디자인을 초안에 저장했어요. 승인을 받으면 홈페이지에 반영돼요.' : '디자인을 초안에 저장했어요. 저장하는 동안 고친 내용은 아직 저장 전이에요. 다시 [초안 저장]을 눌러 주세요.', 'ok', outcome.redraw ? 3200 : 5000);
        frame.src = `/?preview=draft&t=${Date.now()}`;
        ctx.refreshStatus();
      } catch (err) { toast(err.message, 'danger', 5000); if (isConflictError(err) && ctx.isActive()) freezeForConflict(); } finally { setSaving(false); }
    }
  });
  live();
}
