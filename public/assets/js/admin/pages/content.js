// 홈페이지 편집 — 섹션 목록(드래그·▲▼·표시 스위치·추가·삭제) + 라벨 붙은 입력 폼 + 실시간 미리보기
import { api } from '../../common/api.js';
import { $, esc, toast, confirmDialog } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { buildForm, enableDrag, move } from '../form-builder.js';
import { SECTION_TYPES, emptySectionData } from '../../../../shared/sections.js';

const BASIC = '__basic';
const BASIC_FIELDS = {
  settings: [
    { key: 'siteName', label: '사이트 이름', kind: 'text', max: 30 },
    { key: 'tagline', label: '한 줄 소개 (브라우저 탭 제목에 쓰여요)', kind: 'text', max: 80 },
    { key: 'description', label: '검색엔진용 설명', kind: 'textarea', max: 200 },
  ],
  footer: [
    { key: 'about', label: '바닥글 소개 문장', kind: 'text', max: 200 },
    { key: 'links', label: '바닥글 링크', kind: 'list', maxItems: 8, itemFields: [{ key: 'label', label: '글자', kind: 'text', max: 20 }, { key: 'href', label: '주소', kind: 'link' }] },
    { key: 'copyright', label: '저작권 표시', kind: 'text', max: 100 },
    { key: 'credit', label: '만든 곳 표시', kind: 'text', max: 40 },
  ],
  floatCta: [
    { key: 'label', label: '떠 있는 버튼 글자', kind: 'text', max: 20 },
    { key: 'href', label: '떠 있는 버튼 링크', kind: 'link' },
    { key: 'visible', label: '떠 있는 버튼 보이기', kind: 'toggle' },
  ],
};

