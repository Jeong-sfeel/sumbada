// 게시 승인 — 홈페이지 초안 승인 요청·승인·반려·취소, 승인 대기 게시글
import { api } from '../../common/api.js';
import { $, esc, toast, fmtDate, h, openDialog } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { POST_CATEGORIES } from '../../../../shared/labels.js';

function askText(title, label, { required = true, okLabel = '확인' } = {}) {
  return new Promise((resolve) => {
    const dlg = h(`<dialog class="modal"><form class="modal-inner" data-f><button class="modal-close" type="button" data-x aria-label="닫기">×</button>
      <h2 class="modal-title">${esc(title)}</h2><div class="form-row"><label class="field-label" for="t">${esc(label)}</label><textarea class="input" id="t" maxlength="300" rows="3"></textarea></div>
      <div class="modal-actions"><button class="btn btn-ghost btn-sm" type="button" data-x>취소</button><button class="btn btn-primary btn-sm" type="submit">${esc(okLabel)}</button></div></form></dialog>`);
    let out = null;
    dlg.addEventListener('click', (ev) => { if (ev.target.closest('[data-x]')) dlg.close(); });
    dlg.querySelector('[data-f]').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const v = dlg.querySelector('#t').value.trim();
      if (required && !v) { toast('내용을 적어 주세요.', 'info'); return; }
      out = v;
      dlg.close();
    });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(out); });
    document.body.appendChild(dlg);
    openDialog(dlg);
  });
}

