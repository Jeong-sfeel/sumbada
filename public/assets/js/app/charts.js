// 차트 (Chart.js, /vendor/chart.umd.js 로컬 제공)
// dataviz 원칙: 축은 하나, 얇은 막대(끝 4px 둥글게)·2px 선, 범례는 계열이 2개 이상일 때만,
// 계열 색은 고정 순서(파랑·주황·청록), 글자는 글자색, 마우스를 올리면 툴팁.
// 강조색이 파랑이라 '취향 막대'에서 기준보다 덜 중요한 쪽은 두 번째 계열(주황)로 칠해 구분해요.
// 색·글자 크기는 tokens.css 에서 읽어요 (--series-1~3, --ink-2, --muted, --chart-grid, --chart-ref, --ink, --text-inverse, --fs-*).
// 아래 FALLBACK 은 토큰을 못 읽을 때만 씁니다 (tokens.css 와 같은 값).
const FALLBACK = { series: ['#2A78D6', '#EB6834', '#1BAF7A'], ink: '#3A3A3F', muted: '#6B6B73', grid: '#EEEEF0', ref: '#B9B9C0', tip: '#0B1220', inverse: '#FFFFFF', accent: '#0369A1' };
const css = (name, fb) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb;
/** 계열 색 (0부터) */
export const seriesColor = (i) => css(`--series-${i + 1}`, FALLBACK.series[i]);
const SERIES = [...FALLBACK.series]; // ready() 가 토큰 값으로 채움
let INK = FALLBACK.ink;
let MUTED = FALLBACK.muted;
let GRID = FALLBACK.grid;
let REF = FALLBACK.ref;
/** 화면 글자 크기(관리자 기본 크기 반영) 기준 rem → px */
const rem = (r) => Math.round(parseFloat(getComputedStyle(document.documentElement).fontSize || '16') * r * 10) / 10;
const font = () => ({ family: css('--font', 'sans-serif'), size: rem(0.8125) }); // --fs-xs
const Chart = () => window.Chart;

const tooltip = { backgroundColor: FALLBACK.tip, titleColor: FALLBACK.inverse, bodyColor: FALLBACK.inverse, padding: 10, cornerRadius: 10, displayColors: true, boxPadding: 4 };

function ready() {
  if (!Chart()) throw new Error('차트 라이브러리를 불러오지 못했어요.');
  SERIES.splice(0, 3, ...[0, 1, 2].map(seriesColor));
  INK = css('--ink-2', FALLBACK.ink);
  MUTED = css('--muted', FALLBACK.muted);
  GRID = css('--chart-grid', FALLBACK.grid);
  REF = css('--chart-ref', FALLBACK.ref);
  Object.assign(tooltip, { backgroundColor: css('--ink', FALLBACK.tip), titleColor: css('--text-inverse', FALLBACK.inverse), bodyColor: css('--text-inverse', FALLBACK.inverse) });
  Chart().defaults.font = font();
  Chart().defaults.color = MUTED;
}

/** 세로 기준선 (예: 처음 값 1.0) */
const refLine = (value, label) => ({
  id: `ref-${label}`,
  afterDatasetsDraw(chart) {
    const { ctx, chartArea, scales } = chart;
    const x = scales.x.getPixelForValue(value);
    ctx.save();
    ctx.strokeStyle = REF; ctx.setLineDash([4, 4]); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x, chartArea.top); ctx.lineTo(x, chartArea.bottom); ctx.stroke();
    ctx.setLineDash([]); ctx.fillStyle = MUTED; ctx.font = `600 ${rem(0.75)}px ${font().family}`; /* --fs-2xs */ ctx.textAlign = 'center';
    ctx.fillText(label, x, chartArea.top - 6);
    ctx.restore();
  },
});

