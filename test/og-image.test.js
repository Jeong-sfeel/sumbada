// 공유 미리보기 태그: 고정 이미지(/assets/brand/og-1200x630.png) 의 절대 주소를 요청의 프로토콜·호스트로 만든다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { startApp } from './helpers.js';
import { head } from '../server/routes/pages.js';

const IMAGE_PATH = '/assets/brand/og-1200x630.png';
const tagOf = (html, prop) => new RegExp(`<meta property="${prop}" content="([^"]*)">`).exec(html)?.[1];
const fakeReq = (host, protocol = 'http') => ({ protocol, get: (name) => (name.toLowerCase() === 'host' ? host : undefined) });

// fetch 는 Host 머리글을 바꿀 수 없어서 http.request 로 보낸다.
function getWithHost(base, path, host) {
  const { port } = new URL(base);
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET', headers: { Host: host } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('GET /: og:image is an absolute URL built from the request protocol and host, with size, type and twitter card tags', async () => {
  const { base, close } = await startApp();
  try {
    const html = await (await fetch(`${base}/`)).text();
    const host = new URL(base).host;
    assert.equal(tagOf(html, 'og:image'), `http://${host}${IMAGE_PATH}`);
    assert.equal(tagOf(html, 'og:image:width'), '1200');
    assert.equal(tagOf(html, 'og:image:height'), '630');
    assert.equal(tagOf(html, 'og:type'), 'website');
    assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
  } finally { await close(); }
});

test('the og:image file is served as a 1200x630 PNG', async () => {
  const { base, close } = await startApp();
  try {
    const res = await fetch(`${base}${IMAGE_PATH}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.subarray(1, 4).toString('latin1'), 'PNG');
    assert.equal(buf.subarray(12, 16).toString('latin1'), 'IHDR');
    assert.equal(buf.readUInt32BE(16), 1200);
    assert.equal(buf.readUInt32BE(20), 630);
  } finally { await close(); }
});

test('a malformed Host header leaves out the image tags; the page is still 200 and keeps the other tags', async () => {
  const { base, close } = await startApp();
  try {
    for (const bad of ['evil.example"><script>', 'a b.example', 'evil.example/x', 'host:abc', 'host:123456']) {
      const r = await getWithHost(base, '/', bad);
      assert.equal(r.status, 200, `status for ${JSON.stringify(bad)}`);
      assert.equal(tagOf(r.body, 'og:image'), undefined, `og:image for ${JSON.stringify(bad)}`);
      assert.equal(tagOf(r.body, 'og:image:width'), undefined);
      assert.equal(tagOf(r.body, 'og:image:height'), undefined);
      assert.ok(!r.body.includes('<script>alert'), 'no injected markup');
      assert.ok(!r.body.includes('evil.example"'), 'the bad host is not echoed');
      assert.ok(tagOf(r.body, 'og:title'), 'og:title stays');
      assert.equal(tagOf(r.body, 'og:type'), 'website');
    }
    const good = await getWithHost(base, '/', 'www.example.com:8080');
    assert.equal(tagOf(good.body, 'og:image'), `http://www.example.com:8080${IMAGE_PATH}`);
  } finally { await close(); }
});

test('head(): host shape check, protocol, length limit and escaping', () => {
  const settings = { siteName: '썸바다', tagline: 't', description: 'd' };
  assert.equal(tagOf(head(settings, null, fakeReq('sumbada.example.com', 'https')), 'og:image'), `https://sumbada.example.com${IMAGE_PATH}`);
  assert.equal(tagOf(head(settings, null, fakeReq('localhost:3000')), 'og:image'), `http://localhost:3000${IMAGE_PATH}`);
  for (const bad of [undefined, '', 'evil.example"><script>', 'a b', 'a/b', 'a:b', 'a:123456', `${'a'.repeat(256)}`, 'a_b.example', '한글.example']) {
    const out = head(settings, null, fakeReq(bad));
    assert.ok(!out.includes('og:image'), `no og:image for ${JSON.stringify(bad)}`);
    assert.ok(out.includes('og:title') && out.includes('og:type') && out.includes('twitter:card'), 'other tags stay');
  }
  assert.ok(head(settings, null, fakeReq('a'.repeat(255))).includes('og:image'), '255 characters is allowed');
});

test('GET /board/:id: a notice page has the same og:image', async () => {
  const { base, close } = await startApp();
  try {
    const list = await (await fetch(`${base}/api/posts`)).json();
    const first = list.items[0];
    assert.ok(first && first.id, 'the seed has a published notice');
    const html = await (await fetch(`${base}/board/${first.id}`)).text();
    assert.equal(tagOf(html, 'og:image'), `http://${new URL(base).host}${IMAGE_PATH}`);
    assert.equal(tagOf(html, 'og:type'), 'website');
  } finally { await close(); }
});
