// 백업 — 내려받기(콘텐츠 / 회원 포함), DB 파일, 서버 보관 백업 목록(자동·복원 직전·초기화 직전), 백업 파일로 복원
import { api, withActor } from '../../common/api.js';
import { $, esc, toast, confirmDialog } from '../../common/dom.js';
import { ICONS } from '../../common/icons.js';
import { createInFlight, createFormLock } from '../../../../shared/edit-guard.js';

export async function render(ctx) {
  const { main, adm } = ctx;
  const full = adm.can('backup.full');
  const files = (await api('/api/admin/backup/files')).items;
  main.innerHTML = `<div class="page-head"><div><h1>백업</h1><p>백업 파일(JSON)에는 관리자 계정과 관리자 비밀번호·세션이 들어가지 않아요. 다만 DB 파일(.db)은 DB 전체를 복사한 것이라 관리자 비밀번호 해시·세션·회원 개인정보까지 들어 있으니, 비밀값처럼 안전한 곳에만 보관하세요. 서버는 켤 때와 24시간마다 자동 백업을 만들고 최근 14개를 보관해요. 되돌리기·초기화 직전에 남긴 백업은 개수 제한 없이 쌓이고, 아래 목록에 '복원 직전'·'초기화 직전'으로 보여요.</p></div></div>
    <div class="dash-grid">
      <section class="card"><h2 class="card-title">${ICONS.backup.replace('<svg', '<svg width="20" height="20" style="display:inline;vertical-align:-4px;margin-right:6px"')}백업 내려받기</h2>
        <p class="muted small mt-2">홈페이지 문서·버전·게시글·장소·설정과 미디어 보관함 목록에 있는 이미지 파일(회원 포함이면 회원이 지금 쓰는 프로필 사진 파일도)이 JSON 파일 하나에 담겨요. 서버에 파일이 없거나 이름이 이미지 이름 규칙(영문·숫자·.·_·- 로 되고 점으로 시작하지 않는 jpg·jpeg·png·webp·gif)에 맞지 않는 이미지는 담지 않고 파일 안의 missingImages 에 이름을 적고, 감사 로그에는 그 개수가 남아요 (회원 사진 경로가 비어 있지 않은데 정확히 /uploads/profile/&lt;이름&gt; 모양이 아닌 경우도 같아요). 이미지 합계가 50MB 를 넘으면 이미지는 빠지고 나머지만 담겨요.</p>
        ${full ? '<label class="check mt-4"><input type="checkbox" data-members><span>회원 정보도 포함 (실명·휴대폰 등 개인정보와 회원 비밀번호 해시 — 안전한 곳에만 보관하세요)</span></label>' : '<p class="hint mt-4">회원 정보 포함 백업은 최고관리자만 받을 수 있어요.</p>'}
        <div class="row mt-4"><a class="btn btn-primary btn-sm" data-dl href="${withActor('/api/admin/backup')}" download>백업 파일 받기</a>${full ? `<a class="btn btn-ghost btn-sm" href="${withActor('/api/admin/backup/db')}" download>DB 파일(.db) 받기</a>` : ''}</div></section>
      ${adm.can('backup.restore') ? `<section class="card"><h2 class="card-title">백업으로 되돌리기</h2>
        <p class="muted small mt-2">백업 파일에 든 표를 바꿔요. 되돌린 설정으로 인증 방식이 달라지면 아직 쓰지 않은 인증 기록도 지워요. 회원 정보가 든 백업으로 되돌리면 회원 로그인·인증번호가 초기화돼요. 백업 속 이미지는 서버의 uploads 폴더에 써져요 (같은 이름의 파일이 이미 있으면 그대로 둬요). 되돌리기가 거절되거나 실패하면 이번에 쓴 이미지를 지워요. 지우지 못한 파일이 있으면 오류 안내에 이름이 나와요. 이미지 줄은 있는데 파일이 없는 백업도 되돌려지지만 서버에 그 파일이 없으면 그 이미지는 열리지 않아요. 일부 표만 든 백업, 설정 값·이미지 값이 깨졌거나 읽을 수 없는 행이 든 백업은 되돌리지 않아요. 회원 정보가 없는 백업은 지금 약속의 장소가 다른 곳으로 바뀌면 되돌리지 않아요. 표 값이 목록이 아닌 백업(null 등)도 되돌리지 않아요. 이미지 이름이나 사진 경로가 맞지 않는 백업도 되돌리지 않아요 (이미지 이름은 한 칸짜리 이미지 이름이어야 하고 같은 이름이 두 줄이면 안 돼요. 회원 사진 경로는 비어 있거나 /uploads/profile/&lt;이미지 이름&gt; 이어야 하고 두 회원이 같은 경로를 쓰면 안 돼요). 승인 대기 중이던 홈페이지 요청의 보관 본문이 초안과 맞지 않거나 확인값이 어긋난 백업은 거절하지 않고, 그 요청만 비운 채 편집 상태로 되돌려요 (초안 내용은 그대로예요). 되돌리기 직전 상태는 자동으로 백업돼요 (이미지 합계가 50MB 를 넘으면 그 백업에 이미지 파일은 빠져요). 회원 정보가 든 백업으로 되돌리면 처리 완료 후 1년이 지난 문의는 되돌린 직후 다시 지워요. 되돌린 설정에서 연결 요금이 꺼져 있으면 연결 전인 대화방이 요금 없이 열려요. 연결 표가 하나도 없는 옛 회원 포함 백업도 되돌려요. 이때 연결 기록과 모의 결제 내역은 비고, 되돌린 매칭의 대화방은 요금 없이 열려요. 연결 기록이 어긋난 백업도 되돌리지 않아요: 모의 결제 내역이 연결 기록에서 나오는 것(두 누름이 다 기록되어 연결된 매칭마다, 가상 프로필을 뺀 회원마다 그때의 금액 그대로 한 줄)과 다르거나, 견적 금액이 0원 이상의 정수가 아니거나 무료인데 0원이 아니거나, 기다리는 연결에 누른 기록만 있고 견적(무료·유료와 금액)이 비어 있거나, 연결되지 않은 매칭(기다림·닫힘)에 두 누름이 다 기록되어 있거나, 연결 기록의 시각·횟수 값이 정수가 아니거나 횟수가 너무 작을 때(누름 수 0 미만, 회차 1 미만)예요. 회원의 가상 프로필 여부 값이 0·1 이 아닌 회원 포함 백업도 되돌리지 않아요.</p>
        <div class="fb-row mt-4"><input class="input" type="file" accept="application/json,.json" data-file aria-label="백업 파일"><button class="btn btn-dark btn-sm" type="button" data-restore>되돌리기</button></div></section>` : ''}
      <section class="card wide"><h2 class="card-title">서버에 보관된 백업 ${files.length}개</h2>
        ${files.length ? `<div class="table-wrap mt-3"><table class="table"><thead><tr><th>파일</th><th>종류</th><th>크기</th><th></th></tr></thead><tbody>
          ${files.map((f) => `<tr><td class="num">${esc(f.name)}</td><td>${esc(f.kind)}</td><td>${Math.round(f.size / 1024)}KB</td><td>${full ? `<a class="btn btn-ghost btn-xs" href="${withActor(`/api/admin/backup/files/${encodeURIComponent(f.name)}`)}" download>받기</a>` : ''}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted small mt-2">아직 서버에 보관된 백업이 없어요.</p>'}</section>
    </div>`;
  $('[data-members]', main)?.addEventListener('change', (ev) => { $('[data-dl]', main).href = withActor(ev.target.checked ? '/api/admin/backup?members=1' : '/api/admin/backup'); });
  main.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-reload]')) { location.reload(); return; }
    // 되돌린 뒤에는 내려받기 링크의 계정 표시도 옛 것이다: 눌러도 거절 글만 받으므로 새로 고친 뒤에 받게 한다
    if (adm.reloadNeeded && ev.target.closest('a[download]')) { ev.preventDefault(); toast('화면을 새로 고친 뒤에 받아 주세요.', 'info'); }
  });
  // 되돌리기는 한 번에 하나만 보낸다. 보내는 동안 파일 칸과 단추를 잠근다.
  const gate = createInFlight();
  const restoreBox = $('[data-restore]', main)?.closest('section');
  const lock = restoreBox ? createFormLock(restoreBox) : null;
  $('[data-restore]', main)?.addEventListener('click', async () => {
    if (gate.busy) return;
    const file = $('[data-file]', main).files[0]; // 단추를 누른 순간의 파일 (확인창이 열려 있는 동안 바꿔도 이 파일이 간다)
    if (!file) { toast('백업 파일을 골라 주세요.', 'info'); return; }
    const ok = await confirmDialog({ title: '백업으로 되돌릴까요?', message: `${file.name}\n\n홈페이지·게시글·설정(회원 포함 백업이면 회원 정보까지)이 이 파일 내용으로 바뀌어요. 직전 상태는 자동으로 백업돼요 (이미지 합계가 50MB 를 넘으면 그 백업에 이미지 파일은 빠져요).`, okLabel: '되돌리기', danger: true, requireText: '복원' });
    if (!ok) return;
    if (!gate.tryStart()) return;
    const form = new FormData();
    form.append('file', file);
    lock.setBusy(true);
    try {
      const r = await api('/api/admin/backup/restore', { method: 'POST', form });
      // 되돌리기가 끝나면 서버의 데이터 표시가 바뀌어, 이 화면이 든 계정 표시로 보내는 요청은 거절된다. 그래서 새 요청 (화면 다시 그리기·상태 막대 읽기) 을 보내지 않고 결과를 남긴 채 새로 고치게 한다.
      adm.reloadNeeded = true; // 이 뒤의 메뉴 이동·뒤로 가기는 화면을 새로 읽는다 (main.js)
      lock.freeze();
      $('.dash-grid', main).insertAdjacentHTML('beforebegin', `<div class="notice-box mb-4" data-restored role="status"><b>되돌렸어요. 화면을 새로 고쳐 주세요.</b>
        <p class="mt-2">되돌린 표 ${r.restoredTables.length}개 · 직전 백업: ${esc(r.preRestoreFile)}</p><button class="btn btn-dark btn-sm mt-3" type="button" data-reload>새로 고침</button></div>`);
      toast('되돌렸어요. 화면을 새로 고쳐 주세요.', 'ok', 6000);
    } catch (err) { toast(err.message, 'danger', 6000); } finally { gate.end(); lock.setBusy(false); }
  });
}
