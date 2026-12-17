// 디자인 설정(색·글꼴) → CSS 변수. 서버(첫 화면 주입)와 브라우저(미리보기 즉시 반영)가 함께 씁니다.
import { fontOf, FONT_FALLBACK } from './sections.js';

// 기본 강조색 #0369A1 (하늘 파랑): 흰 글자·연한 바탕·아주 옅은 강조 바탕 모두에서 4.5:1 을 넘는다 (흰 글자 5.93:1). 예전 기본색은 레드였다.
export const DEFAULT_THEME = { accent: '#0369A1', accentSoft: '#E0F2FE', ink: '#0B1220', tint: '#F3F9FD', dark: '#06131F' };
export const isHexColor = (v) => typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v);

/** 관리자가 바꾸지 않는 색 (tokens.css 와 같은 값 — 테스트로 일치 확인) */
export const FIXED_COLORS = { white: '#FFFFFF', black: '#000000', muted: '#6B6B73' };

/** CSS color-mix(in srgb, a p%, b) 와 같은 계산 */
export function mixHex(a, b, p) {
  const ch = (h, i) => parseInt(h.slice(i, i + 2), 16);
  return `#${[1, 3, 5].map((i) => Math.round(ch(a, i) * p + ch(b, i) * (1 - p)).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/** tokens.css 에서 강조색으로 만드는 색 (퍼센트는 tokens.css 와 같아야 해요) */
export function derivedColors(accent) {
  return {
    accentStrong: mixHex(accent, FIXED_COLORS.black, 0.86),
    accentWash: mixHex(accent, FIXED_COLORS.white, 0.07),
    accentOnDark: mixHex(accent, FIXED_COLORS.white, 0.8),
  };
}

/**
 * 관리자 [디자인] 색 검사. 색마다 아래 pairs 에 적어 둔 대표 글자/바탕 조합 중 가장 낮은 대비를 봅니다 (화면의 모든 조합은 아니에요).
 * 기준은 모두 4.5:1 (WCAG AA, 작은 글자). 경고만 하고 저장은 막지 않아요 — 예전 백업·버전 복원이 막히지 않도록.
 */
export const THEME_RULES = [
  { key: 'accent', label: '강조색', help: '버튼·강조 글자·포인트. 흰 글자, 연한 회색 바탕 위 글자로도 4.5:1 이상이어야 해요', pairs: (t, d) => [[FIXED_COLORS.white, t.accent], [t.accent, t.tint], [t.accent, d.accentWash]] },
  { key: 'accentSoft', label: '옅은 강조색', help: '칩·배지·선택 표시 배경. 그 위의 진한 강조 글자와 4.5:1 이상', pairs: (t, d) => [[d.accentStrong, t.accentSoft]] },
  { key: 'ink', label: '본문 글자색', help: '흰 바탕과 4.5:1 이상. 띠 배너 바탕으로도 써요', pairs: (t, d) => [[t.ink, FIXED_COLORS.white], [d.accentOnDark, t.ink]] },
  { key: 'tint', label: '연한 바탕', help: '회색 구역 배경. 본문·설명 글자와 4.5:1 이상', pairs: (t) => [[t.ink, t.tint], [FIXED_COLORS.muted, t.tint]] },
  { key: 'dark', label: '어두운 바탕', help: '어두운 구역·바닥글. 흰 글자·강조 글자와 4.5:1 이상', pairs: (t, d) => [[FIXED_COLORS.white, t.dark], [d.accentOnDark, t.dark]] },
];
export const THEME_MIN_CONTRAST = 4.5;

/** 색마다 { ratio, min, ok, valid } — 형식이 틀린 색이 끼면 valid=false */
export function themeContrast(theme = {}) {
  const t = { ...DEFAULT_THEME, ...theme };
  const out = {};
  for (const rule of THEME_RULES) {
    const used = rule.pairs(Object.fromEntries(Object.keys(t).map((k) => [k, isHexColor(t[k]) ? t[k] : null])), isHexColor(t.accent) ? derivedColors(t.accent) : {});
    const valid = isHexColor(t[rule.key]) && used.flat().every(isHexColor);
    const ratio = valid ? Math.min(...used.map(([fg, bg]) => contrastRatio(fg, bg))) : 0;
    out[rule.key] = { ratio, min: THEME_MIN_CONTRAST, ok: valid && ratio >= THEME_MIN_CONTRAST, valid };
  }
  return out;
}

/** 경고가 필요한 색 이름 목록 */
export function themeWarnings(theme) {
  return Object.entries(themeContrast(theme)).filter(([, v]) => !v.ok).map(([k]) => k);
}

export function themeVars(settings = {}) {
  const t = { ...DEFAULT_THEME, ...(settings.theme || {}) };
  const pick = (k) => (isHexColor(t[k]) ? t[k] : DEFAULT_THEME[k]);
  const font = fontOf(settings.font?.family);
  const size = Number(settings.font?.baseSize);
  return {
    '--accent': pick('accent'),
    '--accent-soft': pick('accentSoft'),
    '--ink': pick('ink'),
    '--tint': pick('tint'),
    '--dark': pick('dark'),
    '--font': `${font.stack}, ${FONT_FALLBACK}`,
    '--base-scale': String((size >= 15 && size <= 17 ? size : 16) / 16),
  };
}

export function themeCss(settings) {
  const vars = themeVars(settings);
  // html:root 는 tokens.css 의 :root 기본값보다 구체적이라, 스타일시트 순서와 상관없이 관리자 설정이 이깁니다.
  return `html:root{${Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';')}}`;
}

/** WCAG 대비율 (관리자 색상 경고용) */
export function contrastRatio(a, b) {
  const lum = (hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}