/** '바다가 배운 내 취향': 처음 값 1.0 에서 얼마나 멀어졌는지 (위쪽=더 중요, 아래쪽=덜 중요) */
export function weightBarChart(canvas, w, labels) {
  ready();
  const keys = Object.keys(labels);
  const vals = keys.map((k) => Number(w[k] ?? 1));
  const accent = css('--accent', FALLBACK.accent);
  const lo = Math.min(0, ...vals) - 0.2;
  const hi = Math.max(2, ...vals) + 0.2;
  return new (Chart())(canvas, {
    type: 'bar',
    data: {
      labels: keys.map((k) => labels[k]),
      datasets: [{
        label: '중요도', data: vals.map((v) => [1, v]), backgroundColor: vals.map((v) => (v >= 1 ? accent : SERIES[1])),
        borderRadius: 4, borderSkipped: false, barThickness: 14,
      }],
    },
    options: {
      indexAxis: 'y', responsive: true, maintainAspectRatio: false, layout: { padding: { top: 18 } },
      scales: {
        x: { min: Math.floor(lo * 2) / 2, max: Math.ceil(hi * 2) / 2, grid: { color: GRID }, border: { display: false }, ticks: { stepSize: 0.5 } },
        y: { grid: { display: false }, border: { display: false }, ticks: { color: INK, font: { ...font(), weight: '700' } } },
      },
      plugins: {
        legend: { display: false },
        tooltip: { ...tooltip, callbacks: { label: (c) => { const v = vals[c.dataIndex]; const d = v - 1; return ` 중요도 ${v.toFixed(2)} (기준보다 ${d >= 0 ? '+' : ''}${d.toFixed(2)})`; } } },
      },
    },
    plugins: [refLine(1, '기준 1.0')],
  });
}

/** 학습 이력: 가장 많이 바뀐 3가지 항목의 변화 (선 2px) */
export function historyLineChart(canvas, history, labels) {
  ready();
  const keys = Object.keys(labels);
  const first = history[0]?.w || {};
  const last = history.at(-1)?.w || {};
  const top = keys.map((k) => ({ k, d: Math.abs((last[k] ?? 1) - (first[k] ?? 1)) })).sort((a, b) => b.d - a.d).slice(0, 3).map((x) => x.k);
  const xLabels = history.map((_, i) => (i === 0 ? '시작' : `${i}`));
  return {
    keys: top,
    chart: new (Chart())(canvas, {
      type: 'line',
      data: {
        labels: xLabels,
        datasets: [
          ...top.map((k, i) => ({
            label: labels[k], data: history.map((p) => Number(p.w[k] ?? 1)), borderColor: SERIES[i], backgroundColor: SERIES[i],
            borderWidth: 2, pointRadius: history.length > 30 ? 0 : 3, pointHoverRadius: 5, tension: 0.25,
          })),
          { label: '기준 1.0', data: history.map(() => 1), borderColor: REF, borderWidth: 1.5, borderDash: [4, 4], pointRadius: 0, pointHoverRadius: 0 },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        scales: {
          x: { grid: { display: false }, border: { color: GRID }, title: { display: true, text: '학습 횟수', color: MUTED } },
          y: { grid: { color: GRID }, border: { display: false }, title: { display: true, text: '중요도', color: MUTED } },
        },
        plugins: {
          legend: { position: 'top', align: 'start', labels: { usePointStyle: true, pointStyle: 'line', color: INK, boxWidth: 24 } },
          tooltip: { ...tooltip, callbacks: { label: (c) => ` ${c.dataset.label}: ${Number(c.raw).toFixed(2)}` } },
        },
      },
    }),
  };
}

/** 관리자: 같은 단위(건수) 계열 1~2개의 일별 선 차트 */
export function lineChart(canvas, labels, series) {
  ready();
  return new (Chart())(canvas, {
    type: 'line',
    data: { labels, datasets: series.map((s, i) => ({ label: s.label, data: s.data, borderColor: SERIES[i], backgroundColor: SERIES[i], borderWidth: 2, pointRadius: 2.5, pointHoverRadius: 5, tension: 0.25 })) },
    options: {
      responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      scales: { x: { grid: { display: false }, border: { color: GRID } }, y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: GRID }, border: { display: false } } },
      plugins: {
        legend: { display: series.length > 1, position: 'top', align: 'start', labels: { usePointStyle: true, pointStyle: 'line', color: INK } },
        tooltip,
      },
    },
  });
}

/** 관리자: 계열 하나의 막대 차트 */
export function barChart(canvas, labels, data, { color = seriesColor(0), label = '건수' } = {}) {
  ready();
  return new (Chart())(canvas, {
    type: 'bar',
    data: { labels, datasets: [{ label, data, backgroundColor: color, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 36 }] },
    options: {
      responsive: true, maintainAspectRatio: false,
      scales: { x: { grid: { display: false }, border: { color: GRID }, ticks: { color: INK } }, y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: GRID }, border: { display: false } } },
      plugins: { legend: { display: false }, tooltip },
    },
  });
}
