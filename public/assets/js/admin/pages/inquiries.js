// 문의 — 홈페이지 문의 폼으로 들어온 글, 상태 변경
import { api } from '../../common/api.js';
import { $, $$, esc, toast, fmtDate } from '../../common/dom.js';
import { createLatestRead, createInFlight, isConflictError, rereadAfterWrite } from '../../../../shared/edit-guard.js';

export async function render(ctx) {
  const { main, adm } = ctx;
  const canEdit = adm.can('inquiries.manage');
  const readLatest = createLatestRead(); // 가장 나중에 보낸 읽기의 응답만 그린다
  // 상태 바꾸기는 한 번에 하나만 보낸다. 줄마다 목록에서 받은 updated_at 을 기준값(baseUpdatedAt)으로 함께 보내고, 성공하면 서버가 돌려준 새 값으로 바꿔 둔다.
  // 서버가 그 사이 바뀌었다고(409) 하면 목록을 다시 읽어 그린다. 다시 읽기마저 실패하면 옛 목록의 칸을 모두 잠그고 안내를 남긴다.
  const gate = createInFlight();
  let locked = false;
  const setBusy = (on) => { if (!locked) $$('[data-status]', main).forEach((el) => { el.disabled = on; }); };
  function lockScreen(message) {
    locked = true;
    $$('[data-status]', main).forEach((el) => { el.disabled = true; });
    if (!$('[data-stale]', main)) $('.page-head', main).insertAdjacentHTML('afterend', `<div class="lock-banner lock-banner-accent" data-stale>${esc(message)}</div>`);
  }
  async function load() {
    const got = await readLatest(() => api('/api/admin/inquiries'));
    if (got.stale) return;
    if (!ctx.isActive()) return; // 화면을 떠난 뒤의 응답은 그리지 않는다
    const { items } = got.value;
    main.innerHTML = `<div class="page-head"><div><h1>문의</h1><p>홈페이지 아래 [문의하기]로 들어온 글이에요. 답변은 남겨진 연락처로 직접 해 주세요.</p></div></div>
    ${items.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>받은 날</th><th>이름</th><th>연락처</th><th>내용</th><th>상태</th></tr></thead><tbody>
      ${items.map((q) => `<tr><td class="small">${fmtDate(q.created_at, true)}</td><td><b>${esc(q.name)}</b></td><td>${esc(q.contact)}</td><td style="max-width:420px;white-space:pre-line">${esc(q.message)}</td>
        <td>${canEdit ? `<select class="input input-inline" data-status="${q.id}" data-prev="${esc(q.status)}" data-base="${esc(q.updated_at)}" aria-label="상태">${[['new', '새 문의'], ['in_progress', '답변 중'], ['done', '완료']].map(([k, v]) => `<option value="${k}"${q.status === k ? ' selected' : ''}>${v}</option>`).join('')}</select>` : esc(q.status)}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty"><p class="empty-title">아직 문의가 없어요</p></div>'}`;
  }
  main.addEventListener('change', async (ev) => {
    const s = ev.target.closest('[data-status]');
    if (!s) return;
    if (!gate.tryStart()) { s.value = s.dataset.prev; return; }
    const sent = s.value; // 보낸 값은 기다리기 전에 잡아 둔다 (성공하면 이 값이 서버에 있는 값이다)
    setBusy(true); // 요청 중에는 모든 상태 칸을 잠가 변경이 겹치지 않게 한다
    try {
      const res = await api(`/api/admin/inquiries/${s.dataset.status}`, { method: 'PUT', body: { status: sent, baseUpdatedAt: Number(s.dataset.base) } });
      s.dataset.prev = sent; // 서버에 있는 값이 바뀌었다
      s.dataset.base = String(res.updatedAt); // 같은 줄을 이어서 바꿀 때의 기준값
      toast('상태를 바꿨어요.', 'ok');
    } catch (err) {
      s.value = s.dataset.prev; // 바꾸지 못했으니 칸이 새 값을 보여 주면 안 된다: 서버에 있는 값으로 되돌린다
      toast(err.message, 'danger', 6000);
      // 그 사이 바뀌었다(409)거나 문의가 없다(404)면 줄의 값이 옛 것이다: 목록을 서버의 지금 상태로 다시 읽어 그린다.
      if (isConflictError(err) || err.status === 404) await rereadAfterWrite(load, (msg) => { toast(msg, 'danger', 6000); lockScreen(msg); });
    } finally { gate.end(); setBusy(false); }
  });
  await load();
}
