// 회원 — 검색·필터·정렬·페이지 표, 상세(가려진 개인정보·신고 이력), 정지·해제
import { api } from '../../common/api.js';
import { $, esc, toast, fmtDate, h, openDialog, debounce } from '../../common/dom.js';
import { JOB_LABELS, BADGE_LABELS, REPORT_REASONS } from '../../../../shared/labels.js';
import { createLatestRead, createInFlight, createFormLock, isStaleRefusal, rereadAfterWrite, isAccountChanged } from '../../../../shared/edit-guard.js';
import { freezeWithNotice } from '../dialog-guard.js';

export async function render(ctx) {
  const { main, adm } = ctx;
  const state = { q: '', status: '', demo: '0', sort: 'recent', page: 1 };
  main.innerHTML = `<div class="page-head"><div><h1>회원</h1><p>실명·휴대폰은 앞뒤만 보이게 가려져 있어요.</p></div></div>
    <form class="filters" data-filter onsubmit="return false">
      <input class="input search" type="search" name="q" placeholder="닉네임·지역 검색" aria-label="검색">
      <select class="input" name="status" aria-label="상태"><option value="">모든 상태</option><option value="active">이용 중</option><option value="suspended">정지</option></select>
      <select class="input" name="demo" aria-label="데모 여부"><option value="0">실제 회원</option><option value="1">데모 프로필</option><option value="">전체</option></select>
      <select class="input" name="sort" aria-label="정렬"><option value="recent">가입 최신순</option><option value="active">최근 활동순</option><option value="name">닉네임순</option></select>
    </form>
    <p class="error-text" data-read-error role="alert" hidden></p>
    <p class="hint mb-2" data-total></p><div data-table></div><div class="pager" data-pager></div>`;

  // 읽기는 가장 나중에 보낸 요청의 응답만 그린다 (늦게 온 옛 응답이 지금 조건의 목록을 덮지 못하게, 늦은 옛 요청의 오류도 알리지 않는다).
  const readLatest = createLatestRead();
  async function load() {
    const qs = new URLSearchParams(Object.fromEntries(Object.entries(state).filter(([, v]) => v !== '')));
    const got = await readLatest(() => api(`/api/admin/users?${qs}`));
    if (got.stale) return;
    const r = got.value;
    $('[data-read-error]', main).hidden = true;
    $('[data-total]', main).textContent = `${r.total}명`;
    $('[data-table]', main).innerHTML = r.items.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>닉네임</th><th>실명</th><th>휴대폰</th><th>나이·지역</th><th>배지</th><th>상태</th><th>가입</th><th>최근 활동</th></tr></thead><tbody>
      ${r.items.map((u) => `<tr class="is-click" data-open="${u.id}"><td><b>${esc(u.nickname)}</b>${u.isDemo ? ' <span class="badge badge-bada">데모</span>' : ''}</td><td>${esc(u.realName || '-')}</td><td class="num">${esc(u.phone || '-')}</td><td>${u.age}세 · ${esc(u.district)} · ${esc(JOB_LABELS[u.jobType])}</td>
        <td>${u.badge ? `<span class="badge badge-ok">${esc(BADGE_LABELS[u.badge])}</span>` : '-'}</td><td>${u.status === 'active' ? '<span class="badge badge-ok">이용 중</span>' : '<span class="badge badge-soft">정지</span>'}</td><td class="small">${fmtDate(u.createdAt)}</td><td class="small">${u.lastActiveAt ? fmtDate(u.lastActiveAt, true) : '-'}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty"><p class="empty-desc">조건에 맞는 회원이 없어요.</p></div>';
    const pages = Math.ceil(r.total / r.pageSize);
    $('[data-pager]', main).innerHTML = pages > 1 ? Array.from({ length: Math.min(pages, 15) }, (_, i) => `<button type="button" data-page="${i + 1}"${i + 1 === state.page ? ' aria-current="page"' : ''}>${i + 1}</button>`).join('') : '';
  }

  // 쓰기가 성공한 뒤의 다시 읽기: 실패하면 표는 옛 상태라는 안내(STALE_MESSAGE)를 표 위에 남긴다.
  const showReadError = (text) => { const note = $('[data-read-error]', main); note.textContent = text; note.hidden = false; };
  async function reloadAfterWrite() {
    await rereadAfterWrite(load, (msg) => { if (ctx.isActive()) { toast(msg, 'danger', 6000); showReadError(msg); } });
  }
  // 검색·쪽 넘기기의 읽기: 실패하면 알림을 띄우고 표 위에 남긴다 (조건은 새 값인데 표는 옛 결과로 조용히 남지 않게).
  async function loadWithAlert() {
    try { await load(); } catch (err) {
      if (!ctx.isActive()) return;
      if (isAccountChanged(err)) return; // 계정이 바뀌어 잠긴 화면: 안내를 더 띄우지 않는다
      toast(err.message, 'danger');
      showReadError(`불러오지 못했어요. 아래 표는 이전 조건의 결과예요. (${err.message})`);
    }
  }

  const gate = createInFlight(); // 정지·해제는 한 번에 하나만 보낸다
  async function detail(id) {
    const d = await api(`/api/admin/users/${id}`);
    const u = d.user;
    const dlg = h(`<dialog class="modal" style="width:min(94vw,720px)"><div class="modal-inner"><button class="modal-close" type="button" data-x aria-label="닫기">×</button>
      <h2 class="modal-title">${esc(u.nickname)} ${u.isDemo ? '<span class="badge badge-bada">데모</span>' : ''}</h2>
      <dl class="kv mt-3"><dt>실명</dt><dd>${esc(u.realName || '-')}</dd><dt>휴대폰</dt><dd>${esc(u.phone || '-')}</dd><dt>나이·지역</dt><dd>${u.age}세 · ${esc(u.district)}</dd>
        <dt>상태</dt><dd>${u.status === 'active' ? '이용 중' : `정지 — ${esc(u.suspendReason || '')}`}</dd><dt>인터뷰</dt><dd>${u.interviewDone ? '완료' : '미완료'}</dd>
        <dt>활동</dt><dd>매칭 ${d.counts.matches} · 결정 ${d.counts.decisions} · 약속 ${d.counts.appointments} · 받은 신고 ${d.counts.reportsAgainst}</dd>
        <dt>자기소개</dt><dd class="pre-line">${esc(u.intro || '-')}</dd></dl>
      ${d.reports.length ? `<h3 class="fb-label mt-4">받은 신고</h3><div class="table-wrap mt-2"><table class="table"><tbody>${d.reports.map((r) => `<tr><td class="small">${fmtDate(r.created_at)}</td><td>${esc(REPORT_REASONS[r.reason] || r.reason)}</td><td class="small">${esc(r.detail || '')}</td><td>${esc(r.status)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${adm.can('members.manage') ? `<div class="modal-actions">${u.status === 'active'
        ? '<input class="input" style="flex:1;min-width:200px;height:42px" type="text" data-reason maxlength="200" placeholder="정지 사유 (회원 기록에 남아요)"><button class="btn btn-dark btn-sm" type="button" data-suspend>이용 정지</button>'
        : '<button class="btn btn-primary btn-sm" type="button" data-unsuspend>정지 해제</button>'}</div>` : ''}
    </div></dialog>`);
    const lock = createFormLock(dlg); // 요청 중에는 사유 칸과 단추를 모두 잠근다 (닫기 단추는 빼고)
    dlg.addEventListener('click', async (ev) => {
      if (ev.target.closest('[data-x]')) { dlg.close(); return; }
      const suspend = ev.target.closest('[data-suspend]');
      const unsuspend = ev.target.closest('[data-unsuspend]');
      if (!suspend && !unsuspend) return;
      if (lock.busy || lock.frozen || !gate.tryStart()) return;
      try {
        if (suspend) {
          const reason = dlg.querySelector('[data-reason]').value.trim(); // 잠그기 전에 읽는다
          if (!reason) { toast('정지 사유를 적어 주세요.', 'info'); return; }
          lock.setBusy(true);
          await api(`/api/admin/users/${id}/suspend`, { method: 'POST', body: { reason } });
          toast('이용을 정지했어요.', 'ok'); dlg.close(); await reloadAfterWrite();
        } else {
          lock.setBusy(true);
          await api(`/api/admin/users/${id}/unsuspend`, { method: 'POST' });
          toast('정지를 해제했어요.', 'ok'); dlg.close(); await reloadAfterWrite();
        }
      } catch (err) {
        toast(err.message, 'danger');
        // 회원이 그 사이 없어졌다 (404): 창을 닫지 않고 잠근 채 안내한다 (적은 사유는 복사할 수 있다). 목록은 창을 닫을 때 다시 읽는다 (이미 닫았으면 지금 읽는다).
        if (isStaleRefusal(err)) { freezeWithNotice(dlg.querySelector('.modal-inner'), lock, err); if (!dlg.isConnected) await reloadAfterWrite(); }
      } finally { gate.end(); lock.setBusy(false); }
    });
    dlg.addEventListener('close', () => { dlg.remove(); if (lock.frozen) reloadAfterWrite(); });
    document.body.appendChild(dlg);
    openDialog(dlg);
  }

  const f = $('[data-filter]', main);
  f.addEventListener('input', debounce(() => { Object.assign(state, { q: f.q.value.trim(), status: f.status.value, demo: f.demo.value, sort: f.sort.value, page: 1 }); loadWithAlert(); }, 300));
  main.addEventListener('click', (ev) => {
    const o = ev.target.closest('[data-open]');
    if (o) detail(Number(o.dataset.open)).catch((e) => toast(e.message, 'danger'));
    const p = ev.target.closest('[data-page]');
    if (p) { state.page = Number(p.dataset.page); loadWithAlert(); }
  });
  await load();
}
