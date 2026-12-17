// 대시보드 — 요약 숫자, 일별 가입·매칭, 결정 비율, 피드백 분포, 연결 요금 (모의 결제) 묶음, 최근 감사 로그
import { api } from '../../common/api.js';
import { $, esc, fmtDate } from '../../common/dom.js';
import { isAccountChanged } from '../../../../shared/edit-guard.js';
import { commaNumber } from '../../../../shared/pricing-text.js';
import { lineChart, barChart, seriesColor } from '../../app/charts.js';

/**
 * 연결 요금 묶음 (GET /api/admin/stats 의 connections). 통계가 없거나, 요금이 꺼져 있고 수치가 모두 0 이면 '연결 요금이 꺼져 있어요.' 만 그린다.
 * c = { enabled, waiting: { real, demo }, connected: { real, demo }, expired: { real, demo }, paid: { count, sum }, trialPaid: { count, sum }, free: { real, trial } }
 */
export function connectionStatsHtml(c) {
  const title = '<h2 class="card-title">연결 요금 (모의 결제)</h2>';
  const counts = c ? [c.waiting?.real, c.waiting?.demo, c.connected?.real, c.connected?.demo, c.expired?.real, c.expired?.demo, c.paid?.count, c.trialPaid?.count, c.free?.real, c.free?.trial] : [];
  const off = '<p class="muted small mt-2">연결 요금이 꺼져 있어요.</p>';
  if (!c || (!c.enabled && counts.every((v) => v === 0))) return `<section class="card wide" data-connections>${title}${off}</section>`;
  const num = (v) => esc(Number.isFinite(v) ? commaNumber(v) : '-');
  const cell = (v, unit = '') => `<td class="num">${num(v)}${Number.isFinite(v) ? unit : ''}</td>`;
  const row = (label, ...cells) => `<tr><th scope="row">${label}</th>${cells.join('')}</tr>`;
  const head = (...cols) => `<thead><tr><th></th>${cols.map((x) => `<th scope="col">${x}</th>`).join('')}</tr></thead>`;
  return `<section class="card wide" data-connections>
    <div class="row">${title}<span class="hint">모의 결제 합계이며 실제 입금이 아니에요.</span></div>
    ${c.enabled ? '' : off}
    <div class="table-wrap mt-3"><table class="table">${head('실제 회원끼리', '가상 상대')}<tbody>
      ${row('기다리는 중', cell(c.waiting?.real), cell(c.waiting?.demo))}${row('연결됨', cell(c.connected?.real), cell(c.connected?.demo))}${row('닫힘', cell(c.expired?.real), cell(c.expired?.demo))}
    </tbody></table></div>
    <div class="table-wrap mt-3"><table class="table">${head('건수', '합계')}<tbody>
      ${row('실제 회원 유료 결제', cell(c.paid?.count, '건'), cell(c.paid?.sum, '원'))}${row('체험 유료 결제 (가상 상대)', cell(c.trialPaid?.count, '건'), cell(c.trialPaid?.sum, '원'))}
    </tbody></table></div>
    <div class="table-wrap mt-3"><table class="table">${head('실제 회원끼리', '체험 (가상 상대)')}<tbody>
      ${row('무료 연결', cell(c.free?.real, '건'), cell(c.free?.trial, '건'))}
    </tbody></table></div>
  </section>`;
}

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
      ${connectionStatsHtml(s.connections)}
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
