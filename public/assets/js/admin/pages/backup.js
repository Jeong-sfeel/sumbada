// 백업 — 내려받기(콘텐츠 / 회원 포함), DB 파일, 자동 백업 목록, 백업 파일로 복원
import { api } from '../../common/api.js';
import { $, esc, toast, confirmDialog } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';

export async function render(ctx) {
  const { main, adm } = ctx;
  const full = adm.can('backup.full');
  const files = (await api('/api/admin/backup/files')).items;
  main.innerHTML = `<div class="page-head"><div><h1>백업</h1><p>백업 파일(JSON)에는 관리자 계정과 관리자 비밀번호·세션이 들어가지 않아요. 다만 DB 파일(.db)은 DB 전체를 복사한 것이라 관리자 비밀번호 해시·세션·회원 개인정보까지 들어 있으니, 비밀값처럼 안전한 곳에만 보관하세요. 서버는 켤 때와 24시간마다 자동 백업을 만들고 최근 14개를 보관해요.</p></div></div>
    <div class="dash-grid">
      <section class="card"><h2 class="card-title">${ICONS.backup.replace('<svg', '<svg width="20" height="20" style="display:inline;vertical-align:-4px;margin-right:6px"')}백업 내려받기</h2>
        <p class="muted small mt-2">홈페이지 문서·버전·게시글·장소·설정·이미지가 JSON 파일 하나에 담겨요. 이미지 합계가 50MB 를 넘으면 이미지는 빠지고 나머지만 담겨요.</p>
        ${full ? '<label class="check mt-4"><input type="checkbox" data-members><span>회원 정보도 포함 (실명·휴대폰 등 개인정보와 회원 비밀번호 해시 — 안전한 곳에만 보관하세요)</span></label>' : '<p class="hint mt-4">회원 정보 포함 백업은 최고관리자만 받을 수 있어요.</p>'}
        <div class="row mt-4"><a class="btn btn-primary btn-sm" data-dl href="/api/admin/backup" download>백업 파일 받기</a>${full ? '<a class="btn btn-ghost btn-sm" href="/api/admin/backup/db" download>DB 파일(.db) 받기</a>' : ''}</div></section>
      ${adm.can('backup.restore') ? `<section class="card"><h2 class="card-title">백업으로 되돌리기</h2>
        <p class="muted small mt-2">백업 파일에 든 표만 바꿔요. 회원 정보가 든 백업으로 되돌리면 회원 로그인·인증번호가 초기화되고, 백업 속 이미지가 서버의 uploads 폴더에 써져요. 되돌리기 직전 상태는 자동으로 백업돼요. 처리 완료 후 1년이 지난 문의는 되돌린 직후 다시 지워져요.</p>
        <div class="fb-row mt-4"><input class="input" type="file" accept="application/json,.json" data-file aria-label="백업 파일"><button class="btn btn-dark btn-sm" type="button" data-restore>되돌리기</button></div></section>` : ''}
      <section class="card wide"><h2 class="card-title">서버에 보관된 자동 백업 ${files.length}개</h2>
        ${files.length ? `<div class="table-wrap mt-3"><table class="table"><thead><tr><th>파일</th><th>종류</th><th>크기</th><th></th></tr></thead><tbody>
          ${files.map((f) => `<tr><td class="num">${esc(f.name)}</td><td>${esc(f.kind)}</td><td>${Math.round(f.size / 1024)}KB</td><td>${full ? `<a class="btn btn-ghost btn-xs" href="/api/admin/backup/files/${encodeURIComponent(f.name)}" download>받기</a>` : ''}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted small mt-2">아직 자동 백업이 없어요.</p>'}</section>
    </div>`;
  $('[data-members]', main)?.addEventListener('change', (ev) => { $('[data-dl]', main).href = ev.target.checked ? '/api/admin/backup?members=1' : '/api/admin/backup'; });
  $('[data-restore]', main)?.addEventListener('click', async () => {
    const file = $('[data-file]', main).files[0];
    if (!file) { toast('백업 파일을 골라 주세요.', 'info'); return; }
    const ok = await confirmDialog({ title: '백업으로 되돌릴까요?', message: `${file.name}\n\n홈페이지·게시글·설정(회원 포함 백업이면 회원 정보까지)이 이 파일 내용으로 바뀌어요. 직전 상태는 자동으로 백업돼요.`, okLabel: '되돌리기', danger: true, requireText: '복원' });
    if (!ok) return;
    const form = new FormData();
    form.append('file', file);
    try {
      const r = await api('/api/admin/backup/restore', { method: 'POST', form });
      toast(`되돌렸어요 (${r.restoredTables.length}개 표). 직전 백업: ${r.preRestoreFile}`, 'ok', 6000);
      ctx.navigate('/admin/backup', { replace: true });
    } catch (err) { toast(err.message, 'danger', 6000); }
  });
}
