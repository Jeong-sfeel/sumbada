// 게시 승인 — 홈페이지 초안 승인 요청·승인·반려·취소, 승인 대기 게시글
import { api } from '../../common/api.js';
import { $, $$, esc, toast, fmtDate, h, openDialog } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { POST_CATEGORIES } from '../../../../shared/labels.js';
import { createInFlight, createFormLock, isStaleRefusal, isAccountChanged } from '../../../../shared/edit-guard.js';
import { freezeWithNotice } from '../dialog-guard.js';

// 서버의 거절 문장을 알린다. request_invalid·post_invalid (되돌린 백업의 대기 요청·글이 지금의 입력 규칙에 걸림) 의 문장은 어디가 문제인지와 할 일을 함께 말하므로 오래 (15초) 보여 준다.
const reportError = (err) => toast(err.message, 'danger', ['request_invalid', 'post_invalid'].includes(err.code) ? 15000 : 5000);

/**
 * 메모·사유를 받는 창. 요청(send)은 이 창 안에서 보낸다: 요청이 끝나기 전에는 창을 닫지 않고 (그동안 칸과 단추는 잠긴다), 성공하면 닫는다.
 * 그 사이 요청·초안이 바뀌어 거절되면 (409·404) 창을 닫지 않고 잠근 채 안내한다: 적던 메모·사유는 읽고 복사할 수 있고, 사용자가 닫는다.
 * 그 밖의 거절 (입력 규칙 등) 은 알리고 창을 풀어 둔다 (고쳐서 다시 보낼 수 있다).
 * 돌려주는 값: 'sent' (보냈다), 'stale' (그 사이 바뀌어 거절됐다), 'cancel' (사용자가 보내지 않고 닫았다).
 */
