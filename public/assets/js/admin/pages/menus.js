// 메뉴 — 이름·링크·새 창·표시 여부, 드래그·▲▼ 순서, 추가·삭제 (초안 문서의 menus 만 바꿔 저장)
import { api } from '../../common/api.js';
import { $, $$, esc, toast } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { enableDrag, move } from '../form-builder.js';
import { createEditCounter, saveOutcome, isConflictError, SAVE_CONFLICT_MESSAGE } from '../../../../shared/edit-guard.js';

export async function render(ctx) {
  const { main } = ctx;
  let data = await api('/api/admin/content');
  let menus = structuredClone(data.draft.doc.menus || []);
  const locked = data.draft.status === 'pending';
  const anchors = data.draft.doc.sections.filter((s) => s.type !== 'topbar').map((s) => `#${s.id}`);

  main.innerHTML = `<div class="page-head"><div><h1>메뉴</h1><p>홈페이지 위쪽 메뉴예요. 끌어서 순서를 바꾸고, 스위치로 숨길 수 있어요.</p></div>
      <div class="page-actions"><button class="btn btn-primary btn-sm" type="button" data-save ${locked ? 'disabled' : ''}>${ICONS.check} 초안 저장</button></div></div>
    ${locked ? '<div class="lock-banner">승인 대기 중이라 수정할 수 없어요. [게시 승인]에서 요청을 취소하면 다시 수정할 수 있어요.</div>' : ''}
    <div class="card card-flat"><ul class="sec-list" data-list></ul>
      <button class="btn btn-ghost btn-xs mt-3" type="button" data-add ${locked || menus.length >= 12 ? 'disabled' : ''}>${ICONS.plus} 메뉴 추가</button>
      <p class="fb-help mt-3">이 화면의 구역으로 이동하려면 링크에 ${anchors.slice(0, 5).map((a) => `<code>${esc(a)}</code>`).join(', ')} 처럼 #으로 시작하는 주소를, 게시판은 <code>/board</code>를 쓰세요.</p></div>
    <datalist id="anchor-list">${[...anchors, '/board', '/signup', '/login'].map((a) => `<option value="${esc(a)}">`).join('')}</datalist>`;
  const list = $('[data-list]', main);
  let saving = false; // 저장 응답을 기다리는 중
  const edits = createEditCounter(); // 편집한 횟수 (저장 중에 고쳤는지 알기 위해)
  const dirty = () => { edits.bump(); ctx.setDirty(true); };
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

  function draw() {
    list.innerHTML = menus.map((m, i) => `<li class="sec-item" data-idx="${i}" draggable="${!locked}" style="grid-template-columns:20px minmax(0,1fr) minmax(0,1.2fr) auto;cursor:default">
      <span class="grip" aria-hidden="true">${ICONS.grip}</span>
      <input class="input input-sm" type="text" maxlength="20" data-label="${i}" value="${esc(m.label)}" aria-label="메뉴 이름" ${locked ? 'disabled' : ''}>
      <input class="input input-sm" type="text" list="anchor-list" data-href="${i}" value="${esc(m.href)}" aria-label="링크" ${locked ? 'disabled' : ''}>
      <span class="sec-tools">
        <label class="check small" title="새 창으로 열기"><input type="checkbox" data-newtab="${i}"${m.newTab ? ' checked' : ''} ${locked ? 'disabled' : ''}>새 창</label>
        <label class="switch switch-sm" title="보이기"><input type="checkbox" data-vis="${i}"${m.visible !== false ? ' checked' : ''} ${locked ? 'disabled' : ''} aria-label="보이기"><span></span></label>
        <button class="tool-btn" type="button" data-up="${i}" ${i === 0 || locked ? 'disabled' : ''} aria-label="위로">${ICONS.up}</button>
        <button class="tool-btn" type="button" data-down="${i}" ${i === menus.length - 1 || locked ? 'disabled' : ''} aria-label="아래로">${ICONS.down}</button>
        <button class="tool-btn" type="button" data-del="${i}" ${locked ? 'disabled' : ''} aria-label="삭제">${ICONS.trash}</button>
      </span></li>`).join('') || '<li class="muted small">메뉴가 없어요.</li>';
  }

  main.addEventListener('input', (ev) => {
    const l = ev.target.closest('[data-label]');
    if (l) { menus[Number(l.dataset.label)].label = l.value; dirty(); }
    const hr = ev.target.closest('[data-href]');
    if (hr) { menus[Number(hr.dataset.href)].href = hr.value; dirty(); }
  });
  main.addEventListener('change', (ev) => {
    const v = ev.target.closest('[data-vis]');
    if (v) { menus[Number(v.dataset.vis)].visible = v.checked; dirty(); }
    const n = ev.target.closest('[data-newtab]');
    if (n) { menus[Number(n.dataset.newtab)].newTab = n.checked; dirty(); }
  });
  main.addEventListener('click', async (ev) => {
    const t = ev.target;
    const up = t.closest('[data-up]');
    if (up) { const i = Number(up.dataset.up); move(menus, i, i - 1); dirty(); draw(); }
    const down = t.closest('[data-down]');
    if (down) { const i = Number(down.dataset.down); move(menus, i, i + 1); dirty(); draw(); }
    const del = t.closest('[data-del]');
    if (del) { menus.splice(Number(del.dataset.del), 1); dirty(); draw(); }
    if (t.closest('[data-add]')) {
      let n = menus.length + 1;
      while (menus.some((m) => m.id === `m-${n}`)) n++;
      menus.push({ id: `m-${n}`, label: '새 메뉴', href: '#', newTab: false, visible: true });
      dirty();
      draw();
    }
    if (t.closest('[data-save]')) {
      if (saving || conflicted) return;
      setSaving(true);
      const sentEdits = edits.count;
      try {
        // 화면을 열 때 받은 초안(data)을 바탕으로 저장하고, 그때의 updatedAt 을 함께 보낸다 (그 사이 다른 관리자가 바꿨으면 서버가 409 로 막는다).
        const doc = { ...data.draft.doc, menus };
        const r = await api('/api/admin/content/draft', { method: 'PUT', body: { doc, baseUpdatedAt: data.draft.updatedAt } });
        data.draft.doc = r.doc;
        data.draft.updatedAt = r.updatedAt; // 저장하는 동안 고쳤어도 새 updatedAt 은 받아 둔다 (다음 저장이 충돌로 막히지 않게)
        const outcome = saveOutcome(sentEdits, edits.count);
        // 저장하는 동안 고친 내용이 있으면 '저장 안 한 변경' 표시를 그대로 둔다
        if (outcome.redraw) ctx.setDirty(false);
        toast(outcome.redraw ? '메뉴를 초안에 저장했어요. 승인을 받으면 홈페이지에 반영돼요.' : '메뉴를 초안에 저장했어요. 저장하는 동안 고친 내용은 아직 저장 전이에요. 다시 [초안 저장]을 눌러 주세요.', 'ok', outcome.redraw ? 3200 : 5000);
        ctx.refreshStatus();
      } catch (err) { toast(err.message, 'danger', 5000); if (isConflictError(err) && ctx.isActive()) freezeForConflict(); } finally { setSaving(false); }
    }
  });
  enableDrag(list, (from, to) => { if (locked || conflicted) return; move(menus, from, to); dirty(); draw(); });
  draw();
}
