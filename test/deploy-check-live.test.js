// 배포 후 점검 도우미(deploy/check-live.mjs): 판정 함수와 로컬 서버에 대한 점검.
// https 넘김·인증서처럼 로컬에서 볼 수 없는 항목은 가짜 응답으로 판정 함수만 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startApp } from './helpers.js';
import {
  OG_IMAGE_PATH, PAGES, judgeOgImage, judgeRedirectToHttps, parseTarget, runChecks, summarize, formatReport,
} from '../deploy/check-live.mjs';

const SCRIPT = fileURLToPath(new URL('../deploy/check-live.mjs', import.meta.url));

const html = (content) => `<!doctype html><head><meta property="og:image" content="${content}"></head>`;

test('parseTarget: only an https address is accepted, and only its origin is kept', () => {
  assert.equal(parseTarget('https://example.test').origin, 'https://example.test');
  assert.equal(parseTarget('https://example.test/board?x=1').origin, 'https://example.test');
  assert.equal(parseTarget('https://example.test').httpOrigin, 'http://example.test');
  assert.throws(() => parseTarget('http://example.test'), /https/);
  assert.throws(() => parseTarget(''), /https/);
  assert.throws(() => parseTarget('not a url'), /https/);
  assert.throws(() => parseTarget(undefined), /https/);
});

test('judgeOgImage: passes only for https://<same host>/assets/brand/og-1200x630.png', () => {
  const origin = 'https://example.test';
  assert.equal(judgeOgImage(origin, html(`${origin}${OG_IMAGE_PATH}`)).ok, true);
  assert.equal(judgeOgImage(origin, html(`http://example.test${OG_IMAGE_PATH}`)).ok, false, 'http 주소는 실패');
  assert.equal(judgeOgImage(origin, html(`https://other.test${OG_IMAGE_PATH}`)).ok, false, '다른 호스트는 실패');
  assert.equal(judgeOgImage(origin, html(`${origin}/assets/brand/other.png`)).ok, false, '다른 파일은 실패');
  assert.equal(judgeOgImage(origin, '<!doctype html><head></head>').ok, false, '태그가 없으면 실패');
});

test('judgeOgImage / judgeRedirectToHttps: never print the address the server sent; only same/different and the kind of difference', () => {
  const origin = 'https://example.test';
  const og = (value) => judgeOgImage(origin, html(value)).detail;
  assert.match(og(`http://example.test${OG_IMAGE_PATH}`), /프로토콜이 다름/);
  assert.match(og(`https://other.test${OG_IMAGE_PATH}`), /호스트가 다름/);
  assert.match(og(`${origin}/assets/brand/other.png`), /경로가 다름/);
  assert.match(og('not a url'), /주소 모양이 아님/);
  const res = (status, location) => ({ status, headers: new Headers(location ? { location } : {}) });
  assert.match(judgeRedirectToHttps(origin, res(301, 'http://example.test/')).detail, /프로토콜이 다름/);
  assert.match(judgeRedirectToHttps(origin, res(301, 'https://other.test/')).detail, /호스트가 다름/);
  assert.match(judgeRedirectToHttps(origin, res(301, '/relative')).detail, /프로토콜이 다름/);
  const all = [og(`http://example.test${OG_IMAGE_PATH}`), og(`https://other.test/secret-path`), judgeRedirectToHttps(origin, res(301, 'https://other.test/secret-path')).detail, og(`${origin}${OG_IMAGE_PATH}`), judgeRedirectToHttps(origin, res(301, 'https://example.test/')).detail].join('\n');
  for (const raw of ['example.test', 'other.test', 'secret-path', 'og-1200x630', 'http://', 'https://']) assert.ok(!all.includes(raw), `주소 원문이 출력에 있어요: ${raw}`);
});

test('judgeRedirectToHttps: a 3xx whose Location is https on the same host passes; 200, wrong host and http Location fail', () => {
  const origin = 'https://example.test';
  const res = (status, location) => ({ status, headers: new Headers(location ? { location } : {}) });
  assert.equal(judgeRedirectToHttps(origin, res(301, 'https://example.test/')).ok, true);
  assert.equal(judgeRedirectToHttps(origin, res(308, 'https://example.test/x')).ok, true);
  assert.equal(judgeRedirectToHttps(origin, res(200)).ok, false);
  assert.equal(judgeRedirectToHttps(origin, res(301, 'http://example.test/')).ok, false);
  assert.equal(judgeRedirectToHttps(origin, res(301, 'https://other.test/')).ok, false);
  assert.equal(judgeRedirectToHttps(origin, res(301)).ok, false);
});

