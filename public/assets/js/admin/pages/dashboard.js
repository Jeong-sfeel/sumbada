// 대시보드 — 요약 숫자, 일별 가입·매칭, 결정 비율, 피드백 분포, 최근 감사 로그
import { api } from '../../common/api.js';
import { $, esc, fmtDate } from '../../common/dom.js';
import { isAccountChanged } from '../../../../shared/edit-guard.js';
import { lineChart, barChart, seriesColor } from '../../app/charts.js';

export async function render(ctx) {
  const { main, adm } = ctx;
  const s = await api('/api/admin/stats');
  const k = s.kpis;
  const tile = (label, value, alert = false, href = '') => `<${href ? `a href="${href}"` : 'div'} class="kpi${alert ? ' alert' : ''} no-underline"><span>${label}</span><b>${value}</b></${href ? 'a' : 'div'}>`;
  main.innerHTML = `<div class="page-head"><div><h1>대시보드</h1><p>${esc(adm.admin.displayName)}님, 오늘의 썸바다예요.</p></div></div>
    <div class="kpis">
      ${tile('실제 회원', k.members)}${tile('데모 프로필', k.demoMembers)}${tile('오늘 추천', k.todayPicks)}${tile('누적 매칭', k.matches)}
      ${tile('확정·완료 약속', k.confirmed)}${tile('평균 피드백', k.avgFeedback === null ? '-' : `★ ${k.avgFeedback}`)}
      ${tile('처리 대기 신고', k.pendingReports, k.pendingReports > 0, adm.can('reports.view') ? '/admin/reports' : '')}${tile('승인 대기', k.pendingApprovals, k.pendingApprovals > 0, adm.can('content.edit') ? '/admin/approvals' : '')}
    </div>
    <div class="dash-grid">
      <section class="card wide"><h2 class="card-title">최근 14일 가입·매칭</h2><div class="chart-box"><canvas data-line role="img" aria-label="일별 가입과 매칭 선 차트"></canvas></div></section>
      <section class="card"><h2 class="card-title">회원 결정 (실제 회원)</h2><div class="chart-box"><canvas data-dec role="img" aria-label="수락 패스 관심 막대 차트"></canvas></div></section>
      <section class="card"><h2 class="card-title">만남 후 별점 분포</h2><div class="chart-box"><canvas data-fb role="img" aria-label="별점 분포 막대 차트"></canvas></div></section>
      ${s.recentAudit.length ? `<section class="card wide"><h2 class="card-title">최근 관리 기록</h2><div class="table-wrap mt-3"><table class="table"><thead><tr><th>시각</th><th>누가</th><th>작업</th></tr></thead><tbody>
        ${s.recentAudit.map((x) => `<tr><td>${fmtDate(x.createdAt, true)}</td><td>${esc(x.actorName || '시스템')}</td><td><code>${esc(x.action)}</code></td></tr>`).join('')}</tbody></table></div></section>` : ''}
    </div>`;
  const charts = [];
  try {
    charts.push(lineChart($('[data-line]', main), s.series.signups.map((x) => x.day.slice(5).replace('-', '/')), [
      { label: '가입', data: s.series.signups.map((x) => x.count) },
      { label: '매칭', data: s.series.matches.map((x) => x.count) },
    ]));
    charts.push(barChart($('[data-dec]', main), ['수락', '패스', '관심'], [s.decisions.accept, s.decisions.pass, s.decisions.interest], { color: seriesColor(0) }));
    charts.push(barChart($('[data-fb]', main), ['★1', '★2', '★3', '★4', '★5'], ['1', '2', '3', '4', '5'].map((n) => s.feedback[n]), { color: seriesColor(1), label: '피드백 수' }));
  } catch (err) {
    if (isAccountChanged(err)) return; // 계정이 바뀌어 잠긴 화면 위에 오류 줄을 더하지 않는다
    main.insertAdjacentHTML('beforeend', `<p class="error-text">${esc(err.message)}</p>`);
  }
  ctx.setCleanup(() => charts.forEach((c) => c.destroy()));
}
