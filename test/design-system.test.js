// 디자인 시스템 규칙 검사 (v3)
// CSS·JS 파일을 직접 읽어서 토큰·대비·이름 규칙이 지켜지는지 확인합니다. 화면을 띄우지 않는 정적 검사예요. 이 파일의 시험은 모두 소스 글자를 읽는 검사라서 이름에 [소스 확인] 을 따로 붙이지 않습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from '../public/shared/theme.js';
const { contrastRatio, DEFAULT_THEME, themeVars } = T;
import { DEFAULT_SITE_DOC } from '../server/seed/site-content.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CSS_DIR = join(ROOT, 'public', 'assets', 'css');
const read = (p) => readFileSync(p, 'utf8');
const TOKENS_CSS = read(join(CSS_DIR, 'tokens.css'));
const COMPONENT_CSS = readdirSync(CSS_DIR).filter((f) => f.endsWith('.css') && f !== 'tokens.css').map((f) => ({ file: f, css: read(join(CSS_DIR, f)) }));

function jsFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...jsFiles(p));
    else if (e.name.endsWith('.js')) out.push({ file: p.slice(ROOT.length + 1), src: read(p) });
  }
  return out;
}
const JS = jsFiles(join(ROOT, 'public', 'assets', 'js'));

/** 주석을 빼고 규칙을 {sel, decls:[[prop, value]]} 목록으로 (미디어 쿼리 안 규칙도 포함) */
function rules(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(clean))) {
    const decls = m[2].split(';').map((d) => d.trim()).filter(Boolean).map((d) => { const i = d.indexOf(':'); return [d.slice(0, i).trim(), d.slice(i + 1).trim()]; });
    out.push({ sel: m[1].trim(), decls });
  }
  return out;
}
const ALL_RULES = COMPONENT_CSS.flatMap(({ file, css }) => rules(css).map((r) => ({ ...r, file })));

/** tokens.css 의 :root 변수 */
const TOKENS = Object.fromEntries(rules(TOKENS_CSS).filter((r) => r.sel === ':root').flatMap((r) => r.decls).filter(([p]) => p.startsWith('--')));

