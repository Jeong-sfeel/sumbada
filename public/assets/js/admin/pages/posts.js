// 게시판 — 목록(상태·분류·검색), 작성·수정, 승인 요청·승인·반려, 수정본 복원, 삭제
import { api } from '../../common/api.js';
import { $, esc, toast, fmtDate, confirmDialog, debounce } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { pickMedia } from '../form-builder.js';
import { POST_CATEGORIES } from '../../../../shared/labels.js';

const STATUS = { draft: '<span class="badge badge-line">초안</span>', pending: '<span class="badge badge-warn">승인 대기</span>', published: '<span class="badge badge-ok">게시</span>', rejected: '<span class="badge badge-soft">반려</span>' };

export async function render(ctx) {
  const { main, adm } = ctx;
  const openId = Number(new URLSearchParams(location.search).get('id')) || null;
  const state = { q: '', status: '', category: '', page: 1 };
  main.innerHTML = `<div class="page-head"><div><h1>게시판</h1><p>공지·이벤트·연애 팁을 관리해요. 편집자가 쓴 글은 승인을 받아야 홈페이지에 나가요.</p></div>
      <div class="page-actions"><button class="btn btn-primary btn-sm" type="button" data-new>${ICONS.plus} 새 글</button></div></div>
    <div class="editor" style="grid-template-columns:minmax(0,1fr) minmax(0,1.1fr)">
      <div><form class="filters slim" data-filter onsubmit="return false">
        <input class="input search" type="search" name="q" placeholder="제목·본문 검색" aria-label="검색">
        <select class="input" name="status" aria-label="상태"><option value="">모든 상태</option><option value="draft">초안</option><option value="pending">승인 대기</option><option value="published">게시</option><option value="rejected">반려</option></select>
        <select class="input" name="category" aria-label="분류"><option value="">모든 분류</option>${Object.entries(POST_CATEGORIES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      </form><div data-list></div></div>
      <div data-editor><div class="empty"><p class="empty-desc">왼쪽에서 글을 고르거나 [새 글]을 누르세요.</p></div></div>
    </div>`;

  async function loadList() {
    const qs = new URLSearchParams(Object.fromEntries(Object.entries(state).filter(([, v]) => v)));
    const r = await api(`/api/admin/posts?${qs}`);
    $('[data-list]', main).innerHTML = r.items.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>상태</th><th>제목</th><th>수정</th></tr></thead><tbody>
      ${r.items.map((p) => `<tr class="is-click" data-open="${p.id}"><td>${STATUS[p.status]}</td><td><b>${p.pinned ? '📌 ' : ''}${esc(p.title)}</b><div class="small muted">${esc(POST_CATEGORIES[p.category])} · 조회 ${p.views}</div></td><td class="small">${fmtDate(p.updatedAt, true)}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty"><p class="empty-desc">글이 없어요.</p></div>';
  }

  async function openEditor(id) {
    const box = $('[data-editor]', main);
    const p = id ? (await api(`/api/admin/posts/${id}`)).post : { category: 'notice', title: '', body: '', coverImage: '', pinned: false, status: 'draft' };
    const revs = id ? (await api(`/api/admin/posts/${id}/revisions`)).items : [];
    const pubOnly = p.status === 'published' && !adm.can('posts.publish'); // 게시된 글은 승인자만 수정
    const locked = p.status === 'pending' || pubOnly;
    box.innerHTML = `<form class="card" data-post>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2 class="card-title">${id ? '글 수정' : '새 글'}</h2>${id ? STATUS[p.status] : ''}</div>
      ${p.reviewComment ? `<div class="lock-banner lock-banner-accent mt-3">반려 사유: ${esc(p.reviewComment)}</div>` : ''}
      ${p.status === 'pending' ? '<div class="lock-banner mt-3">승인 대기 중이라 수정할 수 없어요.</div>' : ''}
      ${pubOnly ? '<div class="lock-banner mt-3">게시된 글은 승인자만 고치거나 지울 수 있어요. 고칠 내용은 승인자에게 요청해 주세요.</div>' : ''}
      <div class="fb mt-4">
        <div class="fb-field"><label for="pc">분류</label><select class="input" id="pc" name="category">${Object.entries(POST_CATEGORIES).map(([k, v]) => `<option value="${k}"${p.category === k ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="fb-field"><label for="pt">제목</label><input class="input" id="pt" type="text" name="title" maxlength="100" value="${esc(p.title)}" required></div>
        <div class="fb-field"><label for="pb">본문</label><textarea class="input" id="pb" name="body" maxlength="10000" rows="12" required>${esc(p.body)}</textarea><p class="fb-help">줄바꿈이 그대로 보이고, https:// 주소는 자동으로 링크가 돼요.</p></div>
        <div class="fb-field"><span class="fb-label">대표 이미지 (선택)</span><div class="fb-row"><input class="input" type="text" name="coverImage" value="${esc(p.coverImage)}"><button class="btn btn-ghost btn-xs" type="button" data-pick>고르기</button></div></div>
        <label class="check"><input type="checkbox" name="pinned"${p.pinned ? ' checked' : ''}><span>목록 맨 위에 고정</span></label>
      </div>
      <div class="row mt-5">
        <button class="btn btn-primary btn-sm" type="submit" ${locked ? 'disabled' : ''}>저장</button>
        ${id && ['draft', 'rejected'].includes(p.status) ? '<button class="btn btn-dark btn-sm" type="button" data-request>승인 요청</button>' : ''}
        ${id && p.status === 'pending' && adm.can('posts.publish') ? '<button class="btn btn-primary btn-sm" type="button" data-approve>승인·게시</button>' : ''}
        ${id && ['draft', 'rejected'].includes(p.status) && adm.can('posts.publish') ? '<button class="btn btn-ghost btn-sm" type="button" data-selfpub>바로 게시 (자체 승인)</button>' : ''}
        ${id && p.status === 'published' ? `<a class="btn btn-ghost btn-sm" href="/board/${id}" target="_blank" rel="noopener">${ICONS.external} 보기</a>` : ''}
        ${id && !pubOnly ? '<button class="btn btn-danger btn-sm ml-auto" type="button" data-delete>삭제</button>' : ''}
      </div>
      ${revs.length ? `<h3 class="fb-label mt-6">수정본 ${revs.length}개</h3><div class="table-wrap mt-2"><table class="table"><tbody>${revs.map((r) => `<tr><td class="small">${fmtDate(r.createdAt, true)}</td><td>${esc(r.title)}</td><td class="small muted">${esc(r.author || '')}</td><td><button class="btn btn-ghost btn-xs" type="button" data-rev="${r.id}" ${locked ? 'disabled' : ''}>이 내용으로 되돌리기</button></td></tr>`).join('')}</tbody></table></div>` : ''}
    </form>`;
    const form = $('[data-post]', box);
    const body = () => ({ category: form.category.value, title: form.title.value.trim(), body: form.body.value.trim(), coverImage: form.coverImage.value.trim(), pinned: form.pinned.checked });
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        const r = id ? await api(`/api/admin/posts/${id}`, { method: 'PUT', body: body() }) : await api('/api/admin/posts', { method: 'POST', body: body() });
        toast('저장했어요.', 'ok');
        await loadList();
        openEditor(r.post.id);
      } catch (err) { toast(err.message, 'danger'); }
    });
    form.addEventListener('click', async (ev) => {
      const t = ev.target;
      try {
        if (t.closest('[data-pick]')) { const url = await pickMedia(); if (url) form.coverImage.value = url; }
        if (t.closest('[data-request]')) { await api(`/api/admin/posts/${id}/request`, { method: 'POST' }); toast('승인을 요청했어요.', 'ok'); await loadList(); openEditor(id); ctx.refreshStatus(); }
        if (t.closest('[data-approve]')) { await api(`/api/admin/posts/${id}/approve`, { method: 'POST' }); toast('게시했어요.', 'ok'); await loadList(); openEditor(id); }
        if (t.closest('[data-selfpub]')) { await api(`/api/admin/posts/${id}/request`, { method: 'POST' }); await api(`/api/admin/posts/${id}/approve`, { method: 'POST' }); toast('게시했어요.', 'ok'); await loadList(); openEditor(id); }
        const rev = t.closest('[data-rev]');
        if (rev) { await api(`/api/admin/posts/${id}/revisions/${rev.dataset.rev}/restore`, { method: 'POST' }); toast('되돌렸어요. 초안 상태가 됐으니 다시 승인을 받아 주세요.', 'ok'); await loadList(); openEditor(id); }
        if (t.closest('[data-delete]')) {
          if (!(await confirmDialog({ title: '이 글을 지울까요?', message: '지운 글과 수정본은 되살릴 수 없어요. (백업에는 남아 있을 수 있어요)', okLabel: '지우기', danger: true }))) return;
          await api(`/api/admin/posts/${id}`, { method: 'DELETE' });
          toast('지웠어요.', 'ok');
          box.innerHTML = '<div class="empty"><p class="empty-desc">왼쪽에서 글을 고르거나 [새 글]을 누르세요.</p></div>';
          loadList();
        }
      } catch (err) { toast(err.message, 'danger'); }
    });
  }

  main.addEventListener('click', (ev) => {
    const o = ev.target.closest('[data-open]');
    if (o) openEditor(Number(o.dataset.open)).catch((e) => toast(e.message, 'danger'));
    if (ev.target.closest('[data-new]')) openEditor(null);
  });
  const filter = $('[data-filter]', main);
  filter.addEventListener('input', debounce(() => { state.q = filter.q.value.trim(); state.status = filter.status.value; state.category = filter.category.value; loadList(); }, 300));
  await loadList();
  if (openId) openEditor(openId).catch((e) => toast(e.message, 'danger'));
}