test('runChecks against a local server: every page, /api/site and the og:image file pass (no http check when no httpOrigin is given)', async () => {
  const { base, close } = await startApp();
  try {
    const results = await runChecks({ origin: base, httpOrigin: null });
    const failed = results.filter((r) => !r.ok);
    assert.deepEqual(failed, [], formatReport(results));
    for (const p of PAGES) assert.ok(results.some((r) => r.name.includes(p.path)), `${p.path} 점검이 없어요`);
    assert.ok(results.some((r) => r.name.includes('og:image') && r.ok));
    assert.ok(results.some((r) => r.name.includes('/api/site') && r.ok));
    assert.ok(!results.some((r) => r.name.includes('https 넘김')), 'httpOrigin 이 없으면 넘김 점검은 하지 않아요');
    assert.deepEqual(summarize(results), { passed: results.length, failed: 0 });
  } finally { await close(); }
});

test('runChecks makes only GET/HEAD requests (it never tries to log in or sign up)', async () => {
  const { base, close } = await startApp();
  try {
    const seen = [];
    const spy = (url, init = {}) => { seen.push({ method: init.method || 'GET', path: new URL(url).pathname }); return fetch(url, init); };
    await runChecks({ origin: base, httpOrigin: null, fetchImpl: spy });
    assert.ok(seen.length > 0);
    assert.deepEqual(seen.filter((s) => !['GET', 'HEAD'].includes(s.method)), []);
    assert.deepEqual(seen.filter((s) => /\/api\/(auth|admin|app)\//.test(s.path)), [], '로그인·가입 주소는 부르지 않아요');
  } finally { await close(); }
});

test('runChecks: a failing page, a bad og:image and a missing https redirect are reported as failures and counted', async () => {
  const origin = 'https://example.test';
  const fake = async (url, init = {}) => {
    const u = new URL(url);
    const headers = (h) => new Headers(h);
    if (u.protocol === 'http:') return new Response('', { status: 200 });
    if (u.pathname === '/board') return new Response('boom', { status: 500, headers: headers({ 'content-type': 'text/html' }) });
    if (u.pathname === OG_IMAGE_PATH) return new Response('x', { status: 200, headers: headers({ 'content-type': 'image/jpeg' }) });
    if (u.pathname === '/api/site') return new Response('{}', { status: 200, headers: headers({ 'content-type': 'application/json' }) });
    return new Response(html(`http://example.test${OG_IMAGE_PATH}`), { status: 200, headers: headers({ 'content-type': 'text/html' }) });
  };
  const results = await runChecks({ origin, httpOrigin: 'http://example.test', fetchImpl: fake });
  const by = (frag) => results.find((r) => r.name.includes(frag));
  assert.equal(by('/board').ok, false);
  assert.equal(by('https 넘김').ok, false);
  assert.equal(by('og:image 태그').ok, false);
  assert.equal(by('og:image 파일').ok, false, 'image/png 가 아니면 실패');
  assert.equal(by('/api/site').ok, true);
  const s = summarize(results);
  assert.ok(s.failed >= 4 && s.passed >= 1 && s.passed + s.failed === results.length);
  const report = formatReport(results);
  assert.ok(report.includes('실패') && report.includes('통과'));
  assert.ok(!report.includes('boom'), '응답 본문은 출력하지 않아요');
  assert.ok(!report.includes('example.test'), '서버가 보낸 주소는 출력하지 않아요');
});

test('runChecks: a network error (for example a bad certificate) is a failure, not a crash', async () => {
  const fake = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'CERT_HAS_EXPIRED' } }); };
  const results = await runChecks({ origin: 'https://example.test', httpOrigin: 'http://example.test', fetchImpl: fake });
  assert.ok(results.length > 0 && results.every((r) => !r.ok));
  assert.ok(results.some((r) => r.detail.includes('CERT_HAS_EXPIRED')));
});

test('CLI: refuses an address that is not https and exits with 1 (nothing is requested)', () => {
  const r = spawnSync(process.execPath, [SCRIPT, 'http://127.0.0.1:9'], { encoding: 'utf8', timeout: 20000 });
  assert.equal(r.status, 1, `${r.stdout}\n${r.stderr}`);
  assert.ok(`${r.stdout}${r.stderr}`.includes('https'));
});
