// 게시판 — 목록(상태·분류·검색), 작성·수정, 승인 요청·승인·반려, 수정본 복원, 삭제
import { api } from '../../common/api.js';
import { $, $$, esc, toast, fmtDate, confirmDialog, debounce } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { pickMedia } from '../form-builder.js';
import { POST_CATEGORIES } from '../../../../shared/labels.js';
import { createInFlight, createStaleLock, rereadAfterWrite, isStaleResponse, isConflictError, STALE_MESSAGE, POST_CONFLICT_MESSAGE, POST_GONE_MESSAGE, unsavedRequestMessage, unsavedRestoreMessage, canLeave, isAccountChanged } from '../../../../shared/edit-guard.js';

const STATUS = { draft: '<span class="badge badge-line">초안</span>', pending: '<span class="badge badge-warn">승인 대기</span>', published: '<span class="badge badge-ok">게시</span>', rejected: '<span class="badge badge-soft">반려</span>' };

export async function render(ctx) {
  const { main, adm } = ctx;
  const openId = Number(new URLSearchParams(location.search).get('id')) || null;
  const state = { q: '', status: '', category: '', page: 1 };
  main.innerHTML = `<div class="page-head"><div><h1>게시판</h1><p>공지·이벤트·연애 팁을 관리해요. 편집자가 쓴 글은 승인을 받아야 홈페이지에 나가요.</p></div>
      <div class="page-actions"><button class="btn btn-primary btn-sm" type="button" data-new>${ICONS.plus} 새 글</button></div></div>
    <div class="editor editor-posts">
      <div><form class="filters slim" data-filter onsubmit="return false">
        <input class="input search" type="search" name="q" placeholder="제목·본문 검색" aria-label="검색">
        <select class="input" name="status" aria-label="상태"><option value="">모든 상태</option><option value="draft">초안</option><option value="pending">승인 대기</option><option value="published">게시</option><option value="rejected">반려</option></select>
        <select class="input" name="category" aria-label="분류"><option value="">모든 분류</option>${Object.entries(POST_CATEGORIES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      </form><div data-list></div></div>
      <div data-editor><div class="empty"><p class="empty-desc">왼쪽에서 글을 고르거나 [새 글]을 누르세요.</p></div></div>
    </div>`;

  // 목록 읽기는 요청마다 번호를 매겨, 마지막으로 보낸 요청의 응답만 목록을 그린다 (검색·필터를 빠르게 바꿀 때 늦게 온 옛 응답이 덮지 못하게). 늦은 옛 요청의 오류도 알리지 않는다.
  let listSeq = 0;
  async function loadList() {
    const seq = ++listSeq;
    const qs = new URLSearchParams(Object.fromEntries(Object.entries(state).filter(([, v]) => v)));
    let r;
    try { r = await api(`/api/admin/posts?${qs}`); } catch (err) { if (isStaleResponse(seq, listSeq)) return; throw err; }
    if (isStaleResponse(seq, listSeq)) return;
    $('[data-list]', main).innerHTML = r.items.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>상태</th><th>제목</th><th>변경</th></tr></thead><tbody>
      ${r.items.map((p) => `<tr class="is-click" data-open="${p.id}"><td>${STATUS[p.status]}</td><td><b>${p.pinned ? '📌 ' : ''}${esc(p.title)}</b><div class="small muted">${esc(POST_CATEGORIES[p.category])} · 조회 ${p.views}</div></td><td class="small">${fmtDate(p.updatedAt, true)}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty"><p class="empty-desc">글이 없어요.</p></div>';
  }

  // 요청(저장·승인 요청·바로 게시·승인·되돌리기·지우기)과 글 열기는 화면 전체에서 한 번에 하나만 한다.
  // 진행 중에는 편집창의 입력칸·버튼과 [새 글] 이 잠기고, 목록의 글을 눌러도 열리지 않는다. 그래서 응답이 올 때 열려 있는 편집창은 늘 그 요청을 보낸 편집창이다.
  const gate = createInFlight();
  // 서버의 글을 바꾼 요청이 성공했는데 그 뒤 다시 읽기가 실패하면 화면은 옛 내용이다. 이때는 편집창을 풀지 않고 모든 칸·버튼을 잠근 채 둔다.
  // 목록에서 그 글을 다시 열어 읽기에 성공하면 (편집창을 새로 그리면) 풀린다.
  const stale = createStaleLock();
  let dirty = false; // 지금 편집창에 저장하지 않은 변경이 있는지 (메뉴 이동 확인, [승인 요청] 확인, 글 사이 이동 확인이 모두 이 값을 본다)
  const setDirty = (v) => { dirty = v; const mark = $('[data-dirty]', main); if (mark) mark.hidden = !v; ctx.setDirty(v); };
  // 요청 중에는 편집창의 모든 입력칸·버튼과 [새 글] 을 잠근다 (화면이 옛 내용일 때는 편집창만 잠근다: [새 글]·목록에서 다시 열 수 있어야 한다). 처음부터 잠겨 있던 것(data-locked)은 끝나도 잠겨 있다. 새로 그린 수정본 표의 버튼도 여기서 다시 잠근다.
  // 글자 칸은 읽기 전용(내용은 읽을 수 있게), 나머지는 사용 못 하게 한다.
  function applyLock() {
    $$('[data-post] button, [data-post] input, [data-post] select, [data-post] textarea', main).forEach((el) => {
      const on = gate.busy || stale.stale || el.hasAttribute('data-locked');
      if (el.matches('textarea, input[type=text]')) el.readOnly = on; else el.disabled = on;
    });
    const fresh = $('[data-new]', main);
    if (fresh) fresh.disabled = gate.busy;
  }

  // 다시 읽기에 실패했을 때: 잠금을 걸고 안내를 띄우고, 편집창 맨 위에 안내 줄을 넣는다 (칸·버튼은 applyLock 이 잠근다).
  function onStale(message) {
    stale.mark();
    toast(message, 'danger', 6000);
    const f = $('[data-post]', main);
    if (f && !$('[data-stale]', f)) f.insertAdjacentHTML('afterbegin', `<div class="lock-banner lock-banner-accent mt-3" data-stale>${esc(message)}</div>`);
  }
  const listFailed = (err) => { if (!isAccountChanged(err)) toast(STALE_MESSAGE, 'danger', 5000); }; // 목록만 다시 읽지 못했다 (편집창은 따로 읽는다)

  async function openEditor(startId) {
    const box = $('[data-editor]', main);
    let id = startId;
    let p = id ? (await api(`/api/admin/posts/${id}`)).post : { category: 'notice', title: '', body: '', coverImage: '', pinned: false, status: 'draft' };
    const revs = id ? (await api(`/api/admin/posts/${id}/revisions`)).items : [];
    const pubOnly = p.status === 'published' && !adm.can('posts.publish'); // 게시된 글은 승인자만 수정
    const locked = p.status === 'pending' || pubOnly;
    // 저장할 수 없는 글은 입력칸을 처음부터 잠근 채 그린다: 승인자가 화면에서 보는 본문이 곧 게시되는 본문이 되게.
    const ro = locked ? ' readonly data-locked' : '';
    const off = locked ? ' disabled data-locked' : '';
    const bannerHtml = () => `${p.reviewComment ? `<div class="lock-banner lock-banner-accent mt-3">반려 사유: ${esc(p.reviewComment)}</div>` : ''}
      ${p.status === 'pending' ? '<div class="lock-banner mt-3">승인 대기 중이라 수정할 수 없어요.</div>' : ''}
      ${pubOnly ? '<div class="lock-banner mt-3">게시된 글은 승인자만 고치거나 지울 수 있어요. 고칠 내용은 승인자에게 요청해 주세요.</div>' : ''}`;
    const revsHtml = (items) => (items.length ? `<h3 class="fb-label mt-6">수정본 ${items.length}개</h3><div class="table-wrap mt-2"><table class="table"><tbody>${items.map((r) => `<tr><td class="small">${fmtDate(r.createdAt, true)}</td><td>${esc(r.title)}</td><td class="small muted">${esc(r.author || '')}</td><td><button class="btn btn-ghost btn-xs" type="button" data-rev="${r.id}"${off}>이 내용으로 되돌리기</button></td></tr>`).join('')}</tbody></table></div>` : '');
    box.innerHTML = `<form class="card" data-post>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2 class="card-title">${id ? '글 수정' : '새 글'}</h2><span>${id ? STATUS[p.status] : ''}</span></div>
      ${bannerHtml()}
      <div class="fb mt-4">
        <div class="fb-field"><label for="pc">분류</label><select class="input" id="pc" name="category"${off}>${Object.entries(POST_CATEGORIES).map(([k, v]) => `<option value="${k}"${p.category === k ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="fb-field"><label for="pt">제목</label><input class="input" id="pt" type="text" name="title" maxlength="100" value="${esc(p.title)}"${ro} required></div>
        <div class="fb-field"><label for="pb">본문</label><textarea class="input" id="pb" name="body" maxlength="10000" rows="12"${ro} required>${esc(p.body)}</textarea><p class="fb-help">줄바꿈이 그대로 보이고, https:// 주소는 자동으로 링크가 돼요.</p></div>
        <div class="fb-field"><span class="fb-label">대표 이미지 (선택)</span><div class="fb-row"><input class="input" type="text" name="coverImage" value="${esc(p.coverImage)}"${ro}><button class="btn btn-ghost btn-xs" type="button" data-pick${off}>고르기</button></div></div>
        <label class="check"><input type="checkbox" name="pinned"${p.pinned ? ' checked' : ''}${off}><span>목록 맨 위에 고정</span></label>
      </div>
      <div class="row mt-5">
        <button class="btn btn-primary btn-sm" type="submit"${off}>저장</button>
        <span class="dirty" data-dirty hidden>저장하지 않은 변경이 있어요</span>
        ${id && ['draft', 'rejected'].includes(p.status) ? '<button class="btn btn-dark btn-sm" type="button" data-request>승인 요청</button>' : ''}
        ${id && p.status === 'pending' && adm.can('posts.publish') ? '<button class="btn btn-primary btn-sm" type="button" data-approve>승인·게시</button>' : ''}
        ${id && ['draft', 'rejected'].includes(p.status) && adm.can('posts.publish') ? '<button class="btn btn-ghost btn-sm" type="button" data-selfpub>바로 게시 (자체 승인)</button>' : ''}
        ${id && p.status === 'published' ? `<a class="btn btn-ghost btn-sm" href="/board/${id}" target="_blank" rel="noopener">${ICONS.external} 보기</a>` : ''}
        ${id && !pubOnly ? '<button class="btn btn-danger btn-sm ml-auto" type="button" data-delete>삭제</button>' : ''}
      </div>
      ${revsHtml(revs)}
    </form>`;
    const form = $('[data-post]', box);
    stale.clear(); // 서버의 내용으로 새로 그렸다 → 옛 내용이라는 잠금을 푼다
    const body = () => ({ category: form.category.value, title: form.title.value.trim(), body: form.body.value.trim(), coverImage: form.coverImage.value.trim(), pinned: form.pinned.checked });

    form.addEventListener('input', () => setDirty(true));
    setDirty(false); // 새로 연 편집창은 깨끗하다 (앞서 연 글의 표시가 남지 않게)
    // 서버의 새 내용으로 편집창을 다시 그린다. 읽기에 실패하면 알림만 하고 풀어 두지 않고 옛 내용 잠금(onStale)을 건다.
    const reopen = () => rereadAfterWrite(() => openEditor(id), onStale);
    // 서버가 요청을 지금 상태와 맞지 않는다고 거절했다 (409: 그 사이 글이나 승인 요청이 바뀌었거나 이미 승인·반려됐다) 거나, 앞 요청이 성공한 뒤의 오류다. 화면의 문구·단추는 옛 상태다.
    // 저장 안 한 변경이 없으면 서버의 글로 편집창을 다시 그린다 (읽기에 실패하면 옛 내용 잠금). 있으면 다시 그리지 않고 (고치던 내용이 사라지지 않게) 편집창을 잠그고 띠로 알린다 (새로 열면 풀린다).
    const afterConflict = async () => {
      await loadList().catch(listFailed);
      if (dirty) onStale(POST_CONFLICT_MESSAGE);
      else await reopen();
    };
    // 글이 그 사이 지워졌다 (404 post_not_found: 다른 관리자가 지웠다). 편집창은 닫지 않는다: 쓰던 내용은 읽고 복사할 수 있게 잠근 채 두고 (새 글로 다시 만들 수 있다고 알린다), 목록만 서버에서 다시 읽는다.
    // '저장 안 한 변경' 표시도 끄지 않는다 (사용자가 다른 글·화면으로 떠나기로 할 때 경고가 뜨게). [새 글] 은 잠그지 않는다 (요청 중에만 잠긴다). 새로 열면 (편집창을 새로 그리면) 잠금이 풀린다.
    const afterGone = async () => {
      await loadList().catch(listFailed);
      onStale(POST_GONE_MESSAGE);
    };

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!gate.tryStart()) return; // 이미 요청 중이면 두 번째는 보내지 않는다 (Enter 키로도 들어온다)
      applyLock();
      const sent = { id, baseHash: p.contentHash }; // 저장을 누른 순간의 글 번호와 기준값
      try {
        const r = sent.id ? await api(`/api/admin/posts/${sent.id}`, { method: 'PUT', body: { ...body(), baseHash: sent.baseHash } }) : await api('/api/admin/posts', { method: 'POST', body: body() });
        // 응답을 받자마자 화면이 가진 기준값(contentHash)과 글 번호를 바꾼다: 아래에서 다시 그리지 못해도 다음 [저장] 이 맞는 값으로 가고, 새 글이 또 만들어지지 않게.
        p = r.post;
        id = r.post.id;
        setDirty(false);
        toast('저장했어요.', 'ok');
        await loadList().catch(listFailed);
        await reopen(); // 입력칸은 요청이 끝날 때까지 잠겨 있으니 고치던 내용이 사라질 일이 없다
      } catch (err) {
        // 404 post_not_found: 글이 그 사이 지워졌다 → 편집창을 닫는다. 409, 그리고 그 사이 게시돼 승인자만 고칠 수 있게 된 글 (403 publisher_required) 은 같은 길: 쓰던 내용은 지우지 않는다 (다시 그리지 않고 잠그고 안내한다).
        if (err.status === 404 && err.code === 'post_not_found') await afterGone();
        else { toast(err.message, 'danger', 5000); if (isConflictError(err) || err.code === 'publisher_required') await afterConflict(); }
      }
      finally { gate.end(); applyLock(); }
    });
    form.addEventListener('click', async (ev) => {
      const t = ev.target;
      try {
        if (t.closest('[data-pick]')) { const url = await pickMedia(); if (url) { form.coverImage.value = url; setDirty(true); } return; }
      } catch (err) { toast(err.message, 'danger', 5000); return; }
      if (!t.closest('[data-request], [data-approve], [data-selfpub], [data-rev], [data-delete]')) return;
      // 글 번호·기준값·되돌릴 수정본은 단추를 누른 순간 (확인창을 띄우기 전, 어떤 기다림보다 앞) 에 잡는다: 그 값이 간다.
      const pressed = { id, baseHash: p.contentHash, requestHash: p.requestHash, revId: t.closest('[data-rev]')?.dataset.rev };
      // 요청은 저장된 내용으로 간다. 폼에 저장 안 한 변경이 있으면 보내지 않고 안내만 한다 (입력은 그대로).
      if (t.closest('[data-request], [data-selfpub]')) {
        const msg = unsavedRequestMessage(dirty);
        if (msg) { toast(msg, 'info', 5000); return; }
      }
      // 되돌리면 편집창이 서버의 내용으로 다시 그려져 폼의 입력이 사라진다. 저장 안 한 변경이 있으면 보내지 않고 안내만 한다 (입력은 그대로).
      if (t.closest('[data-rev]')) {
        const msg = unsavedRestoreMessage(dirty);
        if (msg) { toast(msg, 'info', 5000); return; }
      }
      if (!gate.tryStart()) return;
      applyLock();
      let wrote = false; // 서버의 글을 바꾸는 요청이 하나라도 성공했는지 (그 뒤의 오류에도 화면을 서버의 내용으로 다시 읽는다)
      try {
        // 승인 요청·되돌리기·삭제는 이 화면이 본 글의 확인값(baseHash)과 함께 보낸다 (그 사이 글이 바뀌었으면 서버가 409 로 알려 준다).
        if (t.closest('[data-request]')) { await api(`/api/admin/posts/${pressed.id}/request`, { method: 'POST', body: { baseHash: pressed.baseHash } }); wrote = true; toast('승인을 요청했어요.', 'ok'); await loadList().catch(listFailed); await reopen(); ctx.refreshStatus(); }
        // 승인은 이 화면이 본 글의 확인값(requestHash)과 함께 보낸다 (그 사이 요청이 바뀌었으면 서버가 게시하지 않고 409 로 알려 준다).
        if (t.closest('[data-approve]')) { await api(`/api/admin/posts/${pressed.id}/approve`, { method: 'POST', body: { requestHash: pressed.requestHash } }); wrote = true; toast('게시했어요.', 'ok'); await loadList().catch(listFailed); await reopen(); }
        // 바로 게시: 요청 응답의 새 확인값(q.post.requestHash, 상태가 승인 대기인 값)으로 승인한다. 앞 요청이 성공한 뒤 승인이 실패해도 글은 이미 승인 대기라서 아래 catch 가 다시 읽는다.
        if (t.closest('[data-selfpub]')) { const q = await api(`/api/admin/posts/${pressed.id}/request`, { method: 'POST', body: { baseHash: pressed.baseHash } }); wrote = true; await api(`/api/admin/posts/${pressed.id}/approve`, { method: 'POST', body: { requestHash: q.post.requestHash } }); toast('게시했어요.', 'ok'); await loadList().catch(listFailed); await reopen(); }
        if (pressed.revId) { const r = await api(`/api/admin/posts/${pressed.id}/revisions/${pressed.revId}/restore`, { method: 'POST', body: { baseHash: pressed.baseHash } }); wrote = true; toast(r.post?.status === 'published' ? '되돌렸어요. 게시 중인 글이라 홈페이지에 바로 반영됐어요.' : '되돌렸어요. 초안 상태가 됐으니 다시 승인을 받아 주세요.', 'ok'); await loadList().catch(listFailed); await reopen(); }
        if (t.closest('[data-delete]')) {
          if (!(await confirmDialog({ title: '이 글을 지울까요?', message: '지운 글과 수정본은 되살릴 수 없어요. (백업에는 남아 있을 수 있어요)', okLabel: '지우기', danger: true }))) return;
          await api(`/api/admin/posts/${pressed.id}?baseHash=${encodeURIComponent(pressed.baseHash)}`, { method: 'DELETE' });
          wrote = true;
          toast('지웠어요.', 'ok');
          setDirty(false);
          box.innerHTML = '<div class="empty"><p class="empty-desc">왼쪽에서 글을 고르거나 [새 글]을 누르세요.</p></div>';
          await loadList().catch(listFailed);
        }
      } catch (err) {
        if (err.status === 404 && err.code === 'post_not_found') { await afterGone(); return; }
        toast(err.message, 'danger', err.code === 'post_invalid' ? 15000 : 5000); // post_invalid (대표 이미지 주소가 지금의 규칙에 안 맞음): 서버 문장을 그대로, 길어서 오래 보여 준다
        // 서버의 글을 이미 바꾼 뒤의 오류이거나, 서버가 지금 상태와 맞지 않는다고 거절했다 (409: post_changed·request_changed·post_locked·not_pending·not_draft …) → 새 내용(과 새 확인값)을 다시 보여 준다.
        // 단 저장 안 한 변경이 있으면 다시 그리지 않고 잠근다 (삭제를 확인한 뒤 409 가 나도 쓰던 내용이 사라지지 않게). 통신 실패 같은 다른 오류는 알리기만 한다.
        // 단 계정이 바뀌어 화면이 잠겼으면 (account_changed) 다시 그리지도 잠그지도 않는다: 잠금 안내 밑의 글을 그대로 둔다.
        if (!isAccountChanged(err) && (wrote || isConflictError(err) || err.code === 'publisher_required')) await afterConflict();
      } finally { gate.end(); applyLock(); }
    });
  }

  // 글을 여는 것도 요청이다: 불러오는 동안 지금 편집창을 잠그고, 그동안 다른 글이나 요청은 시작되지 않는다. 불러오지 못하면 지금 편집창이 그대로 풀린다.
  async function open(startId) {
    if (!gate.tryStart()) return;
    applyLock();
    try { await openEditor(startId); } catch (e) { toast(e.message, 'danger'); } finally { gate.end(); applyLock(); }
  }

  main.addEventListener('click', (ev) => {
    const o = ev.target.closest('[data-open]');
    if (!o && !ev.target.closest('[data-new]')) return;
    if (gate.busy) return; // 요청이나 불러오기가 진행 중이면 다른 글·[새 글] 로 가지 않는다
    if (!canLeave(dirty, ctx.confirmLeave)) return; // 저장하지 않은 변경이 있으면 화면을 떠날 때와 같은 확인을 거친다 (취소하면 그대로)
    open(o ? Number(o.dataset.open) : null);
  });
  const filter = $('[data-filter]', main);
  filter.addEventListener('input', debounce(() => { state.q = filter.q.value.trim(); state.status = filter.status.value; state.category = filter.category.value; loadList().catch((e) => toast(`목록을 불러오지 못했어요: ${e.message}`, 'danger', 5000)); }, 300));
  // 첫 목록과 주소의 글 열기도 요청이다: 응답이 올 때까지 [새 글]·목록·편집창이 잠겨서, 그동안 쓴 내용을 응답이 덮지 못한다.
  // 목록을 읽지 못하면 화면 오류로 끝나고(그대로), 주소의 글을 열지 못하면 알림만 한다.
  async function firstLoad() {
    gate.tryStart(); // 화면을 처음 그리는 때라 다른 요청은 없다
    applyLock();
    try {
      await loadList();
      if (openId) {
        try { await openEditor(openId); } catch (e) { toast(e.message, 'danger'); }
      }
    } finally { gate.end(); applyLock(); }
  }
  await firstLoad();
}
