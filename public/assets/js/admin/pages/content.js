// 홈페이지 편집 — 섹션 목록(드래그·▲▼·표시 스위치·추가·삭제) + 라벨 붙은 입력 폼 + 실시간 미리보기
import { api } from '../../common/api.js';
import { $, esc, toast, confirmDialog } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { buildForm, enableDrag, move } from '../form-builder.js';
import { SECTION_TYPES, emptySectionData } from '../../../../shared/sections.js';
import { createEditCounter, saveOutcome, rereadAfterWrite, createInFlight, createStaleLock, STALE_MESSAGE, isConflictError, cancelDoneMessage, SAVE_CONFLICT_MESSAGE } from '../../../../shared/edit-guard.js';

const BASIC = '__basic';
const BASIC_FIELDS = {
  settings: [
    { key: 'siteName', label: '사이트 이름', kind: 'text', max: 30 },
    { key: 'tagline', label: '한 줄 소개 (홈페이지 첫 화면의 브라우저 탭 제목에 쓰여요)', kind: 'text', max: 80 },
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
  let data;
  let doc;
  let selected;
  // 받은 응답으로 화면의 상태(data·편집 문서 doc·고른 섹션)를 채운다. 처음 열 때와 [요청 취소] 뒤가 같은 길을 쓴다 (취소 뒤에도 옛 문서가 남지 않게).
  function adopt(next) {
    data = next;
    doc = structuredClone(next.draft.doc);
    selected = selected && (selected === BASIC || doc.sections.some((s) => s.id === selected)) ? selected : (doc.sections[1]?.id || BASIC);
  }
  adopt(await api('/api/admin/content'));
  let dirty = false;
  let saving = false; // 저장 응답을 기다리는 중
  const edits = createEditCounter(); // 편집한 횟수 (저장 중에 고쳤는지 알기 위해)
  // 잠금: 승인 대기 중이거나, 저장이 409 로 거절돼 (그 사이 초안이 바뀌었거나 승인 요청이 올라왔다) 화면을 잠가 둔 때. 후자는 고치던 내용(doc)을 그대로 두고 칸·버튼만 잠근다.
  const locked = () => data.draft.status === 'pending' || conflict.stale;
  // [요청 취소]: 요청 중에는 두 번째를 보내지 않고(cancelGate), 취소는 성공했는데 새 초안을 읽지 못하면 화면의 초안은 옛 것이라서 '승인 대기 중' 띠를 안내로 바꾸고 편집 칸은 잠긴 채로 둔다(stale).
  // 배너는 drawLock 이 상태에서 다시 그리므로, 다시 그려져도 안내와 잠금이 풀리지 않는다 (읽기에 성공하면 풀린다).
  const cancelGate = createInFlight();
  const stale = createStaleLock();
  const conflict = createStaleLock(); // [초안 저장] 이 409 로 거절돼 화면을 잠근 상태 (고치던 내용은 지우지 않는다). 새로 고치면 풀린다.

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

  const setDirty = (v) => { if (v) edits.bump(); dirty = v; ctx.setDirty(v); $('[data-dirty]', main).hidden = !v; };
  const frame = $('[data-frame]', main);
  const reloadPreview = () => {
    const y = frame.contentWindow?.scrollY || 0;
    frame.src = `/?preview=draft&t=${Date.now()}${selected !== BASIC ? `#${selected}` : ''}`;
    frame.onload = () => { if (!selected || selected === BASIC) frame.contentWindow.scrollTo(0, y); };
  };

  function drawLock() {
    const box = $('[data-lock]', main);
    if (conflict.stale) {
      box.innerHTML = `<div class="lock-banner lock-banner-accent" data-conflict>${ICONS.alert}<span>${esc(SAVE_CONFLICT_MESSAGE)}</span></div>`;
    } else if (stale.stale) {
      // 다시 읽기에 실패했으니 화면의 초안이 서버와 맞는지 알 수 없다 (요청 취소가 반영됐거나, 이미 승인·반려됐을 수 있다): '승인 대기 중' 띠와 [요청 취소] 를 안내로 바꾼다. 편집 칸은 옛 초안이라 잠긴 채로 둔다.
      box.innerHTML = `<div class="lock-banner lock-banner-accent" data-stale>${ICONS.alert}<span>${esc(STALE_MESSAGE)}</span></div>`;
    } else if (locked()) {
      const canCancel = adm.can('content.publish') || data.draft.requestedBy === adm.admin.id;
      box.innerHTML = `<div class="lock-banner">${ICONS.alert}<span><b>승인 대기 중</b> — ${esc(data.draft.requestedByName || '')}님이 승인을 요청해서 지금은 수정할 수 없어요. 요청을 취소하면 다시 수정할 수 있어요.</span>${canCancel ? `<button class="btn btn-ghost btn-xs" type="button" data-cancel${cancelGate.busy ? ' disabled' : ''}>요청 취소</button>` : ''}</div>`;
    } else if (data.draft.status === 'rejected') {
      box.innerHTML = `<div class="lock-banner lock-banner-accent">${ICONS.alert}<span><b>반려됨</b> — ${esc(data.draft.reviewComment || '')}</span></div>`;
    } else box.innerHTML = '';
    $('[data-save]', main).disabled = locked() || saving;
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
    // 저장 409 로 잠근 때는 글자·날짜 칸을 읽기 전용으로 둔다 (고치던 내용을 읽고 옮겨 적을 수 있게). 승인 대기 중 잠금은 그대로 사용 못 하게 한다.
    wrap.querySelectorAll('input,textarea,select,button[data-pick],button[data-clear],button[data-add],.fb-item button').forEach((el) => {
      if (!locked()) return;
      if (conflict.stale && el.matches('textarea, input[type=text], input[type=date]')) el.readOnly = true; else el.disabled = true;
    });
  }

  async function save() {
    if (saving || conflict.stale) return; // Ctrl+S 로도 들어오므로 버튼 잠금과 별개로 여기서 막는다 (409 로 잠근 뒤에는 보내도 또 거절된다)
    saving = true;
    $('[data-save]', main).disabled = true;
    const sentEdits = edits.count;
    try {
      // 화면이 마지막으로 받은 초안의 updatedAt 을 함께 보낸다 (그 사이 다른 관리자가 바꿨으면 서버가 409 로 막는다).
      const r = await api('/api/admin/content/draft', { method: 'PUT', body: { doc, baseUpdatedAt: data.draft.updatedAt } });
      data.draft.doc = r.doc;
      data.draft.updatedAt = r.updatedAt; // 저장하는 동안 고쳤어도 새 updatedAt 은 받아 둔다 (다음 저장이 충돌로 막히지 않게)
      if (!ctx.isActive()) { // 저장하는 동안 다른 화면으로 떠났다: 이 화면을 다시 그리거나 표시를 바꾸지 않는다
        toast('초안을 저장했어요.', 'ok');
        ctx.refreshStatus();
        return;
      }
      const outcome = saveOutcome(sentEdits, edits.count);
      if (outcome.redraw) {
        doc = structuredClone(r.doc);
        setDirty(false);
      }
      const saved = r.diff.length ? `초안을 저장했어요. 게시본과 다른 곳 ${r.diff.length}군데 — 승인 요청을 해 주세요.` : '초안을 저장했어요. (게시본과 같아요)';
      toast(outcome.redraw ? saved : `${saved} 저장하는 동안 고친 내용은 아직 저장 전이에요. 다시 [초안 저장]을 눌러 주세요.`, 'ok', 4200);
      reloadPreview();
      ctx.refreshStatus();
      if (outcome.redraw) {
        drawList();
        drawForm();
      }
    } catch (err) {
      toast(err.code === 'draft_locked' || err.code === 'draft_changed' ? err.message : `저장하지 못했어요: ${err.message}`, 'danger', 5000);
      // 409: 그 사이 초안이 바뀌었거나 승인 요청이 올라왔다. 서버의 내용으로 다시 그리면 고치던 내용이 사라지고, 기준값(updatedAt)만 새로 받으면 다음 저장이 남의 변경을 덮어쓴다.
      // 그래서 고치던 내용(doc)은 그대로 두고 화면을 잠근 채 띠로 알린다. 새로 고치면 서버의 내용이 보인다.
      if (isConflictError(err) && ctx.isActive()) {
        conflict.mark();
        drawLock();
        drawList();
        drawForm();
      }
    } finally {
      saving = false;
      $('[data-save]', main).disabled = locked();
    }
  }

  main.addEventListener('click', async (ev) => {
    const t = ev.target;
    if (t.closest('[data-save]')) return save();
    if (t.closest('[data-reload]')) return reloadPreview();
    if (t.closest('[data-cancel]')) {
      if (!cancelGate.tryStart()) return undefined;
      drawLock(); // 요청 중에는 [요청 취소] 가 잠긴다
      try {
        // 서버의 지금 초안으로 화면 상태를 채운다. 새 초안을 읽지 못하면 편집 칸은 잠긴 채로 두고 (옛 초안이 풀려 보이지 않게) '승인 대기 중' 띠를 안내로 바꾼다. 위쪽 상태 표시는 따로 한 번 더 읽어 본다.
        const reread = () => rereadAfterWrite(async () => { adopt(await api('/api/admin/content')); }, (msg) => { stale.mark(); toast(msg, 'danger', 6000); ctx.refreshStatus(); });
        const redraw = () => {
          stale.clear();
          drawLock();
          drawList();
          drawForm();
          reloadPreview();
          ctx.refreshStatus();
        };
        try {
          await api('/api/admin/content/cancel', { method: 'POST', body: { requestHash: data.draft.requestHash } });
        } catch (err) {
          toast(err.message, 'danger');
          // 409 (이미 승인·반려·취소됐거나 요청이 바뀌었다): 화면의 '승인 대기 중' 띠와 [요청 취소] 는 옛 상태다. 서버의 지금 상태를 다시 읽어 그린다. 그 밖의 오류(통신 실패 등)는 알리기만 한다.
          if (isConflictError(err) && (await reread()) && ctx.isActive()) redraw(); // 읽는 사이 다른 화면으로 떠났으면 그리지 않는다
          return undefined;
        }
        // 취소는 성공했다.
        const fresh = await reread();
        if (!fresh) return undefined;
        redraw();
        // 안내는 다시 읽은 초안에서 고른다 (그 사이 새 요청이 올라와 다시 잠겨 있으면 '다시 수정할 수 있어요' 라고 하지 않는다).
        toast(cancelDoneMessage(data.draft.status), data.draft.status === 'pending' ? 'info' : 'ok', 5000);
      } finally { cancelGate.end(); drawLock(); }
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
      const delId = selected; // 단추를 누른 순간 고른 섹션 (확인창이 열려 있는 동안 바뀌어도 이 섹션을 지운다)
      const s = doc.sections.find((x) => x.id === delId);
      if (!(await confirmDialog({ title: `'${SECTION_TYPES[s.type].label}' 섹션을 지울까요?`, message: '승인받아 게시하기 전까지는 홈페이지에 반영되지 않아요. 게시된 적 있는 섹션은 [변경 이력]에서 되살릴 수 있어요.', okLabel: '지우기', danger: true }))) return undefined;
      doc.sections = doc.sections.filter((x) => x.id !== delId);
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