export async function render(ctx) {
  const { main, adm } = ctx;
  const c = await api('/api/admin/content');
  const pendingPosts = adm.can('posts.edit') ? (await api('/api/admin/posts?status=pending')).items : [];
  const d = c.draft;
  const canPublish = adm.can('content.publish');
  const canCancel = canPublish || d.requestedBy === adm.admin.id;

  let contentCard;
  if (d.status === 'pending') {
    contentCard = `<div class="card"><p class="kicker">PENDING</p><h2 class="card-title card-title-lg mt-2">홈페이지 변경 승인 요청</h2>
      <dl class="kv mt-4"><dt>요청한 사람</dt><dd>${esc(d.requestedByName || '-')}</dd><dt>요청 시각</dt><dd>${fmtDate(d.requestedAt, true)}</dd><dt>메모</dt><dd>${esc(d.requestMemo || '-')}</dd><dt>현재 게시본</dt><dd>v${c.published.version}</dd></dl>
      <p class="fb-label mt-4">바뀐 곳 ${c.diff.length}군데</p><ul class="diff-list">${c.diff.slice(0, 40).map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
      <div class="row mt-5">
        <a class="btn btn-ghost btn-sm" href="/?preview=draft" target="_blank" rel="noopener">${ICONS.eye} 미리보기 (새 탭)</a>
        ${canPublish ? '<button class="btn btn-primary btn-sm" type="button" data-approve>승인하고 게시</button><button class="btn btn-ghost btn-sm" type="button" data-reject>반려</button>' : ''}
        ${canCancel ? '<button class="btn btn-ghost btn-sm" type="button" data-cancel>요청 취소</button>' : ''}
      </div>${!canPublish ? '<p class="hint mt-3">승인자나 최고관리자가 확인하면 게시돼요.</p>' : ''}</div>`;
  } else {
    contentCard = `<div class="card"><p class="kicker">DRAFT</p><h2 class="card-title card-title-lg mt-2">홈페이지 초안</h2>
      ${d.status === 'rejected' ? `<div class="lock-banner lock-banner-accent mt-4">반려 사유: ${esc(d.reviewComment || '')}</div>` : ''}
      <p class="muted mt-3">게시본(v${c.published.version})과 다른 곳: <b>${c.diff.length}군데</b> · 마지막 저장 ${fmtDate(d.updatedAt, true)} ${esc(d.updatedByName || '')}</p>
      ${c.diff.length ? `<ul class="diff-list">${c.diff.slice(0, 40).map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
      <div class="row mt-5">
        <a class="btn btn-ghost btn-sm" href="/?preview=draft" target="_blank" rel="noopener">${ICONS.eye} 미리보기 (새 탭)</a>
        ${adm.can('content.request') && c.diff.length ? `<button class="btn ${canPublish ? 'btn-ghost' : 'btn-primary'} btn-sm" type="button" data-request>승인 요청</button>` : ''}
        ${canPublish && c.diff.length ? '<button class="btn btn-primary btn-sm" type="button" data-self>바로 승인·게시 (자체 승인)</button>' : ''}
      </div>${!c.diff.length ? '<p class="hint mt-3">게시본과 같아서 요청할 내용이 없어요. [홈페이지 편집]에서 고친 뒤 저장해 주세요.</p>' : ''}</div>`;
  }

  main.innerHTML = `<div class="page-head"><div><h1>게시 승인</h1><p>편집자가 요청하면 승인자가 확인하고 게시해요. 승인 대기 중에는 초안이 잠겨서, 승인자가 본 내용 그대로 게시돼요.</p></div></div>
    ${contentCard}
    ${adm.can('posts.edit') ? `<div class="card section-card"><h2 class="card-title">승인 대기 게시글 ${pendingPosts.length}개</h2>
      ${pendingPosts.length ? `<div class="table-wrap mt-3"><table class="table"><thead><tr><th>분류</th><th>제목</th><th>수정</th><th></th></tr></thead><tbody>
        ${pendingPosts.map((p) => `<tr><td>${esc(POST_CATEGORIES[p.category])}</td><td><b>${esc(p.title)}</b><div class="small muted">${esc(p.body.slice(0, 60))}</div></td><td>${fmtDate(p.updatedAt, true)}</td>
          <td><div class="row-actions"><a class="btn btn-ghost btn-xs" href="/admin/posts?id=${p.id}">열기</a>${adm.can('posts.publish') ? `<button class="btn btn-primary btn-xs" type="button" data-post-ok="${p.id}">승인</button><button class="btn btn-ghost btn-xs" type="button" data-post-no="${p.id}">반려</button>` : ''}</div></td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted small mt-2">대기 중인 게시글이 없어요.</p>'}</div>` : ''}`;

  const reload = () => ctx.navigate('/admin/approvals', { replace: true });
  main.addEventListener('click', async (ev) => {
    const t = ev.target;
    try {
      if (t.closest('[data-request]')) {
        const memo = await askText('승인 요청', '무엇을 바꿨는지 메모 (선택)', { required: false, okLabel: '요청하기' });
        if (memo === null) return;
        await api('/api/admin/content/request', { method: 'POST', body: { memo } });
        toast('승인을 요청했어요.', 'ok');
        reload();
      }
      if (t.closest('[data-self]')) {
        await api('/api/admin/content/request', { method: 'POST', body: { memo: '' } });
        const r = await api('/api/admin/content/approve', { method: 'POST', body: {} });
        toast(`v${r.version}으로 게시했어요.`, 'ok');
        reload();
      }
      if (t.closest('[data-approve]')) {
        const r = await api('/api/admin/content/approve', { method: 'POST', body: {} });
        toast(`승인했어요. 홈페이지가 v${r.version}으로 바뀌었어요.`, 'ok');
        reload();
      }
      if (t.closest('[data-reject]')) {
        const comment = await askText('반려', '반려 사유 (편집자에게 보여요)', { okLabel: '반려하기' });
        if (!comment) return;
        await api('/api/admin/content/reject', { method: 'POST', body: { comment } });
        toast('반려했어요.', 'ok');
        reload();
      }
      if (t.closest('[data-cancel]')) {
        await api('/api/admin/content/cancel', { method: 'POST' });
        toast('요청을 취소했어요. 다시 편집할 수 있어요.', 'ok');
        reload();
      }
      const ok = t.closest('[data-post-ok]');
      if (ok) { await api(`/api/admin/posts/${ok.dataset.postOk}/approve`, { method: 'POST' }); toast('게시글을 게시했어요.', 'ok'); reload(); }
      const no = t.closest('[data-post-no]');
      if (no) {
        const comment = await askText('게시글 반려', '반려 사유', { okLabel: '반려하기' });
        if (!comment) return;
        await api(`/api/admin/posts/${no.dataset.postNo}/reject`, { method: 'POST', body: { comment } });
        toast('반려했어요.', 'ok');
        reload();
      }
    } catch (err) { toast(err.message, 'danger', 5000); }
  });
}
