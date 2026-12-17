// 신고 — 처리 대기열, 처리(경고·정지·무혐의)와 메모
import { api } from '../../common/api.js';
import { $, $$, esc, toast, fmtDate, h, openDialog } from '../../common/dom.js';
import { REPORT_REASONS } from '../../../../shared/labels.js';
import { createLatestRead, createInFlight, createFormLock, isStaleRefusal, rereadAfterWrite, isAccountChanged } from '../../../../shared/edit-guard.js';
import { freezeWithNotice } from '../dialog-guard.js';

const STATUS = { received: '<span class="badge badge-warn">접수</span>', in_progress: '<span class="badge badge-soft">처리 중</span>', done: '<span class="badge badge-ok">완료</span>' };
const ACTION = { warn: '경고', suspend: '이용 정지', dismiss: '무혐의' };

export async function render(ctx) {
  const { main, adm } = ctx;
  let status = 'received';
  main.innerHTML = `<div class="page-head"><div><h1>신고</h1><p>${adm.can('reports.manage') ? `회원이 보낸 신고를 확인하고 조치해요. 조치를 '이용 정지'로 바꿔 저장하면 해당 회원이 바로 정지돼요 (이미 '이용 정지'로 처리한 신고를 다시 저장해도 정지를 다시 걸지 않아요). 경고·무혐의는 기록만 남고 회원에게 알림이 가지 않아요.` : '회원이 보낸 신고를 볼 수 있어요. 조치는 운영자와 최고관리자가 해요.'}</p></div></div>
    <div class="tabs mb-4" role="tablist">${[['received', '접수'], ['in_progress', '처리 중'], ['done', '완료'], ['', '전체']].map(([k, v]) => `<button class="tab" type="button" role="tab" aria-selected="${k === status}" data-tab="${k}">${v}</button>`).join('')}</div>
    <div data-table></div>`;
  let items = [];
  // 읽기는 가장 나중에 보낸 요청의 응답만 그린다 (늦게 온 옛 응답이 지금 조건의 목록을 덮지 못하게, 늦은 옛 요청의 오류도 알리지 않는다).
  const readLatest = createLatestRead();
  // 처리 저장은 한 번에 하나만 보낸다. 신고를 저장할 때는 목록에서 받은 updated_at 을 기준값(baseUpdatedAt)으로 함께 보낸다.
  // 서버가 그 사이 바뀌었다(409)·신고가 없다(404)고 하면 창을 닫지 않는다: 적은 메모를 읽고 복사할 수 있게 창을 잠근 채 안내를 남기고, 사용자가 닫으면 목록을 다시 읽어 그린다. 다시 읽기마저 실패하면 옛 목록의 단추를 모두 잠그고 안내를 남긴다.
  const gate = createInFlight();
  function lockScreen(message) {
    $$('button', main).forEach((b) => { b.disabled = true; });
    if (!$('[data-stale]', main)) $('.page-head', main).insertAdjacentHTML('afterend', `<div class="lock-banner lock-banner-accent" data-stale>${esc(message)}</div>`);
  }
  const reread = () => rereadAfterWrite(load, (msg) => { toast(msg, 'danger', 6000); lockScreen(msg); });
  // 탭을 바꿀 때의 읽기가 실패하면 알리고 표 자리에 안내를 둔다 (옛 탭의 표가 그대로 남아 새 탭의 것처럼 보이지 않게).
  async function loadTab() {
    try { await load(); } catch (err) {
      if (!ctx.isActive()) return;
      if (isAccountChanged(err)) return; // 잠긴 화면의 표를 '불러오지 못했어요' 로 바꾸지 않는다
      toast(err.message, 'danger', 6000);
      $('[data-table]', main).innerHTML = '<div class="empty"><p class="empty-desc">불러오지 못했어요. 잠시 뒤 탭을 다시 눌러 주세요.</p></div>';
    }
  }
  async function load() {
    const got = await readLatest(() => api(`/api/admin/reports${status ? `?status=${status}` : ''}`));
    if (got.stale) return;
    if (!ctx.isActive()) return; // 화면을 떠난 뒤의 응답은 그리지 않는다
    items = got.value.items;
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
    const form = dlg.querySelector('[data-f]');
    const lock = createFormLock(form); // 저장하는 동안 이 폼의 모든 칸을 잠근다 (닫기 단추는 빼고)
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      if (lock.frozen || !gate.tryStart()) return;
      const body = { status: f.status.value, action: f.action.value || null, note: f.note.value.trim(), baseUpdatedAt: r.updated_at }; // 잠그기 전에 읽는다
      lock.setBusy(true);
      try {
        await api(`/api/admin/reports/${r.id}`, { method: 'PUT', body });
        toast('처리했어요.', 'ok');
        dlg.close();
        await reread();
      } catch (err) {
        toast(err.message, 'danger', 6000);
        // 그 사이 바뀌었다(409)거나 신고가 없다(404)면 이 창의 값은 옛 것이다: 창을 닫지 않고 잠근 채 안내한다. 목록은 창을 닫을 때 다시 읽는다 (사용자가 이미 창을 닫았으면 지금 읽는다).
        if (isStaleRefusal(err)) { freezeWithNotice(f, lock, err); if (!dlg.isConnected) await reread(); }
      } finally { gate.end(); lock.setBusy(false); }
    });
    dlg.addEventListener('close', () => { dlg.remove(); if (lock.frozen) reread(); });
    document.body.appendChild(dlg);
    openDialog(dlg);
  }
  main.addEventListener('click', (ev) => {
    const t = ev.target.closest('[data-tab]');
    if (t) { status = t.dataset.tab; $$('[data-tab]', main).forEach((b) => b.setAttribute('aria-selected', String(b === t))); loadTab(); }
    const hd = ev.target.closest('[data-handle]');
    if (hd) handle(items.find((x) => x.id === Number(hd.dataset.handle)));
  });
  await load();
}