function askText(title, label, { required = true, okLabel = '확인', send } = {}) {
  return new Promise((resolve) => {
    const dlg = h(`<dialog class="modal"><form class="modal-inner" data-f><button class="modal-close" type="button" data-x aria-label="닫기">×</button>
      <h2 class="modal-title">${esc(title)}</h2><div class="form-row"><label class="field-label" for="t">${esc(label)}</label><textarea class="input" id="t" maxlength="300" rows="3"></textarea></div>
      <div class="modal-actions"><button class="btn btn-ghost btn-sm" type="button" data-x>취소</button><button class="btn btn-primary btn-sm" type="submit">${esc(okLabel)}</button></div></form></dialog>`);
    const form = dlg.querySelector('[data-f]');
    const lock = createFormLock(form);
    let out = 'cancel';
    let pending = null; // 보내는 중인 요청 (끝나기 전에 창이 닫혀도 결과를 부른 쪽에 알려야 한다)
    // 요청을 보내는 동안에는 ESC·[닫기]·[취소] 로 닫지 않는다. 바깥 눌러 닫기(openDialog 의 dialog.close())는 막을 수 없어서, 그때는 close 처리기가 요청이 끝나기를 기다린 뒤에 결과를 알린다.
    dlg.addEventListener('cancel', (ev) => { if (lock.busy) ev.preventDefault(); });
    dlg.addEventListener('click', (ev) => { if (ev.target.closest('[data-x]') && !lock.busy) dlg.close(); });
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (lock.busy || lock.frozen) return;
      const v = dlg.querySelector('#t').value.trim(); // 잠그기 전에 읽는다
      if (required && !v) { toast('내용을 적어 주세요.', 'info'); return; }
      lock.setBusy(true);
      pending = (async () => {
        try {
          await send(v);
          out = 'sent';
          dlg.close();
        } catch (err) {
          reportError(err);
          if (isStaleRefusal(err)) { out = 'stale'; freezeWithNotice(form, lock, err); }
        } finally { lock.setBusy(false); }
      })();
    });
    dlg.addEventListener('close', async () => { dlg.remove(); if (pending) await pending; resolve(out); });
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
      <p class="muted mt-3">게시본(v${c.published.version})과 다른 곳: <b>${c.diff.length}군데</b> · 마지막 변경 ${fmtDate(d.updatedAt, true)} ${esc(d.updatedByName || '')}</p>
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
      ${pendingPosts.length ? `<div class="table-wrap mt-3"><table class="table"><thead><tr><th>분류</th><th>제목</th><th>변경</th><th></th></tr></thead><tbody>
        ${pendingPosts.map((p) => `<tr><td>${esc(POST_CATEGORIES[p.category])}</td><td><b>${esc(p.title)}</b><div class="small muted">${esc(p.body.slice(0, 60))}</div></td><td>${fmtDate(p.updatedAt, true)}</td>
          <td><div class="row-actions"><a class="btn btn-ghost btn-xs" href="/admin/posts?id=${p.id}">열기</a>${adm.can('posts.publish') ? `<button class="btn btn-primary btn-xs" type="button" data-post-ok="${p.id}">승인</button><button class="btn btn-ghost btn-xs" type="button" data-post-no="${p.id}">반려</button>` : ''}</div></td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted small mt-2">대기 중인 게시글이 없어요.</p>'}</div>` : ''}`;

  const reload = () => ctx.navigate('/admin/approvals', { replace: true });
  // 이 화면을 그릴 때 본 대기 글의 확인값 (승인·반려 때 함께 보낸다)
  const seenHash = (id) => pendingPosts.find((p) => p.id === Number(id))?.requestHash;
  // 요청은 한 번에 하나만 보낸다 (두 번 눌러도 같은 요청이 두 번 나가지 않는다). 요청 중에는 이 화면의 단추를 모두 잠근다.
  const gate = createInFlight();
  const setButtons = (on) => { $$('button', main).forEach((b) => { b.disabled = on; }); };
  main.addEventListener('click', async (ev) => {
    const t = ev.target;
    if (!t.closest('[data-request], [data-self], [data-approve], [data-reject], [data-cancel], [data-post-ok], [data-post-no]')) return;
    if (!gate.tryStart()) return;
    setButtons(true);
    // 기준값과 번호는 단추를 누른 순간 (메모 창·요청을 띄우기 전) 에 잡는다: 그 값이 간다.
    const seen = { updatedAt: d.updatedAt, requestHash: d.requestHash };
    const ok = t.closest('[data-post-ok]');
    const no = t.closest('[data-post-no]');
    try {
      if (t.closest('[data-request]')) {
        // 이 화면이 본 초안의 수정 시각을 함께 보낸다 (그 사이 다른 관리자가 초안을 바꿨으면 서버가 요청하지 않고 409 로 알려 준다).
        const out = await askText('승인 요청', '무엇을 바꿨는지 메모 (선택)', {
          required: false, okLabel: '요청하기',
          send: async (memo) => { await api('/api/admin/content/request', { method: 'POST', body: { memo, baseUpdatedAt: seen.updatedAt } }); toast('승인을 요청했어요.', 'ok'); },
        });
        if (out !== 'cancel') reload();
        return;
      }
      if (t.closest('[data-self]')) {
        // 요청 단계에서 화면이 본 초안과 같은지 확인하므로, 승인에는 요청 응답의 확인값을 그대로 보낸다.
        const q = await api('/api/admin/content/request', { method: 'POST', body: { memo: '', baseUpdatedAt: seen.updatedAt } });
        let r;
        // 요청은 이미 성공했다 (초안은 승인 대기). 승인이 실패해도 이 화면은 옛 '초안' 상태라서 오류를 알린 뒤 화면을 새로 읽어 보여 준다.
        try { r = await api('/api/admin/content/approve', { method: 'POST', body: { requestHash: q.requestHash } }); } catch (err) { reportError(err); if (!isAccountChanged(err)) reload(); return; }
        toast(`v${r.version}으로 게시했어요.`, 'ok');
        reload();
        return;
      }
      if (t.closest('[data-approve]')) {
        // 이 화면에서 본 요청의 확인값을 함께 보낸다 (그 사이 요청이 바뀌었으면 서버가 게시하지 않고 409 로 알려 준다).
        const r = await api('/api/admin/content/approve', { method: 'POST', body: { requestHash: seen.requestHash } });
        toast(`승인했어요. 홈페이지가 v${r.version}으로 바뀌었어요.`, 'ok');
        reload();
        return;
      }
      if (t.closest('[data-reject]')) {
        const out = await askText('반려', '반려 사유 (편집자에게 보여요)', {
          okLabel: '반려하기',
          send: async (comment) => { await api('/api/admin/content/reject', { method: 'POST', body: { comment, requestHash: seen.requestHash } }); toast('반려했어요.', 'ok'); },
        });
        if (out !== 'cancel') reload();
        return;
      }
      if (t.closest('[data-cancel]')) {
        // 이 화면에서 본 요청의 확인값을 함께 보낸다 (그 사이 요청이 바뀌었으면 서버가 취소하지 않고 409 로 알려 준다).
        await api('/api/admin/content/cancel', { method: 'POST', body: { requestHash: seen.requestHash } });
        // 그 사이 새 요청이 올라왔는지는 아직 모른다: 다시 수정할 수 있다고는 말하지 않고, 다시 그린 화면이 지금 상태를 보여 준다.
        toast('요청을 취소했어요.', 'ok');
        reload();
        return;
      }
      if (ok) {
        const postId = ok.dataset.postOk;
        const requestHash = seenHash(postId);
        await api(`/api/admin/posts/${postId}/approve`, { method: 'POST', body: { requestHash } });
        toast('게시글을 게시했어요.', 'ok');
        reload();
        return;
      }
      if (no) {
        const postId = no.dataset.postNo;
        const requestHash = seenHash(postId);
        const out = await askText('게시글 반려', '반려 사유', {
          okLabel: '반려하기',
          send: async (comment) => { await api(`/api/admin/posts/${postId}/reject`, { method: 'POST', body: { comment, requestHash } }); toast('반려했어요.', 'ok'); },
        });
        if (out !== 'cancel') reload();
      }
    } catch (err) {
      reportError(err);
      // request_invalid·post_invalid 의 문장은 오래 보여 준다 (reportError). 아래 다시 그리기가 토스트를 지우지 않는다 (토스트는 화면 본문 밖에 있다).
      // 409 (그 사이 요청·초안·글이 바뀌었거나 이미 승인·반려·취소됐다: request_changed, draft_changed, post_changed, not_pending, already_pending, snapshot_mismatch …) 와 404 (글이 그 사이 없어졌다) → 이 화면의 카드와 버튼은 옛 상태다. 코드를 가리지 않고 서버의 지금 상태를 다시 그린다.
      // 이 화면에는 고치던 입력이 없다 (메모·반려 사유 창은 거절되면 창 안에 글을 남긴 채 잠기고, 닫을 때 다시 그린다). 통신 실패 같은 다른 오류는 알리기만 한다.
      if (isStaleRefusal(err)) reload();
    } finally { gate.end(); setButtons(false); }
  });
}