const hex6 = (h) => (h.length === 4 ? `#${[...h.slice(1)].map((c) => c + c).join('')}` : h).toUpperCase();
function mix(a, b, p) {
  const ch = (h, i) => parseInt(h.slice(i, i + 2), 16);
  return `#${[1, 3, 5].map((i) => Math.round(ch(a, i) * p + ch(b, i) * (1 - p)).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}
function color(v) {
  v = String(v ?? '').trim();
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v)) return hex6(v);
  let m = /^var\((--[\w-]+)\)$/.exec(v);
  if (m) { assert.ok(m[1] in TOKENS, `tokens.css 에 ${m[1]} 이 없어요`); return color(TOKENS[m[1]]); }
  m = /^color-mix\(in srgb,\s*(.+?)\s+(\d+(?:\.\d+)?)%,\s*(.+)\)$/.exec(v);
  if (m) return mix(color(m[1]), color(m[3]), Number(m[2]) / 100);
  throw new Error(`색으로 읽을 수 없어요: "${v}"`);
}
const tok = (name) => { assert.ok(name in TOKENS, `tokens.css 에 ${name} 이 없어요`); return color(TOKENS[name]); };

// ------------------------------------------------------------------ 1. 대비
// [글자, 바탕, 최소 대비, 어디에 쓰이나] — CSS 에서 실제로 만나는 조합
const PAIRS = [
  ['--text-inverse', '--accent', 4.5, '강조 버튼·배지·내 말풍선의 흰 글자'],
  ['--accent', '--bg', 4.5, '링크·kicker·필수 표시·탭바 선택'],
  ['--accent', '--tint', 4.5, '연한 회색 구역의 kicker·강조 글자'],
  ['--accent', '--accent-wash', 4.5, '트랙 타일 번호'],
  ['--accent-strong', '--accent-soft', 4.5, 'btn-soft·badge-soft·선택된 옵션·단계 번호'],
  ['--text-inverse', '--accent-strong', 4.5, '강조 버튼 hover'],
  ['--ink-2', '--bg', 4.5, '보조 본문'],
  ['--muted', '--bg', 4.5, '설명·메타 글자'],
  ['--muted', '--tint', 4.5, '연한 회색 위 설명 글자'],
  ['--muted', '--tint-2', 4.5, '두 번째 회색 위 글자'],
  ['--muted', '--accent-wash', 4.5, '표 줄 hover 위 글자'],
  ['--ok', '--bg', 4.5, '인증됨·대비 통과 표시'],
  ['--ok', '--ok-soft', 4.5, 'badge-ok'],
  ['--warn', '--bg', 4.5, '저장 안 됨·필터 걸림 표시'],
  ['--warn', '--warn-soft', 4.5, 'badge-warn'],
  ['--danger', '--bg', 4.5, '오류 글자·위험 버튼'],
  ['--ok-ink', '--ok-soft', 4.5, '성공 안내 상자 본문'],
  ['--warn-ink', '--warn-soft', 4.5, '경고 안내 상자·잠금 띠 본문'],
  ['--bada-ink', '--bada-soft', 4.5, '바다 배지·데모 안내'],
  ['--bada-ink', '--bada', 4.5, '미리보기 띠'],
  ['--text-inverse', '--ink', 4.5, '토스트·띠 배너'],
  ['--text-inverse', '--dark', 4.5, '어두운 구역 제목'],
  ['--dark-ink', '--dark', 4.5, '어두운 구역 본문·바닥글'],
  ['--dark-text', '--dark-card', 4.5, '어두운 카드 목록'],
  ['--accent-on-dark', '--dark', 4.5, '어두운 구역 kicker·바닥글 링크 hover'],
  ['--accent-on-dark', '--ink', 4.5, '띠 배너 링크'],
  ['--muted-2', '--bg', 3, '장식 점·끌기 손잡이 (글자 아님, 그래픽 3:1)'],
  ['--accent-on-dark', '--dark-card', 3, '어두운 카드 안의 큰 번호 (40px 굵은 글자, 큰 글자 3:1)'],
  ['--text-inverse', '--dark-card', 4.5, '어두운 카드 제목'],
  ['--ink-2', '--accent-sky', 4.5, '히어로 본문·숫자 칸 설명 (하늘색 띠 위)'],
  ['--accent', '--accent-sky', 3, '히어로 제목 강조 (50px 굵은 큰 글자, 큰 글자 3:1)'],
  ['--ink', '--accent-wash', 4.5, '비교표 글자/바탕 (강조 칸)'],
  ['--ink-2', '--tint', 4.5, '비교표 글자/바탕 (연한 바탕 칸)'],
];

test('기본 토큰: 목록(PAIRS)에 적어 둔 글자/바탕 조합이 모두 WCAG AA 대비를 넘는다', () => {
  const fails = [];
  for (const [fg, bg, min, where] of PAIRS) {
    const r = contrastRatio(tok(fg), tok(bg));
    if (r < min) fails.push(`${fg} / ${bg} = ${r.toFixed(2)} (< ${min}) — ${where}`);
  }
  assert.deepEqual(fails, []);
});

test('강조색 계열 토큰은 강조색에서 파생되어 관리자 색 변경을 따라간다', () => {
  for (const name of ['--accent-strong', '--accent-wash', '--accent-on-dark', '--accent-sky']) assert.match(TOKENS[name], /var\(--accent\)/, name);
  // theme.js 의 계산이 tokens.css 의 color-mix 와 같은 값을 낸다 (관리자 경고가 실제 화면과 맞도록)
  const d = T.derivedColors(DEFAULT_THEME.accent);
  assert.equal(d.accentStrong, tok('--accent-strong'));
  assert.equal(d.accentWash, tok('--accent-wash'));
  assert.equal(d.accentOnDark, tok('--accent-on-dark'));
  assert.equal(T.FIXED_COLORS?.muted, tok('--muted'));
});

test('--accent-sky: 강조색과 옅은 강조색을 14% : 86% 로 섞은 값이라 관리자가 색을 바꿔도 따라간다 (서버의 <style id="theme"> 에는 넣지 않는다)', () => {
  assert.equal(TOKENS['--accent-sky'], 'color-mix(in srgb, var(--accent) 14%, var(--accent-soft))');
  assert.equal(tok('--accent-sky'), T.mixHex(DEFAULT_THEME.accent, DEFAULT_THEME.accentSoft, 0.14));
  assert.equal(tok('--accent-sky'), '#C1DFF1');
  // tokens.css 와 서버의 덮어쓰기는 같은 요소(:root)라서 파생 토큰은 덮어쓴 --accent 를 그대로 읽는다. 그래서 덮어쓰는 목록에는 파생 토큰이 없다.
  assert.ok(!Object.keys(themeVars({})).some((k) => /sky|strong|wash|on-dark/.test(k)));
});

test('작은 글자는 장식용 --muted-2 를 쓰지 않는다 (끌기 손잡이 같은 그래픽만)', () => {
  const bad = ALL_RULES.filter((r) => r.decls.some(([p, v]) => p === 'color' && v.includes('--muted-2')) && !/grip/.test(r.sel)).map((r) => `${r.file}: ${r.sel}`);
  assert.deepEqual(bad, []);
});

test('옅은 강조색 바탕 위 글자는 --accent 대신 --accent-strong 을 쓴다', () => {
  const bad = ALL_RULES.filter((r) => r.decls.some(([p, v]) => p.startsWith('background') && v === 'var(--accent-soft)') && r.decls.some(([p, v]) => p === 'color' && v === 'var(--accent)')).map((r) => `${r.file}: ${r.sel}`);
  assert.deepEqual(bad, []);
});

test('기본 색은 하늘 파랑 다섯 색이다', () => {
  assert.deepEqual(DEFAULT_THEME, { accent: '#0369A1', accentSoft: '#E0F2FE', ink: '#0B1220', tint: '#F3F9FD', dark: '#06131F' });
});

test('어두운 구역의 카드·선·글자 토큰은 남색 계열 고정값이다', () => {
  assert.deepEqual(
    ['--dark-card', '--dark-line', '--dark-line-strong', '--dark-text', '--dark-ink'].map((k) => TOKENS[k]),
    ['#0F2233', '#1B3247', '#2E4A63', '#A9BCCD', '#C9D6E2'],
  );
});

test('옛 기본 색(레드)과 옛 어두운 토큰 값 아홉 개가 public/ 의 화면 파일에 남아 있지 않다', () => {
  const OLD = ['#CF352C', '#FDEDEC', '#111111', '#F7F7F8', '#141414', '#222225', '#2F2F34', '#45454C', '#D4D4D9'];
  const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(css|js|html)$/.test(e.name) ? [join(dir, e.name)] : []));
  const hits = [];
  for (const f of files(join(ROOT, 'public'))) {
    const src = read(f).toUpperCase();
    for (const c of OLD) if (src.includes(c)) hits.push(`${f.slice(ROOT.length + 1)}: ${c}`);
  }
  assert.deepEqual(hits, []);
});

test('차트 색: 기본값보다 큰 막대는 강조색, 작은 막대는 --series-2 (파랑끼리 겹치지 않게). 마이페이지 범례 점도 같은 토큰', () => {
  const charts = read(join(ROOT, 'public', 'assets', 'js', 'app', 'charts.js'));
  assert.ok(charts.includes('(v >= 1 ? accent : SERIES[1])'), '덜 중요 막대는 SERIES[1] (--series-2)');
  assert.ok(!charts.includes('(v >= 1 ? accent : SERIES[0])'));
  assert.equal(TOKENS['--series-2'], '#EB6834');
  const fb = (name) => new RegExp(`${name}: '(#[0-9A-Fa-f]{6})'`).exec(charts)?.[1];
  assert.equal(fb('accent'), tok('--accent'), 'FALLBACK.accent');
  assert.equal(fb('tip'), tok('--ink'), 'FALLBACK.tip');
  const me = read(join(ROOT, 'public', 'assets', 'js', 'app', 'pages', 'me.js'));
  assert.ok(/<i style="background:var\(--series-2\)"><\/i>기준\(1\.0\)보다 덜 중요하게/.test(me), '덜 중요 범례 점');
  assert.ok(/<i style="background:var\(--accent\)"><\/i>기준\(1\.0\)보다 더 중요하게/.test(me), '더 중요 범례 점');
  assert.ok(!me.includes('var(--series-1)'));
});

test('기본 테마 값이 tokens.css 와 theme.js 에서 같다', () => {
  assert.equal(DEFAULT_THEME.accent, tok('--accent'));
  assert.equal(DEFAULT_THEME.accentSoft, tok('--accent-soft'));
  assert.equal(DEFAULT_THEME.ink, tok('--ink'));
  assert.equal(DEFAULT_THEME.tint, tok('--tint'));
  assert.equal(DEFAULT_THEME.dark, tok('--dark'));
});

test('기본 테마 값이 시드 문서에서도 같다 (색 다섯 개)', () => {
  assert.deepEqual(DEFAULT_SITE_DOC.settings.theme, DEFAULT_THEME);
});

test('관리자 색 검사: 기본값은 통과, 예전 코랄·흐린 색은 경고 (4.5:1 기준)', () => {
  assert.deepEqual(T.themeWarnings(DEFAULT_THEME), []);
  assert.deepEqual(T.derivedColors(DEFAULT_THEME.accent), { accentStrong: '#035A8A', accentWash: '#EDF4F8', accentOnDark: '#3587B4' });
  assert.ok(T.themeWarnings({ ...DEFAULT_THEME, accent: '#E8453C' }).includes('accent'), '흰 글자 3.93:1 인 예전 기본값은 경고');
  assert.ok(T.themeWarnings({ ...DEFAULT_THEME, accentSoft: '#F2B8B3' }).includes('accentSoft'), '진한 강조 글자가 안 읽히는 옅은 색은 경고');
  assert.ok(T.themeWarnings({ ...DEFAULT_THEME, tint: '#D8D8DC' }).includes('tint'), '설명 글자가 안 읽히는 회색 바탕은 경고');
  assert.ok(T.themeWarnings({ ...DEFAULT_THEME, accent: 'red' }).includes('accent'), '형식이 틀린 값도 경고');
  const c = T.themeContrast(DEFAULT_THEME);
  for (const k of ['accent', 'accentSoft', 'ink', 'tint', 'dark']) {
    assert.equal(c[k].min, 4.5, `${k} 기준`);
    assert.ok(c[k].ratio >= 4.5, `${k} = ${c[k].ratio}`);
  }
});

// ------------------------------------------------------------------ 2. 글자 크기
test('글자 크기: 단계 토큰(--fs-*)이 rem 으로 정의되고, html 의 글자 크기가 관리자 기본 크기(--base-scale)를 따른다', () => {
  const fs = Object.entries(TOKENS).filter(([k]) => k.startsWith('--fs-'));
  assert.ok(fs.length >= 10, `--fs-* 토큰 ${fs.length}개`);
  for (const [k, v] of fs) assert.match(v, /^\d*\.?\d+rem$/, `${k}: ${v}`);
  const html = ALL_RULES.find((r) => r.file === 'base.css' && r.sel === 'html');
  assert.ok(html.decls.some(([p, v]) => p === 'font-size' && v.includes('var(--base-scale')), 'html font-size 가 --base-scale 을 따라야 해요');
  assert.equal(themeVars({ font: { baseSize: 17 } })['--base-scale'], '1.0625');
  assert.equal(themeVars({ font: { baseSize: 15 } })['--base-scale'], '0.9375');
  assert.equal(themeVars({})['--base-scale'], '1');
});

test('글자 크기: html 규칙과 inherit 을 뺀 CSS 의 font-size 는 --fs-* 토큰을 쓴다 (px 직접 표기 없음)', () => {
  const bad = ALL_RULES.filter((r) => r.sel !== 'html').flatMap((r) => r.decls.filter(([p, v]) => p === 'font-size' && v !== 'inherit' && !v.includes('var(--fs-')).map(([, v]) => `${r.file}: ${r.sel} → ${v}`));
  assert.deepEqual(bad, []);
});

// ------------------------------------------------------------------ 3. 색·모서리 토큰
test('색: tokens.css 밖의 CSS 에는 hex·rgb()·rgba() 를 직접 쓰지 않는다 (마스크 제외)', () => {
  const bad = ALL_RULES.flatMap((r) => r.decls.filter(([p, v]) => !p.includes('mask') && /#[0-9a-f]{3,8}\b|rgba?\(/i.test(v)).map(([p, v]) => `${r.file}: ${r.sel} { ${p}: ${v} }`));
  assert.deepEqual(bad, []);
});

test('모서리: 둥글기는 --radius-* 토큰·50%·6px 이하 장식 값만 쓴다', () => {
  const ok = (part) => /^var\(--radius[\w-]*\)$/.test(part) || part === '50%' || part === '0' || /^[0-6]px$/.test(part);
  const bad = ALL_RULES.flatMap((r) => r.decls.filter(([p, v]) => p === 'border-radius' && !v.split(/\s+/).every(ok)).map(([, v]) => `${r.file}: ${r.sel} → ${v}`));
  assert.deepEqual(bad, []);
});

// ------------------------------------------------------------------ 4. 인라인 style
const UTILITY_PROPS = new Set(['margin', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right', 'grid-column', 'flex', 'min-width', 'text-align', 'white-space', 'align-self', 'cursor', 'vertical-align', 'word-break', 'text-decoration', 'align-items']);
test('JS 의 고정 인라인 style: 글자 크기·색을 직접 쓰지 않고, 유틸리티로 되는 것은 클래스로 쓴다', () => {
  const bad = [];
  for (const { file, src } of JS) {
    for (const m of src.matchAll(/style="([^"]*)"/g)) {
      const s = m[1];
      if (s.includes('${')) continue; // 값이 바뀌는 것(막대 길이 등)은 허용
      const props = s.split(';').filter(Boolean).map((d) => d.split(':')[0].trim());
      if (/font-size|#[0-9a-f]{3,6}\b|rgba?\(/i.test(s) || props.every((p) => UTILITY_PROPS.has(p))) bad.push(`${file}: style="${s}"`);
    }
  }
  assert.deepEqual(bad, []);
});

test('한 태그에 class 속성이 두 번 들어가지 않는다 (인라인 style → 클래스 변환 점검)', () => {
  const bad = [];
  for (const { file, src } of JS) for (const m of src.matchAll(/<[a-z][^<>]*?\sclass="[^"]*"[^<>]*?\sclass="/g)) bad.push(`${file}: ${m[0].slice(0, 80)}`);
  assert.deepEqual(bad, []);
});

// ------------------------------------------------------------------ 5. 이름 · 상태 · 문서
test('이름: 상태 클래스는 is- 로 시작하고, 의미색은 ok/warn/danger, 변형은 접두어 방식', () => {
  const cssBad = ALL_RULES.filter((r) => /\.(open|over|dragging|drop-before|nav-open)(?![\w-])|\.(toast|notice-box|contrast)\.(?!is-)[a-z]|\.icon-btn\b|\.err\b|\.bad\b/.test(r.sel)).map((r) => `${r.file}: ${r.sel}`);
  assert.deepEqual(cssBad, []);
  const jsBad = [];
  for (const { file, src } of JS) {
    for (const re of [/classList\.(add|remove|toggle|contains)\(\s*'(open|over|dragging|drop-before|nav-open)'/g, /'\.drop-before'/g, /contrast (ok|bad)\b|'bad'/g, /notice-box (ok|warn|accent)\b/g, /icon-btn/g, /,\s*'err'\)/g]) {
      for (const m of src.matchAll(re)) jsBad.push(`${file}: ${m[0]}`);
    }
  }
  assert.deepEqual(jsBad, []);
});

test('상태: 입력칸·스위치의 비활성(disabled) 모양이 정의되어 있다', () => {
  const sels = ALL_RULES.map((r) => r.sel).join('\n');
  assert.match(sels, /\.input:disabled/);
  assert.match(sels, /\.switch input:disabled \+ span/);
});

test('문서: docs/DESIGN_SYSTEM.md 에 모든 토큰 이름과 base.css 의 컴포넌트 변형 이름이 나온다', () => {
  const p = join(ROOT, 'docs', 'DESIGN_SYSTEM.md');
  assert.ok(existsSync(p), 'docs/DESIGN_SYSTEM.md 가 없어요');
  const doc = read(p);
  const missingTokens = Object.keys(TOKENS).filter((k) => !doc.includes(`\`${k}\``));
  assert.deepEqual(missingTokens, [], '문서에 없는 토큰');
  const base = read(join(CSS_DIR, 'base.css'));
  const variants = [...new Set([...base.matchAll(/\.((?:btn|badge|chip|notice-box|toast)-[a-z-]+)/g)].map((m) => m[1]))];
  const missingVariants = variants.filter((v) => !doc.includes(`.${v}`));
  assert.deepEqual(missingVariants, [], '문서에 없는 변형 클래스');
});

test('JS 가 코드로 붙이는 style (cssText·setAttribute("style")·style.color 등): 글자 크기·색(hex, rgb)을 직접 쓰지 않는다 (계정 잠금 띠 account-lock.js 포함)', () => {
  const bad = [];
  for (const { file, src } of JS) {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const m of code.matchAll(/(cssText\s*=|setAttribute\(\s*['"]style['"]\s*,)([^\n]*)/g)) {
      if (/font-size|#[0-9a-f]{3,6}\b|rgba?\(/i.test(m[2])) bad.push(`${file}: ${m[0].slice(0, 90)}`);
    }
    // cssText 에 상수 이름을 넘기는 경우 (const X_STYLE = '...') 도 잡는다
    for (const m of code.matchAll(/const\s+\w*STYLE\w*\s*=\s*(['"`][^\n]*)/g)) {
      if (/font-size|#[0-9a-f]{3,6}\b|rgba?\(/i.test(m[1])) bad.push(`${file}: ${m[0].slice(0, 90)}`);
    }
    for (const m of code.matchAll(/\.style\.(color|background|backgroundColor|fontSize|borderColor)\s*=/g)) bad.push(`${file}: ${m[0]}`);
  }
  assert.deepEqual(bad, []);
});
