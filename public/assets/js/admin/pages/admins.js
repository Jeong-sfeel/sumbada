// 관리자 계정 — 추가(임시 비밀번호 한 번만 표시), 역할 변경, 잠금 해제, 비밀번호 초기화
import { api } from '../../common/api.js';
import { $, $$, esc, toast, fmtDate, h, openDialog, confirmDialog } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { createLatestRead, createInFlight, createFormLock, isStaleRefusal, rereadAfterWrite } from '../../../../shared/edit-guard.js';

const ROLES = { owner: '최고관리자', publisher: '승인자', editor: '편집자', moderator: '운영자' };
const ROLE_DESC = {
  owner: '모든 기능 + 관리자 계정·설정·백업 복원',
  publisher: '편집 + 승인·게시·복원, 회원은 보기만',
  editor: '홈페이지·게시판 편집과 승인 요청 (게시는 못 함)',
  moderator: '회원·신고·문의 처리, 인증 코드 조회',
};

function showTemp(title, pw) {
  const dlg = h(`<dialog class="modal"><div class="modal-inner"><button class="modal-close" type="button" data-x aria-label="닫기">×</button>
    <h2 class="modal-title">${esc(title)}</h2><p class="muted">이 임시 비밀번호는 <b>지금 한 번만</b> 보여요. 본인에게 안전하게 전달하세요. 첫 로그인 때 바꾸게 돼요.</p>
    <p class="temp-pw mt-4">${esc(pw)}</p><div class="modal-actions"><button class="btn btn-primary btn-sm" type="button" data-x>확인했어요</button></div></div></dialog>`);
  dlg.addEventListener('click', (ev) => { if (ev.target.closest('[data-x]')) dlg.close(); });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.appendChild(dlg);
  openDialog(dlg);
}

