// 문의 — 홈페이지 문의 폼으로 들어온 글, 상태 변경
import { api } from '../../common/api.js';
import { esc, toast, fmtDate } from '../../common/dom.js';

export async function render(ctx) {
  const { main, adm } = ctx;
  const { items } = await api('/api/admin/inquiries');
  const canEdit = adm.can('inquiries.manage');
  main.innerHTML = `<div class="page-head"><div><h1>문의</h1><p>홈페이지 아래 [문의하기]로 들어온 글이에요. 답변은 남겨진 연락처로 직접 해 주세요.</p></div></div>
    ${items.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>받은 날</th><th>이름</th><th>연락처</th><th>내용</th><th>상태</th></tr></thead><tbody>
      ${items.map((q) => `<tr><td class="small">${fmtDate(q.created_at, true)}</td><td><b>${esc(q.name)}</b></td><td>${esc(q.contact)}</td><td style="max-width:420px;white-space:pre-line">${esc(q.message)}</td>
        <td>${canEdit ? `<select class="input input-inline" data-status="${q.id}" aria-label="상태">${[['new', '새 문의'], ['in_progress', '답변 중'], ['done', '완료']].map(([k, v]) => `<option value="${k}"${q.status === k ? ' selected' : ''}>${v}</option>`).join('')}</select>` : esc(q.status)}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty"><p class="empty-title">아직 문의가 없어요</p></div>'}`;
  main.addEventListener('change', async (ev) => {
    const s = ev.target.closest('[data-status]');
    if (!s) return;
    try { await api(`/api/admin/inquiries/${s.dataset.status}`, { method: 'PUT', body: { status: s.value } }); toast('상태를 바꿨어요.', 'ok'); } catch (err) { toast(err.message, 'danger'); }
  });
}