export async function render(ctx) {
  const { main, adm } = ctx;
  let data = await api('/api/admin/content');
  let doc = structuredClone(data.draft.doc);
  let selected = doc.sections[1]?.id || BASIC;
  let dirty = false;
  const locked = () => data.draft.status === 'pending';

  main.innerHTML = `<div class="page-head"><div><h1>홈페이지 편집</h1><p>섹션을 고르고 오른쪽 칸을 고치면 돼요. 저장한 내용은 승인을 받아야 홈페이지에 나가요.</p></div></div>
    <div data-lock></div>
    <div class="editor-bar"><button class="btn btn-primary btn-sm" type="button" data-save>${ICONS.check} 초안 저장</button><span class="dirty" data-dirty hidden>저장하지 않은 변경이 있어요</span><span class="spacer flex-1"></span><a class="btn btn-ghost btn-xs" href="/admin/approvals">게시 승인으로 →</a></div>
    <div class="editor">
      <div class="editor-col"><div class="card card-flat" style="padding:16px"><p class="fb-label mb-3">섹션 (끌어서 순서 바꾸기)</p><ul class="sec-list" data-list></ul>
        <div class="fb-row mt-3"><select class="input input-sm" data-new-type>${Object.entries(SECTION_TYPES).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}</select><button class="btn btn-ghost btn-xs" type="button" data-add>${ICONS.plus} 추가</button></div></div></div>
      <div class="editor-col"><div class="card card-flat" style="padding:20px" data-form-wrap></div></div>
      <div class="editor-col preview-col"><div class="preview-head"><span>미리보기 (저장된 초안)</span><span><button class="btn btn-ghost btn-xs" type="button" data-reload>새로고침</button> <a class="btn btn-ghost btn-xs" href="/?preview=draft" target="_blank" rel="noopener">새 탭</a></span></div>
        <iframe class="preview-frame" data-frame title="홈페이지 미리보기" src="/?preview=draft"></iframe></div>
    </div>`;

  const setDirty = (v) => { dirty = v; ctx.setDirty(v); $('[data-dirty]', main).hidden = !v; };
  const frame = $('[data-frame]', main);
  const reloadPreview = () => {
    const y = frame.contentWindow?.scrollY || 0;
    frame.src = `/?preview=draft&t=${Date.now()}${selected !== BASIC ? `#${selected}` : ''}`;
    frame.onload = () => { if (!selected || selected === BASIC) frame.contentWindow.scrollTo(0, y); };
  };

  function drawLock() {
    const box = $('[data-lock]', main);
    if (locked()) {
      const canCancel = adm.can('content.publish') || data.draft.requestedBy === adm.admin.id;
      box.innerHTML = `<div class="lock-banner">${ICONS.alert}<span><b>승인 대기 중</b> — ${esc(data.draft.requestedByName || '')}님이 승인을 요청해서 지금은 수정할 수 없어요. 요청을 취소하면 다시 수정할 수 있어요.</span>${canCancel ? '<button class="btn btn-ghost btn-xs" type="button" data-cancel>요청 취소</button>' : ''}</div>`;
    } else if (data.draft.status === 'rejected') {
      box.innerHTML = `<div class="lock-banner lock-banner-accent">${ICONS.alert}<span><b>반려됨</b> — ${esc(data.draft.reviewComment || '')}</span></div>`;
    } else box.innerHTML = '';
    $('[data-save]', main).disabled = locked();
  }

  function drawList() {
    const list = $('[data-list]', main);
    const basic = `<li class="sec-item${selected === BASIC ? ' is-on' : ''}" data-select="${BASIC}"><span class="grip">${ICONS.settings}</span><span class="sec-name">기본 정보·바닥글<small>사이트 이름, 바닥글, 떠 있는 버튼</small></span><span></span></li>`;
    list.innerHTML = basic + doc.sections.map((s, i) => `<li class="sec-item${s.id === selected ? ' is-on' : ''}${s.visible === false ? ' is-hidden' : ''}" data-idx="${i}" data-select="${esc(s.id)}" draggable="${!locked()}">
      <span class="grip" aria-hidden="true">${ICONS.grip}</span>
      <span class="sec-name" title="${esc(SECTION_TYPES[s.type]?.label || s.type)}">${esc(SECTION_TYPES[s.type]?.label || s.type)}<small>#${esc(s.id)}</small></span>
      <span class="sec-tools">
        <button class="tool-btn" type="button" data-up="${i}" aria-label="위로" ${i === 0 || locked() ? 'disabled' : ''}>${ICONS.up}</button>
        <button class="tool-btn" type="button" data-down="${i}" aria-label="아래로" ${i === doc.sections.length - 1 || locked() ? 'disabled' : ''}>${ICONS.down}</button>
        <label class="switch switch-sm" title="홈페이지에 보이기"><input type="checkbox" data-vis="${i}"${s.visible !== false ? ' checked' : ''}${locked() ? ' disabled' : ''} aria-label="${esc(SECTION_TYPES[s.type]?.label)} 보이기"><span></span></label>
      </span></li>`).join('');
  }

  function drawForm() {
    const wrap = $('[data-form-wrap]', main);
    const changed = () => setDirty(true);
    if (selected === BASIC) {
      wrap.innerHTML = '<h2 class="card-title">기본 정보·바닥글</h2><div data-a class="mt-4"></div><h3 class="fb-label subhead">머리글 버튼</h3><div data-h></div><h3 class="fb-label subhead">바닥글</h3><div data-b></div><h3 class="fb-label subhead">떠 있는 버튼</h3><div data-c></div>';
      buildForm($('[data-a]', wrap), BASIC_FIELDS.settings, doc.settings, changed);
      buildForm($('[data-h]', wrap), [{ key: 'label', label: '주 버튼 글자', kind: 'text', max: 20 }, { key: 'href', label: '주 버튼 링크', kind: 'link' }], doc.header.ctaPrimary, changed);
      $('[data-h]', wrap).insertAdjacentHTML('beforeend', '<div data-h2 class="mt-3"></div>');
      buildForm($('[data-h2]', wrap), [{ key: 'label', label: '보조 버튼 글자', kind: 'text', max: 20 }, { key: 'href', label: '보조 버튼 링크', kind: 'link' }], doc.header.ctaSecondary, changed);
      buildForm($('[data-b]', wrap), BASIC_FIELDS.footer, doc.footer, changed);
      buildForm($('[data-c]', wrap), BASIC_FIELDS.floatCta, doc.floatCta, changed);
    } else {
      const s = doc.sections.find((x) => x.id === selected);
      if (!s) { wrap.innerHTML = '<p class="muted">섹션을 골라 주세요.</p>'; return; }
      const def = SECTION_TYPES[s.type];
      wrap.innerHTML = `<div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start"><div><h2 class="card-title">${esc(def.label)}</h2><p class="fb-help">${esc(def.desc || '')}</p></div><button class="btn btn-danger btn-xs" type="button" data-del ${locked() ? 'disabled' : ''}>${ICONS.trash} 섹션 삭제</button></div><div data-f class="mt-4"></div>`;
      buildForm($('[data-f]', wrap), def.fields, s.data, changed);
    }
    wrap.querySelectorAll('input,textarea,select,button[data-pick],button[data-clear],button[data-add],.fb-item button').forEach((el) => { if (locked()) el.disabled = true; });
  }

  async function save() {
    try {
      const r = await api('/api/admin/content/draft', { method: 'PUT', body: { doc } });
      doc = structuredClone(r.doc);
      data.draft.doc = r.doc;
      setDirty(false);
      toast(r.diff.length ? `초안을 저장했어요. 게시본과 다른 곳 ${r.diff.length}군데 — 승인 요청을 해 주세요.` : '초안을 저장했어요. (게시본과 같아요)', 'ok', 4200);
      reloadPreview();
      ctx.refreshStatus();
      drawList();
      drawForm();
    } catch (err) {
      toast(err.code === 'draft_locked' ? err.message : `저장하지 못했어요: ${err.message}`, 'danger', 5000);
    }
  }

  main.addEventListener('click', async (ev) => {
    const t = ev.target;
    if (t.closest('[data-save]')) return save();
    if (t.closest('[data-reload]')) return reloadPreview();
    if (t.closest('[data-cancel]')) {
      try { await api('/api/admin/content/cancel', { method: 'POST' }); data = await api('/api/admin/content'); toast('승인 요청을 취소했어요. 다시 수정할 수 있어요.', 'ok'); drawLock(); drawList(); drawForm(); ctx.refreshStatus(); } catch (err) { toast(err.message, 'danger'); }
      return undefined;
    }
    const up = t.closest('[data-up]');
    if (up) { const i = Number(up.dataset.up); move(doc.sections, i, i - 1); setDirty(true); drawList(); return undefined; }
    const down = t.closest('[data-down]');
    if (down) { const i = Number(down.dataset.down); move(doc.sections, i, i + 1); setDirty(true); drawList(); return undefined; }
    if (t.closest('[data-vis]') || t.closest('.switch')) return undefined;
    if (t.closest('[data-add]') && t.closest('.editor-col') && !t.closest('[data-form-wrap]')) {
      if (locked()) return undefined;
      const type = $('[data-new-type]', main).value;
      let n = 2;
      while (doc.sections.some((s) => s.id === `${type}-${n}`)) n++;
      const id = doc.sections.some((s) => s.id === type) ? `${type}-${n}` : type;
      doc.sections.push({ id, type, visible: true, data: emptySectionData(type) });
      selected = id;
      setDirty(true);
      drawList();
      drawForm();
      return undefined;
    }
    if (t.closest('[data-del]')) {
      const s = doc.sections.find((x) => x.id === selected);
      if (!(await confirmDialog({ title: `'${SECTION_TYPES[s.type].label}' 섹션을 지울까요?`, message: '저장하기 전까지는 홈페이지에 반영되지 않고, 지난 버전에서 언제든 되살릴 수 있어요.', okLabel: '지우기', danger: true }))) return undefined;
      doc.sections = doc.sections.filter((x) => x.id !== selected);
      selected = doc.sections[0]?.id || BASIC;
      setDirty(true);
      drawList();
      drawForm();
      return undefined;
    }
    const sel = t.closest('[data-select]');
    if (sel && !t.closest('.sec-tools')) {
      selected = sel.dataset.select;
      drawList();
      drawForm();
      if (selected !== BASIC) frame.contentWindow?.document.getElementById(selected)?.scrollIntoView({ behavior: 'smooth' });
    }
    return undefined;
  });
  main.addEventListener('change', (ev) => {
    const vis = ev.target.closest('[data-vis]');
    if (vis) { doc.sections[Number(vis.dataset.vis)].visible = vis.checked; setDirty(true); drawList(); }
  });
  enableDrag($('[data-list]', main), (from, to) => { if (locked()) return; move(doc.sections, from, to); setDirty(true); drawList(); });
  const onKey = (ev) => { if ((ev.ctrlKey || ev.metaKey) && ev.key === 's') { ev.preventDefault(); if (!locked()) save(); } };
  document.addEventListener('keydown', onKey);
  ctx.setCleanup(() => document.removeEventListener('keydown', onKey));

  drawLock();
  drawList();
  drawForm();
}
