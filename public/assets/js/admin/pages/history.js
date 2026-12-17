// 변경 이력 — 게시 버전(미리보기·초안으로 불러오기·바로 복원 게시)과 감사 로그(검색·필터·페이지)
import { api } from '../../common/api.js';
import { $, $$, esc, toast, fmtDate, confirmDialog, debounce } from '../../common/dom.js';
import { createLatestRead, isConflictError, rereadAfterWrite, isAccountChanged } from '../../../../shared/edit-guard.js';
import { AUDIT_ACTIONS } from '../../../../shared/audit-actions.js';


export async function render(ctx) {
  const { main, adm } = ctx;
  // 게시 중인 버전 번호는 버전 표와 같은 한 응답 (publishedVersion) 에서만 잡는다. 초안 상태 (승인 대기 여부·수정 시각) 때문에 읽는 /content 의 게시 번호는 쓰지 않는다.
  let { items, publishedVersion } = await api('/api/admin/content/versions');
  let { draft } = await api('/api/admin/content');
  const canPublish = adm.can('content.publish');
  // 게시 버전 표의 줄들. 그 사이 게시 버전이 바뀐 것을 알았을 때 (published_changed) 표만 다시 그린다 (아래 감사 로그의 검색칸은 건드리지 않는다).
  const versionRows = () => items.map((v) => `<tr><td><b>v${v.version}</b>${v.version === publishedVersion ? ' <span class="badge badge-ok">게시 중</span>' : ''}${v.restoredFrom ? ` <span class="badge badge-line">v${v.restoredFrom} 복원</span>` : ''}</td>
        <td>${esc(v.memo || '-')}</td><td>${esc(v.requester || '-')}</td><td>${esc(v.approver || '시스템')}</td><td>${fmtDate(v.createdAt, true)}</td>
        <td><div class="row-actions"><a class="btn btn-ghost btn-xs" href="/?preview=v${v.version}" target="_blank" rel="noopener">미리보기</a>
          <button class="btn btn-ghost btn-xs" type="button" data-load="${v.version}" ${draft.status === 'pending' ? 'disabled title="승인 대기 중"' : ''}>초안으로 불러오기</button>
          ${canPublish && v.version !== publishedVersion ? `<button class="btn btn-dark btn-xs" type="button" data-restore="${v.version}">바로 복원 게시</button>` : ''}</div></td></tr>`).join('');

  main.innerHTML = `<div class="page-head"><div><h1>변경 이력</h1><p>${canPublish ? '게시할 때마다 버전이 남아요. 지난 버전을 미리 보고, 초안으로 불러오거나 바로 복원 게시할 수 있어요 (지금의 입력 규칙에 맞지 않는 옛 버전은 복원 게시가 거절돼요).' : '게시할 때마다 버전이 남아요. 지난 버전을 미리 보고, 초안으로 불러올 수 있어요.'}</p></div></div>
    <div class="card"><h2 class="card-title">게시 버전</h2>
      <div class="table-wrap mt-3"><table class="table"><thead><tr><th>버전</th><th>메모</th><th>요청</th><th>승인·게시</th><th>날짜</th><th></th></tr></thead><tbody data-versions>
      ${versionRows()}
      </tbody></table></div>
      ${canPublish ? `<p class="hint mt-3">[바로 복원 게시]는 새 버전 번호로 기록되고, 지금 편집 중인 초안은 그대로 남아요.</p>` : ''}</div>
    ${adm.can('audit.view') ? `<div class="card section-card"><h2 class="card-title">감사 로그</h2>
      <form class="filters slim mt-3" data-filter onsubmit="return false">
        <input class="input search" type="search" name="q" placeholder="아이디·작업·대상 검색" aria-label="감사 로그 검색">
        <select class="input" name="action" aria-label="작업 종류"><option value="">모든 작업</option>${AUDIT_ACTIONS.map((a) => `<option>${a}</option>`).join('')}</select>
      </form>
      <p class="error-text" data-read-error role="alert" hidden></p>
      <div data-audit></div><div class="pager" data-pager></div></div>` : ''}`;

  async function reloadVersions() {
    const v = await api('/api/admin/content/versions');
    const c = await api('/api/admin/content');
    items = v.items; publishedVersion = v.publishedVersion; draft = c.draft;
    $('[data-versions]', main).innerHTML = versionRows();
  }
  // [초안으로 불러오기] 는 초안이 승인 대기 중이면 쓸 수 없다. 이 화면을 그릴 때의 초안 상태(draft)로 단추를 잠그고, 서버가 409 로 거절하면 지금 초안 상태를 다시 읽어 단추를 맞춘다.
  // (이 화면에는 고치던 입력이 없다: 아래 감사 로그의 검색칸은 초안과 상관없고, 다시 읽어도 지우지 않는다.)
  function applyDraftState() {
    const pending = draft.status === 'pending';
    $$('[data-load]', main).forEach((b) => { b.disabled = pending; if (pending) b.title = '승인 대기 중'; else b.removeAttribute('title'); });
  }
  main.addEventListener('click', async (ev) => {
    const l = ev.target.closest('[data-load]');
    if (l) {
      // 버전 번호와 기준값(초안의 수정 시각)은 단추를 누른 순간 (확인창을 띄우기 전) 에 잡는다.
      const loadVersion = l.dataset.load;
      const baseUpdatedAt = draft.updatedAt;
      if (!(await confirmDialog({ title: `v${loadVersion}을 초안으로 불러올까요?`, message: '지금 편집 중인 초안 내용이 이 버전으로 바뀌어요. 홈페이지에는 승인 후에 반영돼요.', okLabel: '불러오기' }))) return;
      try {
        // 단추를 누른 때 화면이 가진 초안의 updatedAt 을 함께 보낸다 (그 사이 다른 관리자가 초안을 바꿨으면 서버가 409 로 막는다).
        const r = await api(`/api/admin/content/versions/${loadVersion}/load-draft`, { method: 'POST', body: { baseUpdatedAt } });
        draft.updatedAt = r.updatedAt;
        toast('초안으로 불러왔어요. [홈페이지 편집]에서 확인하세요.', 'ok');
        ctx.refreshStatus();
      } catch (err) {
        toast(err.message, 'danger');
        // 409: 그 사이 초안이 바뀌었거나 승인 요청이 올라왔다. 지금 초안의 상태와 수정 시각을 다시 읽어 단추를 맞춘다 (다음 불러오기가 맞는 기준값으로 가게).
        // 다시 읽기에 실패하면 알림만 하고 [초안으로 불러오기] 를 모두 잠근다 (어느 상태인지 모르니 보내지 않는다).
        if (isConflictError(err)) {
          const fresh = await rereadAfterWrite(async () => { const c = await api('/api/admin/content'); draft.status = c.draft.status; draft.updatedAt = c.draft.updatedAt; }, (msg) => { toast(msg, 'danger', 6000); $$('[data-load]', main).forEach((b) => { b.disabled = true; }); });
          if (fresh) applyDraftState();
        }
      }
    }
    const r = ev.target.closest('[data-restore]');
    if (r) {
      const restoreVersion = r.dataset.restore; // 단추를 누른 순간의 버전 번호 (확인창을 띄우기 전)
      const basePublishedVersion = publishedVersion; // 단추를 누른 순간 화면이 보여 주는 지금 게시 버전 (그 사이 다른 관리자가 게시했으면 서버가 409 published_changed 로 막는다)
      if (!(await confirmDialog({ title: `v${restoreVersion}으로 바로 되돌릴까요?`, message: '홈페이지가 즉시 이 버전으로 바뀌어요. (새 버전 번호로 기록되고, 지금 게시 중인 버전도 이력에 남아요)', okLabel: '복원 게시', danger: true }))) return;
      try { const x = await api(`/api/admin/content/versions/${restoreVersion}/restore`, { method: 'POST', body: { basePublishedVersion } }); toast(`v${x.version}으로 복원 게시했어요.`, 'ok'); ctx.navigate('/admin/history', { replace: true }); } catch (err) {
        if (err.code === 'published_changed') {
          // 그 사이 게시 버전이 바뀌었다: 복원하지 않았다. 게시 버전 표만 서버의 지금 상태로 다시 읽는다 (읽지 못하면 어느 버전이 게시 중인지 모르니 [바로 복원 게시] 를 잠근다).
          toast('그 사이 다른 관리자가 게시해서 복원하지 않았어요. 게시 버전 표를 서버의 지금 상태로 다시 읽어요.', 'danger', 6000);
          await rereadAfterWrite(reloadVersions, (msg) => { toast(msg, 'danger', 6000); $$('[data-restore]', main).forEach((b) => { b.disabled = true; }); });
        } else toast(err.message, 'danger');
      }
    }
  });

  if (!adm.can('audit.view')) return;
  const state = { q: '', action: '', page: 1 };
  // 읽기는 가장 나중에 보낸 요청의 응답만 그린다 (늦게 온 옛 응답이 지금 조건의 목록을 덮지 못하게, 늦은 옛 요청의 오류도 알리지 않는다).
  const readLatest = createLatestRead();
  async function loadAudit() {
    const qs = new URLSearchParams({ page: state.page, ...(state.q ? { q: state.q } : {}), ...(state.action ? { action: state.action } : {}) });
    const got = await readLatest(() => api(`/api/admin/audit?${qs}`));
    if (got.stale) return;
    const r = got.value;
    $('[data-read-error]', main).hidden = true;
    $('[data-audit]', main).innerHTML = r.items.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>시각</th><th>누가</th><th>작업</th><th>대상</th><th>내용</th></tr></thead><tbody>
      ${r.items.map((x) => `<tr><td>${fmtDate(x.createdAt, true)}</td><td>${esc(x.actorName || (x.actorType === 'system' ? '시스템' : '-'))}</td><td><code>${esc(x.action)}</code></td><td>${esc([x.targetType, x.targetId].filter(Boolean).join(' #'))}</td><td class="small muted" style="max-width:360px;word-break:break-all">${esc(JSON.stringify(x.detail)).slice(0, 160)}</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted small">기록이 없어요.</p>';
    const pages = Math.ceil(r.total / r.pageSize);
    $('[data-pager]', main).innerHTML = pages > 1 ? Array.from({ length: Math.min(pages, 12) }, (_, i) => `<button type="button" data-page="${i + 1}"${i + 1 === state.page ? ' aria-current="page"' : ''}>${i + 1}</button>`).join('') : '';
  }
  // 검색·쪽 넘기기의 읽기가 실패하면 알림을 띄우고 표 위에 남긴다 (조건은 새 값인데 표는 옛 결과로 조용히 남지 않게).
  async function loadAuditWithAlert() {
    try { await loadAudit(); } catch (err) {
      if (!ctx.isActive()) return;
      if (isAccountChanged(err)) return; // 계정이 바뀌어 잠긴 화면: 안내를 더 띄우지 않는다
      toast(err.message, 'danger');
      const note = $('[data-read-error]', main);
      note.textContent = `불러오지 못했어요. 아래 표는 이전 조건의 결과예요. (${err.message})`;
      note.hidden = false;
    }
  }
  const form = $('[data-filter]', main);
  form.addEventListener('input', debounce(() => { state.q = form.q.value.trim(); state.action = form.action.value; state.page = 1; loadAuditWithAlert(); }, 300));
  $('[data-pager]', main).addEventListener('click', (ev) => { const b = ev.target.closest('[data-page]'); if (b) { state.page = Number(b.dataset.page); loadAuditWithAlert(); } });
  await loadAudit();
}
