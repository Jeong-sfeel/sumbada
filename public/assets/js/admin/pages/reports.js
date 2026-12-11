// 신고 — 처리 대기열, 처리(경고·정지·무혐의)와 메모
import { api } from '../../common/api.js';
import { $, $$, esc, toast, fmtDate, h, openDialog } from '../../common/dom.js';
import { REPORT_REASONS } from '../../../../shared/labels.js';

const STATUS = { received: '<span class="badge badge-warn">접수</span>', in_progress: '<span class="badge badge-soft">처리 중</span>', done: '<span class="badge badge-ok">완료</span>' };
const ACTION = { warn: '경고', suspend: '이용 정지', dismiss: '무혐의' };

export async function render(ctx) {
  const { main, adm } = ctx;
  let status = 'received';
  main.innerHTML = `<div class="page-head"><div><h1>신고</h1><p>회원이 보낸 신고를 확인하고 조치해요. '이용 정지'를 고르면 해당 회원이 바로 정지돼요.</p></div></div>
    <div class="tabs mb-4" role="tablist">${[['received', '접수'], ['in_progress', '처리 중'], ['done', '완료'], ['', '전체']].map(([k, v]) => `<button class="tab" type="button" role="tab" aria-selected="${k === status}" data-tab="${k}">${v}</button>`).join('')}</div>
    <div data-table></div>`;
  let items = [];
  async function load() {
    items = (await api(`/api/admin/reports${status ? `?status=${status}` : ''}`)).items;
    $('[data-table]', main).innerHTML = items.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>접수</th><th>신고한 회원</th><th>대상</th><th>사유</th><th>내용</th><th>상태</th><th>조치</th><th></th></tr></thead><tbody>
      ${items.map((r) => `<tr><td class="small">${fmtDate(r.created_at, true)}</td><td>${esc(r.reporter || '-')}</td><td><b>${esc(r.target || '-')}</b>${r.target_status === 'suspended' ? ' <span class="badge badge-soft">정지</span>' : ''}</td><td>${esc(REPORT_REASONS[r.reason] || r.reason)}</td>
        <td class="small" style="max-width:260px">${esc(r.detail || '-')}</td><td>${STATUS[r.status]}</td><td class="small">${r.action ? esc(ACTION[r.action]) : '-'}${r.admin_note ? `<div class="muted">${esc(r.admin_note)}</div>` : ''}</td>
        <td>${adm.can('reports.manage') ? `<button class="btn btn-ghost btn-xs" type="button" data-handle="${r.id}">처리</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty"><p class="empty-desc">신고가 없어요.</p></div>';
  }
  function handle(r) {
    const dlg = h(`<dialog class="modal"><form class="modal-inner" data-f><button class="modal-close" type="button" data-x aria-label="닫기">×</button>
      <h2 class="modal-title">신고 #${r.id} 처리</h2><p class="muted">${esc(r.reporter || '')} → ${esc(r.target || '')} · ${esc(REPORT_REASONS[r.reason] || r.reason)}</p>
      <div class="fb mt-4">
        <div class="fb-field"><label for="rs">상태</label><select class="input" id="rs" name="status">${Object.entries({ received: '접수', in_progress: '처리 중', done: '완료' }).map(([k, v]) => `<option value="${k}"${r.status === k ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="fb-field"><label for="ra">조치</label><select class="input" id="ra" name="action"><option value="">(없음)</option>${Object.entries(ACTION).map(([k, v]) => `<option value="${k}"${r.action === k ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="fb-field"><label for="rn">메모</label><textarea class="input" id="rn" name="note" maxlength="300" rows="3">${esc(r.admin_note || '')}</textarea></div>
      </div>
      <div class="modal-actions"><button class="btn btn-ghost btn-sm" type="button" data-x>취소</button><button class="btn btn-primary btn-sm" type="submit">저장</button></div></form></dialog>`);
    dlg.addEventListener('click', (ev) => { if (ev.target.closest('[data-x]')) dlg.close(); });
    dlg.querySelector('[data-f]').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      try { await api(`/api/admin/reports/${r.id}`, { method: 'PUT', body: { status: f.status.value, action: f.action.value || null, note: f.note.value.trim() } }); toast('처리했어요.', 'ok'); dlg.close(); load(); } catch (err) { toast(err.message, 'danger'); }
    });
    dlg.addEventListener('close', () => dlg.remove());
    document.body.appendChild(dlg);
    openDialog(dlg);
  }
  main.addEventListener('click', (ev) => {
    const t = ev.target.closest('[data-tab]');
    if (t) { status = t.dataset.tab; $$('[data-tab]', main).forEach((b) => b.setAttribute('aria-selected', String(b === t))); load(); }
    const hd = ev.target.closest('[data-handle]');
    if (hd) handle(items.find((x) => x.id === Number(hd.dataset.handle)));
  });
  await load();
}
