// E2E 는 자기가 띄운 서버에만 요청한다: 같은 포트를 다른 프로그램이 쓰고 있으면 그 프로그램에 요청을 보내지 않고 실패로 끝난다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ADMIN_PASSWORD_ENV } from '../server/auth/admin-password-policy.js';
import { TEST_ADMIN_PASSWORDS } from './helpers.js';

const E2E = fileURLToPath(new URL('../scripts/e2e.mjs', import.meta.url));
const SERVER = fileURLToPath(new URL('../server/index.js', import.meta.url));

/** 비동기로 돌려 받는다 (같은 프로세스의 미끼 서버가 응답하려면 이벤트 루프가 막히면 안 된다). */
function run(file, env, ms = 90000) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { child.kill(); }, ms);
    child.on('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal, out }); });
  });
}

/** 요청을 세는 미끼 서버. */
async function decoy() {
  const state = { hits: 0 };
  const server = createServer((req, res) => { state.hits += 1; res.setHeader('content-type', 'text/html'); res.end('<html><head><title>썸바다</title></head><body>decoy</body></html>'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  state.port = server.address().port;
  state.close = () => new Promise((resolve) => server.close(resolve));
  return state;
}

function serverEnv(dir, port) {
  const env = { HOST: '127.0.0.1', PORT: String(port), DATA_DIR: join(dir, 'data'), UPLOADS_DIR: join(dir, 'uploads'), BACKUPS_DIR: join(dir, 'backups'), DEMO_RESPONSE_DELAY_MS: '0', ANTHROPIC_API_KEY: '' };
  for (const [user, name] of Object.entries(ADMIN_PASSWORD_ENV)) env[name] = TEST_ADMIN_PASSWORDS[user];
  return env;
}

test('the server does not claim it started when the port is already taken: it says so and exits with code 1', async () => {
  const d = await decoy();
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-busy-'));
  try {
    const r = await run(SERVER, serverEnv(dir, d.port), 20000);
    assert.equal(r.code, 1, r.out);
    assert.ok(!r.out.includes('서버가 켜졌어요'), r.out);
    assert.equal(d.hits, 0);
  } finally { await d.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('e2e on a port another program already uses sends it no request and ends with a non-zero code', async () => {
  const d = await decoy();
  try {
    const r = await run(E2E, { E2E_PORT: String(d.port) });
    assert.notEqual(r.code, 0, r.out);
    assert.equal(d.hits, 0, `미끼 서버가 요청을 받았어요\n${r.out}`);
    assert.ok(!r.out.includes('✔'), '단계가 하나도 돌면 안 돼요');
  } finally { await d.close(); }
});

test('e2e source: ready only after the child prints its started line with its own port, dead child stops it, admin setup failure is fatal', () => {
  const src = readFileSync(E2E, 'utf8').replace(/\r\n/g, '\n');
  assert.ok(src.includes('E2E_PORT'), '포트를 환경변수로 정할 수 있어야 해요');
  assert.ok(src.includes('서버가 켜졌어요'), '자식 출력의 시작 줄을 봐야 해요');
  assert.match(src, /server\.on\('exit'/, '자식이 죽은 것을 알아야 해요');
  assert.match(src, /class FatalStep/);
  const login = src.slice(src.indexOf('async function adminLogin'), src.indexOf('async function main'));
  assert.ok(login.includes('new FatalStep('), '관리자 로그인·비밀번호 변경 실패는 치명적이어야 해요');
});

// 관리자 준비 단계(최고관리자 로그인·비밀번호 변경·데모 설정 저장)는 어떤 실패에서도(통신 예외, 저장 실패 포함) 뒤 단계를 돌리지 않고 끝낸다.
const STUB = fileURLToPath(new URL('./e2e-fetch-stub.mjs', import.meta.url));
for (const [mode, what] of [['login-throw', '로그인 요청이 통신 예외로 실패'], ['settings-500', '데모 설정 저장이 500 으로 실패']]) {
  test(`e2e stops before the member and admin flows when the admin setup fails: ${what}`, async () => {
    const r = await run(E2E, { E2E_STUB: mode, NODE_OPTIONS: `--import ${pathToFileURL(STUB).href}` });
    assert.notEqual(r.code, 0, r.out);
    assert.ok(!r.out.includes('[회원 흐름]'), `뒤 단계가 돌았어요\n${r.out}`);
    assert.ok(!r.out.includes('[관리자 흐름]'), `뒤 단계가 돌았어요\n${r.out}`);
    assert.ok(r.out.includes('관리자 준비 단계가 실패해서 뒤 단계를 돌리지 않아요'), r.out);
  });
}