export async function render(ctx) {
  const { main, adm } = ctx;
  main.innerHTML = `<div class="page-head"><div><h1>관리자 계정</h1><p>역할마다 할 수 있는 일이 달라요.</p></div><div class="page-actions"><button class="btn btn-primary btn-sm" type="button" data-new>${ICONS.plus} 관리자 추가</button></div></div>
    <div class="card card-flat mb-5"><dl class="kv">${Object.entries(ROLES).map(([k, v]) => `<dt><b>${v}</b></dt><dd>${ROLE_DESC[k]}</dd>`).join('')}</dl></div>
    <p class="error-text" data-read-error role="alert" hidden></p>
    <div data-table></div>`;
  // 읽기는 가장 나중에 보낸 요청의 응답만 그린다 (늦게 온 옛 응답이 지금 조건의 목록을 덮지 못하게, 늦은 옛 요청의 오류도 알리지 않는다).
  const readLatest = createLatestRead();
  async function load() {
    const got = await readLatest(() => api('/api/admin/admins'));
    if (got.stale) return;
    const { items } = got.value;
    $('[data-read-error]', main).hidden = true;
    $('[data-table]', main).innerHTML = `<div class="table-wrap"><table class="table"><thead><tr><th>아이디</th><th>이름</th><th>역할</th><th>상태</th><th>마지막 로그인</th><th></th></tr></thead><tbody>
      ${items.map((a) => `<tr><td class="num"><b>${esc(a.username)}</b>${a.id === adm.admin.id ? ' <span class="badge badge-line">나</span>' : ''}</td><td>${esc(a.displayName)}</td>
        <td><select class="input input-inline" data-role="${a.id}" data-saved="${a.role}" aria-label="역할">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}"${a.role === k ? ' selected' : ''}>${v}</option>`).join('')}</select></td>
        <td>${a.locked ? '<span class="badge badge-soft">잠김</span>' : ''}${a.mustChangePassword ? ' <span class="badge badge-warn">비밀번호 변경 필요</span>' : ''}${!a.locked && !a.mustChangePassword ? '<span class="badge badge-ok">정상</span>' : ''}</td>
        <td class="small">${a.lastLoginAt ? fmtDate(a.lastLoginAt, true) : '-'}</td>
        <td><div class="row-actions">${a.locked ? `<button class="btn btn-ghost btn-xs" type="button" data-unlock="${a.id}">잠금 해제</button>` : ''}<button class="btn btn-ghost btn-xs" type="button" data-reset="${a.id}" data-username="${esc(a.username)}">비밀번호 초기화</button></div></td></tr>`).join('')}
    </tbody></table></div>`;
  }
  // 쓰기가 성공한 뒤의 다시 읽기: 실패하면 표는 옛 상태라는 안내(STALE_MESSAGE)를 표 위에 남기고 false 를 돌려준다.
  async function reloadAfterWrite() {
    return rereadAfterWrite(load, (msg) => {
      if (!ctx.isActive()) return;
      toast(msg, 'danger', 6000);
      const note = $('[data-read-error]', main);
      note.textContent = msg;
      note.hidden = false;
    });
  }
  // 쓰기는 한 번에 하나만 보낸다 (역할 변경·잠금 해제·비밀번호 초기화). 요청 중에는 역할 칸과 표의 단추를 모두 잠근다.
  const gate = createInFlight();
  const setBusy = (on) => { $$('[data-role], [data-unlock], [data-reset], [data-new]', main).forEach((el) => { el.disabled = on; }); };
  main.addEventListener('change', async (ev) => {
    const r = ev.target.closest('[data-role]');
    if (!r) return;
    const id = r.dataset.role;
    const sent = r.value; // 보낼 값과 화면이 그린 값(기준값)은 기다리기 전에 잡는다
    const baseRole = r.dataset.saved;
    if (!gate.tryStart()) { r.value = r.dataset.saved; return; }
    setBusy(true);
    try {
      // 바꾼 칸(역할)만 보낸다: 이름은 목록에서 읽은 옛 값이므로 실어 보내지 않는다 (그 사이 다른 관리자가 이름을 바꿨어도 되돌리지 않는다).
      await api(`/api/admin/admins/${id}`, { method: 'PUT', body: { role: sent, baseRole } }); // baseRole: 그 사이 다른 관리자가 같은 계정의 역할을 바꿨으면 서버가 409 admin_changed 로 거절한다
      r.dataset.saved = sent; // 서버에 있는 값
      toast('역할을 바꿨어요.', 'ok');
    } catch (err) {
      toast(err.code === 'admin_changed' ? '그 사이 다른 관리자가 이 계정의 역할을 바꿔서 저장하지 않았어요. 표를 서버의 지금 상태로 다시 읽어요.' : err.message, 'danger', err.code === 'admin_changed' ? 6000 : undefined);
      // 거절됐다: 서버의 지금 표를 다시 읽어 그린다. 읽지 못하면 칸을 서버에 있는 값으로 되돌린다 (거절된 새 값이 남지 않게).
      const fresh = await reloadAfterWrite();
      if (!fresh && r.isConnected) r.value = r.dataset.saved;
    } finally { gate.end(); setBusy(false); }
  });

  function openAdd() {
    const dlg = h(`<dialog class="modal"><form class="modal-inner" data-f><button class="modal-close" type="button" data-x aria-label="닫기">×</button><h2 class="modal-title">관리자 추가</h2>
      <div class="fb mt-3"><div class="fb-field"><label for="au">아이디 (영문 소문자·숫자·_ 3~20자)</label><input class="input" id="au" type="text" name="username" pattern="[a-z0-9_]{3,20}" required></div>
      <div class="fb-field"><label for="an">이름</label><input class="input" id="an" type="text" name="displayName" maxlength="20" required></div>
      <div class="fb-field"><label for="ar">역할</label><select class="input" id="ar" name="role">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}"${k === 'editor' ? ' selected' : ''}>${v} — ${ROLE_DESC[k]}</option>`).join('')}</select></div></div>
      <div class="modal-actions"><button class="btn btn-ghost btn-sm" type="button" data-x>취소</button><button class="btn btn-primary btn-sm" type="submit">추가</button></div></form></dialog>`);
    const form = dlg.querySelector('[data-f]');
    const lock = createFormLock(form); // 요청 중에는 이 폼의 모든 칸을 잠근다
    dlg.addEventListener('click', (e) => { if (e.target.closest('[data-x]')) dlg.close(); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (lock.busy) return;
      const f = e.target;
      const body = { username: f.username.value.trim(), displayName: f.displayName.value.trim(), role: f.role.value }; // 잠그기 전에 읽는다
      lock.setBusy(true);
      try {
        const x = await api('/api/admin/admins', { method: 'POST', body });
        dlg.close();
        showTemp(`${x.admin.username} 계정을 만들었어요`, x.tempPassword);
        await reloadAfterWrite();
      } catch (err) { toast(err.message, 'danger'); } finally { lock.setBusy(false); } // 아이디가 이미 있는 것 같은 거절은 창을 둔 채 고쳐서 다시 보낸다
    });
    dlg.addEventListener('close', () => dlg.remove());
    document.body.appendChild(dlg);
    openDialog(dlg);
  }

  main.addEventListener('click', async (ev) => {
    const t = ev.target;
    if (t.closest('[data-new]')) { openAdd(); return; }
    const u = t.closest('[data-unlock]');
    const r = t.closest('[data-reset]');
    if (!u && !r) return;
    // 번호와 이름은 단추를 누른 순간 (확인창을 띄우기 전) 에 잡는다.
    const unlockId = u?.dataset.unlock;
    const resetId = r?.dataset.reset;
    const resetName = r?.dataset.username;
    if (resetId && !(await confirmDialog({ title: `${resetName} 비밀번호를 초기화할까요?`, message: '지금 로그인된 곳에서는 모두 로그아웃되고, 임시 비밀번호가 만들어져요.', okLabel: '초기화' }))) return;
    if (!gate.tryStart()) return;
    setBusy(true);
    try {
      if (unlockId) { await api(`/api/admin/admins/${unlockId}/unlock`, { method: 'POST' }); toast('잠금을 풀었어요.', 'ok'); await reloadAfterWrite(); }
      if (resetId) {
        const x = await api(`/api/admin/admins/${resetId}/reset-password`, { method: 'POST' });
        showTemp('임시 비밀번호', x.tempPassword);
        await reloadAfterWrite();
      }
    } catch (err) {
      toast(err.message, 'danger');
      if (isStaleRefusal(err)) await reloadAfterWrite(); // 그 계정이 그 사이 없어졌다 (404): 표를 서버의 지금 상태로 다시 읽는다
    } finally { gate.end(); setBusy(false); }
  });
  await load();
}
