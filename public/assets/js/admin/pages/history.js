// 변경 이력 — 게시 버전(미리보기·초안으로 불러오기·바로 복원 게시)과 감사 로그(검색·필터·페이지)
import { api } from '../../common/api.js';
import { $, esc, toast, fmtDate, confirmDialog, debounce } from '../../common/dom.js';

const ACTIONS = ['content.save', 'content.request', 'content.approve', 'content.reject', 'content.cancel', 'content.restore', 'content.load_version',
  'post.create', 'post.update', 'post.approve', 'post.reject', 'post.delete', 'media.upload', 'media.delete', 'venue.create', 'venue.update',
  'member.suspend', 'member.unsuspend', 'report.update', 'inquiry.update', 'inquiry.purge', 'settings.update', 'admin.create', 'admin.update', 'admin.reset_password',
  'backup.download', 'backup.download_db', 'backup.restore', 'backup.auto', 'auth.login', 'auth.login_failed', 'auth.password_change'];

export async function render(ctx) {
  const { main, adm } = ctx;
  const { items } = await api('/api/admin/content/versions');
  const { published, draft } = await api('/api/admin/content');
  const canPublish = adm.can('content.publish');

  main.innerHTML = `<div class="page-head"><div><h1>변경 이력</h1><p>게시할 때마다 버전이 남아요. 지난 버전을 미리 보고, 초안으로 불러오거나 바로 되돌릴 수 있어요.</p></div></div>
    <div class="card"><h2 class="card-title">게시 버전</h2>
      <div class="table-wrap mt-3"><table class="table"><thead><tr><th>버전</th><th>메모</th><th>요청</th><th>승인·게시</th><th>날짜</th><th></th></tr></thead><tbody>
      ${items.map((v) => `<tr><td><b>v${v.version}</b>${v.version === published.version ? ' <span class="badge badge-ok">게시 중</span>' : ''}${v.restoredFrom ? ` <span class="badge badge-line">v${v.restoredFrom} 복원</span>` : ''}</td>
        <td>${esc(v.memo || '-')}</td><td>${esc(v.requester || '-')}</td><td>${esc(v.approver || '시스템')}</td><td>${fmtDate(v.createdAt, true)}</td>
        <td><div class="row-actions"><a class="btn btn-ghost btn-xs" href="/?preview=v${v.version}" target="_blank" rel="noopener">미리보기</a>
          <button class="btn btn-ghost btn-xs" type="button" data-load="${v.version}" ${draft.status === 'pending' ? 'disabled title="승인 대기 중"' : ''}>초안으로 불러오기</button>
          ${canPublish && v.version !== published.version ? `<button class="btn btn-dark btn-xs" type="button" data-restore="${v.version}">바로 복원 게시</button>` : ''}</div></td></tr>`).join('')}
      </tbody></table></div>
      <p class="hint mt-3">[바로 복원 게시]는 새 버전 번호로 기록되고, 지금 편집 중인 초안은 그대로 남아요.</p></div>
    ${adm.can('audit.view') ? `<div class="card section-card"><h2 class="card-title">감사 로그</h2>
      <form class="filters slim mt-3" data-filter onsubmit="return false">
        <input class="input search" type="search" name="q" placeholder="아이디·작업·대상 검색" aria-label="감사 로그 검색">
        <select class="input" name="action" aria-label="작업 종류"><option value="">모든 작업</option>${ACTIONS.map((a) => `<option>${a}</option>`).join('')}</select>
      </form>
      <div data-audit></div><div class="pager" data-pager></div></div>` : ''}`;

  main.addEventListener('click', async (ev) => {
    const l = ev.target.closest('[data-load]');
    if (l) {
      if (!(await confirmDialog({ title: `v${l.dataset.load}을 초안으로 불러올까요?`, message: '지금 편집 중인 초안 내용이 이 버전으로 바뀌어요. 홈페이지에는 승인 후에 반영돼요.', okLabel: '불러오기' }))) return;
      try { await api(`/api/admin/content/versions/${l.dataset.load}/load-draft`, { method: 'POST' }); toast('초안으로 불러왔어요. [홈페이지 편집]에서 확인하세요.', 'ok'); ctx.refreshStatus(); } catch (err) { toast(err.message, 'danger'); }
    }
    const r = ev.target.closest('[data-restore]');
    if (r) {
      if (!(await confirmDialog({ title: `v${r.dataset.restore}으로 바로 되돌릴까요?`, message: '홈페이지가 즉시 이 버전으로 바뀌어요. (새 버전 번호로 기록돼서 언제든 다시 되돌릴 수 있어요)', okLabel: '복원 게시', danger: true }))) return;
      try { const x = await api(`/api/admin/content/versions/${r.dataset.restore}/restore`, { method: 'POST', body: {} }); toast(`v${x.version}으로 복원 게시했어요.`, 'ok'); ctx.navigate('/admin/history', { replace: true }); } catch (err) { toast(err.message, 'danger'); }
    }
  });

  if (!adm.can('audit.view')) return;
  const state = { q: '', action: '', page: 1 };
  async function loadAudit() {
    const qs = new URLSearchParams({ page: state.page, ...(state.q ? { q: state.q } : {}), ...(state.action ? { action: state.action } : {}) });
    const r = await api(`/api/admin/audit?${qs}`);
    $('[data-audit]', main).innerHTML = r.items.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>시각</th><th>누가</th><th>작업</th><th>대상</th><th>내용</th></tr></thead><tbody>
      ${r.items.map((x) => `<tr><td>${fmtDate(x.createdAt, true)}</td><td>${esc(x.actorName || (x.actorType === 'system' ? '시스템' : '-'))}</td><td><code>${esc(x.action)}</code></td><td>${esc([x.targetType, x.targetId].filter(Boolean).join(' #'))}</td><td class="small muted" style="max-width:360px;word-break:break-all">${esc(JSON.stringify(x.detail)).slice(0, 160)}</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted small">기록이 없어요.</p>';
    const pages = Math.ceil(r.total / r.pageSize);
    $('[data-pager]', main).innerHTML = pages > 1 ? Array.from({ length: Math.min(pages, 12) }, (_, i) => `<button type="button" data-page="${i + 1}"${i + 1 === state.page ? ' aria-current="page"' : ''}>${i + 1}</button>`).join('') : '';
  }
  const form = $('[data-filter]', main);
  form.addEventListener('input', debounce(() => { state.q = form.q.value.trim(); state.action = form.action.value; state.page = 1; loadAudit(); }, 300));
  $('[data-pager]', main).addEventListener('click', (ev) => { const b = ev.target.closest('[data-page]'); if (b) { state.page = Number(b.dataset.page); loadAudit(); } });
  await loadAudit();
}
