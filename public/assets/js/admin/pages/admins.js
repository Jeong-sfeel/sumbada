// 관리자 계정 — 추가(임시 비밀번호 한 번만 표시), 역할 변경, 잠금 해제, 비밀번호 초기화
import { api } from '../../common/api.js';
import { $, esc, toast, fmtDate, h, openDialog, confirmDialog } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';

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
    <div data-table></div>`;
  async function load() {
    const { items } = await api('/api/admin/admins');
    $('[data-table]', main).innerHTML = `<div class="table-wrap"><table class="table"><thead><tr><th>아이디</th><th>이름</th><th>역할</th><th>상태</th><th>마지막 로그인</th><th></th></tr></thead><tbody>
      ${items.map((a) => `<tr><td class="num"><b>${esc(a.username)}</b>${a.id === adm.admin.id ? ' <span class="badge badge-line">나</span>' : ''}</td><td>${esc(a.displayName)}</td>
        <td><select class="input input-inline" data-role="${a.id}" data-name="${esc(a.displayName)}" aria-label="역할">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}"${a.role === k ? ' selected' : ''}>${v}</option>`).join('')}</select></td>
        <td>${a.locked ? '<span class="badge badge-soft">잠김</span>' : ''}${a.mustChangePassword ? ' <span class="badge badge-warn">비밀번호 변경 필요</span>' : ''}${!a.locked && !a.mustChangePassword ? '<span class="badge badge-ok">정상</span>' : ''}</td>
        <td class="small">${a.lastLoginAt ? fmtDate(a.lastLoginAt, true) : '-'}</td>
        <td><div class="row-actions">${a.locked ? `<button class="btn btn-ghost btn-xs" type="button" data-unlock="${a.id}">잠금 해제</button>` : ''}<button class="btn btn-ghost btn-xs" type="button" data-reset="${a.id}" data-name="${esc(a.username)}">비밀번호 초기화</button></div></td></tr>`).join('')}
    </tbody></table></div>`;
  }
  main.addEventListener('change', async (ev) => {
    const r = ev.target.closest('[data-role]');
    if (!r) return;
    try { await api(`/api/admin/admins/${r.dataset.role}`, { method: 'PUT', body: { role: r.value, displayName: r.dataset.name } }); toast('역할을 바꿨어요.', 'ok'); } catch (err) { toast(err.message, 'danger'); load(); }
  });
  main.addEventListener('click', async (ev) => {
    const t = ev.target;
    try {
      const u = t.closest('[data-unlock]');
      if (u) { await api(`/api/admin/admins/${u.dataset.unlock}/unlock`, { method: 'POST' }); toast('잠금을 풀었어요.', 'ok'); load(); }
      const r = t.closest('[data-reset]');
      if (r && (await confirmDialog({ title: `${r.dataset.name} 비밀번호를 초기화할까요?`, message: '지금 로그인된 곳에서는 모두 로그아웃되고, 임시 비밀번호가 만들어져요.', okLabel: '초기화' }))) {
        const x = await api(`/api/admin/admins/${r.dataset.reset}/reset-password`, { method: 'POST' });
        showTemp('임시 비밀번호', x.tempPassword);
        load();
      }
      if (t.closest('[data-new]')) {
        const dlg = h(`<dialog class="modal"><form class="modal-inner" data-f><button class="modal-close" type="button" data-x aria-label="닫기">×</button><h2 class="modal-title">관리자 추가</h2>
          <div class="fb mt-3"><div class="fb-field"><label for="au">아이디 (영문 소문자·숫자·_ 3~20자)</label><input class="input" id="au" type="text" name="username" pattern="[a-z0-9_]{3,20}" required></div>
          <div class="fb-field"><label for="an">이름</label><input class="input" id="an" type="text" name="displayName" maxlength="20" required></div>
          <div class="fb-field"><label for="ar">역할</label><select class="input" id="ar" name="role">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}"${k === 'editor' ? ' selected' : ''}>${v} — ${ROLE_DESC[k]}</option>`).join('')}</select></div></div>
          <div class="modal-actions"><button class="btn btn-ghost btn-sm" type="button" data-x>취소</button><button class="btn btn-primary btn-sm" type="submit">추가</button></div></form></dialog>`);
        dlg.addEventListener('click', (e) => { if (e.target.closest('[data-x]')) dlg.close(); });
        dlg.querySelector('[data-f]').addEventListener('submit', async (e) => {
          e.preventDefault();
          const f = e.target;
          try {
            const x = await api('/api/admin/admins', { method: 'POST', body: { username: f.username.value.trim(), displayName: f.displayName.value.trim(), role: f.role.value } });
            dlg.close();
            showTemp(`${x.admin.username} 계정을 만들었어요`, x.tempPassword);
            load();
          } catch (err) { toast(err.message, 'danger'); }
        });
        dlg.addEventListener('close', () => dlg.remove());
        document.body.appendChild(dlg);
        openDialog(dlg);
      }
    } catch (err) { toast(err.message, 'danger'); }
  });
  await load();
}
