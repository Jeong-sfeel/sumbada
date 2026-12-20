// 배포 후 점검 도우미 — 라이브 주소를 읽기만 합니다 (GET). 로그인·가입은 시도하지 않아요.
// 실행 (이 PC 에서): node deploy/check-live.mjs https://<서버주소>
// 보는 것: 화면 6개가 200 인지, http 주소가 https 로 넘어가는지, 홈의 og:image 주소와 그 파일, /api/site.
// 인증서에 문제가 있으면 연결이 실패하므로 해당 항목이 '실패'로 나옵니다. 브라우저 콘솔 오류는 이 도구로 볼 수 없어요.
// 응답 본문과 서버가 보낸 주소·머리글 값은 출력하지 않고, 항목별 통과/실패·상태 코드·다른 점의 종류만 출력합니다. 실패가 하나라도 있으면 종료 코드 1.
import { pathToFileURL } from 'node:url';

export const OG_IMAGE_PATH = '/assets/brand/og-1200x630.png';
export const PAGES = [
  { label: '홈', path: '/' },
  { label: '게시판', path: '/board' },
  { label: '가입', path: '/signup' },
  { label: '회원 로그인', path: '/login' },
  { label: '회원 앱', path: '/app' },
  { label: '관리자 로그인', path: '/admin/login' },
];
const TIMEOUT_MS = 15000;

/** 주소 인자를 검사한다. https 가 아니면 던진다. 주소의 경로·쿼리는 버리고 origin 만 쓴다. */
export function parseTarget(arg) {
  let url;
  try { url = new URL(String(arg ?? '')); } catch { url = null; }
  if (!url || url.protocol !== 'https:') throw new Error('https:// 로 시작하는 서버 주소를 하나 적어 주세요. 예: node deploy/check-live.mjs https://<서버주소>');
  return { origin: url.origin, httpOrigin: `http://${url.host}` };
}

/** 기대한 주소와 실제 값이 어떻게 다른지 '종류'만 돌려준다 (주소 원문은 서버가 보낸 값이라 출력하지 않는다). comparePath 가 거짓이면 경로는 견주지 않는다. */
function differenceKinds(expected, actual, base, comparePath) {
  let a;
  try { a = new URL(String(actual), base); } catch { return ['주소 모양이 아님']; }
  const e = new URL(expected);
  const kinds = [];
  if (a.protocol !== e.protocol) kinds.push('프로토콜이 다름');
  if (a.host !== e.host) kinds.push('호스트가 다름');
  if (comparePath && a.pathname + a.search !== e.pathname + e.search) kinds.push('경로가 다름');
  return kinds;
}

/** 홈 HTML 의 og:image 가 `${origin}/assets/brand/og-1200x630.png` 와 정확히 같은지 본다. 같음/다름과 다른 종류만 돌려주고 주소 원문은 돌려주지 않는다. */
export function judgeOgImage(origin, html) {
  const tag = /<meta\s+property="og:image"\s+content="([^"]*)"\s*>/i.exec(String(html));
  if (!tag) return { ok: false, detail: 'og:image 태그가 없어요' };
  const expected = `${origin}${OG_IMAGE_PATH}`;
  if (tag[1] === expected) return { ok: true, detail: '기대한 주소와 같음' };
  const kinds = differenceKinds(expected, tag[1], undefined, true);
  return { ok: false, detail: `기대한 주소와 달라요 (${(kinds.length ? kinds : ['표기가 다름']).join(', ')})` };
}

/** http 주소의 응답이 같은 호스트의 https 로 넘기는 3xx 인지 본다. 상태 코드와 다른 종류만 돌려주고 넘기는 주소 원문은 돌려주지 않는다. */
export function judgeRedirectToHttps(origin, res) {
  if (![301, 302, 307, 308].includes(res.status)) return { ok: false, detail: `넘기지 않아요 (상태 ${res.status})` };
  const location = res.headers.get('location');
  if (!location) return { ok: false, detail: `상태 ${res.status}, 넘길 곳이 없어요` };
  const kinds = differenceKinds(`${origin}/`, location, `http://${new URL(origin).host}/`, false);
  if (kinds.length) return { ok: false, detail: `상태 ${res.status}, 넘기는 곳이 달라요 (${kinds.join(', ')})` };
  return { ok: true, detail: `상태 ${res.status}, 같은 호스트의 https 로 넘겨요` };
}

const reasonOf = (err) => `연결 실패 (${err?.cause?.code || err?.code || err?.name || 'error'})`;

/** 모든 점검을 돌려 [{ name, ok, detail }] 을 돌려준다. fetchImpl 은 시험에서 가짜 응답을 넣는 자리. */
export async function runChecks({ origin, httpOrigin = null, fetchImpl = fetch }) {
  const get = (url, init = {}) => fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), ...init });
  const results = [];
  const add = (name, ok, detail) => results.push({ name, ok: Boolean(ok), detail: String(detail) });
  const attempt = async (name, fn) => {
    try { await fn(); } catch (err) { add(name, false, reasonOf(err)); }
  };

  let homeHtml = null;
  for (const p of PAGES) {
    await attempt(`${p.label} ${p.path}`, async () => {
      const res = await get(`${origin}${p.path}`);
      const type = res.headers.get('content-type') || '';
      const isHtml = type.includes('text/html');
      const ok = res.status === 200 && isHtml;
      if (ok && p.path === '/') homeHtml = await res.text();
      else await res.body?.cancel();
      add(`${p.label} ${p.path}`, ok, `상태 ${res.status}, ${isHtml ? 'html' : 'html 아님'}`);
    });
  }

  if (httpOrigin) {
    await attempt('http → https 넘김', async () => {
      const res = await get(`${httpOrigin}/`);
      await res.body?.cancel();
      const v = judgeRedirectToHttps(origin, res);
      add('http → https 넘김', v.ok, v.detail);
    });
  }

  if (homeHtml === null) add('홈 og:image 태그', false, '홈을 읽지 못해 확인하지 못했어요');
  else { const v = judgeOgImage(origin, homeHtml); add('홈 og:image 태그', v.ok, v.detail); }

  await attempt('og:image 파일', async () => {
    const res = await get(`${origin}${OG_IMAGE_PATH}`);
    await res.body?.cancel();
    const type = (res.headers.get('content-type') || '').split(';')[0];
    add('og:image 파일', res.status === 200 && type === 'image/png', `상태 ${res.status}, ${type === 'image/png' ? 'png' : 'png 아님'}`);
  });

  await attempt('/api/site', async () => {
    const res = await get(`${origin}/api/site`);
    let json = false;
    try { JSON.parse(await res.text()); json = true; } catch { /* 본문은 보여 주지 않는다 */ }
    add('/api/site', res.status === 200 && json, `상태 ${res.status}${json ? ', JSON' : ', JSON 아님'}`);
  });

  return results;
}

export function summarize(results) {
  const passed = results.filter((r) => r.ok).length;
  return { passed, failed: results.length - passed };
}

export function formatReport(results) {
  const { passed, failed } = summarize(results);
  return [...results.map((r) => `${r.ok ? '통과' : '실패'}  ${r.name} — ${r.detail}`), `통과 ${passed}, 실패 ${failed}`].join('\n');
}

// 직접 실행: node deploy/check-live.mjs https://<서버주소>
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let target;
  try {
    target = parseTarget(process.argv[2]);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  const results = await runChecks(target);
  console.log(formatReport(results));
  process.exit(summarize(results).failed > 0 ? 1 : 0);
}
