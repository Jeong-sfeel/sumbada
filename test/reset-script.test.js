// npm run reset: 서버가 켜져 있으면 아무것도 지우지 않고 멈춘다 (종료 코드 1)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.js';
import { ADMIN_PASSWORD_ENV } from '../server/auth/admin-password-policy.js';
import { TEST_ADMIN_PASSWORDS } from './helpers.js';
import { probeHosts, serverIsUp } from '../scripts/server-check.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/reset.mjs', import.meta.url));

/** 데이터·백업·업로드 폴더를 모두 임시 폴더로 돌린 환경에서 reset.mjs 를 돌린다. 입력은 늘 '취소' 라서 어떤 경우에도 지우지 않는다. */
function runReset(port, extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-reset-'));
  const dataDir = join(dir, 'data');
  const db = openDb(join(dataDir, 'sumbada.db'));
  db.close();
  const env = { ...process.env, PORT: String(port), DATA_DIR: dataDir, BACKUPS_DIR: join(dir, 'backups'), UPLOADS_DIR: join(dir, 'uploads'), ...extraEnv };
  for (const [user, name] of Object.entries(ADMIN_PASSWORD_ENV)) env[name] = TEST_ADMIN_PASSWORDS[user];
  const r = spawnSync(process.execPath, [SCRIPT], { env, input: '취소\n', encoding: 'utf8', timeout: 20000 });
  return { ...r, out: `${r.stdout}\n${r.stderr}`, dir, dbFile: join(dataDir, 'sumbada.db'), backups: join(dir, 'backups') };
}

const PROMISE = '서버를 먼저 꺼 주세요. 실행할 때와 지우기 직전에 서버가 응답하는지 확인하지만, 모든 경우를 잡지는 못해요.';
const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');
const listen = () => new Promise((resolve) => { const s = createServer((sock) => sock.end()).listen(0, '127.0.0.1', () => resolve(s)); });

test('reset stops with exit code 1 and a clear message when a server answers on the configured port, and touches nothing', async () => {
  const server = await listen();
  try {
    const r = runReset(server.address().port);
    assert.equal(r.status, 1, r.out);
    assert.ok(r.out.includes('서버가 켜져 있어요. 끈 뒤 다시 실행해 주세요.'), r.out);
    assert.ok(existsSync(r.dbFile), 'the database file must stay');
    assert.ok(!existsSync(r.backups) || readdirSync(r.backups).length === 0, 'no backup should be made when it stops');
    assert.ok(!r.out.includes('계속하려면'), 'it must stop before asking for the confirmation word');
  } finally { await new Promise((res) => server.close(res)); }
});

test('with no server on the port, the guide says to turn the server off first and the run continues to the confirmation question', async () => {
  const probe = await listen();
  const port = probe.address().port;
  await new Promise((res) => probe.close(res));
  const r = runReset(port);
  assert.equal(r.status, 0, r.out);
  assert.ok(r.out.includes(PROMISE), r.out);
  assert.ok(r.out.includes('계속하려면'), r.out);
  assert.ok(r.out.includes('취소했어요.'), r.out);
  assert.ok(existsSync(r.dbFile));
});

test('server check: probes 127.0.0.1 and the configured HOST when it differs; wildcard or empty HOST adds nothing', () => {
  assert.deepEqual(probeHosts(undefined), ['127.0.0.1']);
  assert.deepEqual(probeHosts(''), ['127.0.0.1']);
  assert.deepEqual(probeHosts('127.0.0.1'), ['127.0.0.1']);
  assert.deepEqual(probeHosts('0.0.0.0'), ['127.0.0.1']);
  assert.deepEqual(probeHosts('::'), ['127.0.0.1']);
  assert.deepEqual(probeHosts('192.0.2.10'), ['127.0.0.1', '192.0.2.10']);
});

test('server check: it is up when either address answers, down only when none does', async () => {
  const seen = [];
  const answers = (up) => async (host, port) => { seen.push(`${host}:${port}`); return up.includes(host); };
  assert.equal(await serverIsUp(4000, '192.0.2.10', answers(['192.0.2.10'])), true);
  assert.deepEqual(seen, ['127.0.0.1:4000', '192.0.2.10:4000']);
  assert.equal(await serverIsUp(4000, '192.0.2.10', answers([])), false);
  assert.equal(await serverIsUp(4000, undefined, answers(['127.0.0.1'])), true);
});

test('reset checks for a server again right before deleting (after the confirmation word, and once more after the backup is made, right before the files are removed)', () => {
  const src = read('scripts/reset.mjs');
  const calls = [...src.matchAll(/await serverIsUp\(/g)].map((m) => m.index);
  assert.ok(calls.length >= 2, '서버 확인이 두 번 이상 있어야 해요');
  const answerAt = src.indexOf("answer !== '초기화'");
  const backupAt = src.indexOf('autoBackup(');
  const removeAt = src.indexOf('rmSync(');
  assert.ok(answerAt > 0 && backupAt > 0 && removeAt > 0);
  assert.ok(calls[0] < answerAt, '처음 확인은 입력을 받기 전에');
  assert.ok(calls.some((c) => c > answerAt && c < backupAt && c < removeAt), '확인 단어를 받은 뒤, 백업 앞에도 확인이 있어야 해요');
  assert.ok(calls.some((c) => c > backupAt && c < removeAt), '백업을 만든 뒤, 파일을 지우기 바로 앞에도 확인이 있어야 해요 (백업이 오래 걸리는 사이 서버가 켜졌을 수 있다)');
  // 그 확인이 서버가 켜져 있다고 하면 지우지 않고 멈춘다 (확인과 삭제 사이에 지우는 문장이 아닌 것만 있어야 한다)
  const lastCheck = Math.max(...calls.filter((c) => c < removeAt));
  const between = src.slice(lastCheck, removeAt);
  assert.match(between, /process\.exit\(1\)/, '마지막 확인이 켜진 서버를 보면 멈춰야 해요');
  assert.ok(!/openDb\(|autoBackup\(/.test(between), '마지막 확인과 삭제 사이에 또 오래 걸리는 일이 없어야 해요');
});

test('reset stops when the server answers on the configured HOST address even if 127.0.0.1 does not', async (t) => {
  const server = await new Promise((resolve, reject) => { const s = createServer((sock) => sock.end()); s.once('error', reject); s.listen(0, '127.0.0.2', () => resolve(s)); }).catch(() => null);
  if (!server) return t.skip('127.0.0.2 에 열 수 없는 환경');
  try {
    const r = runReset(server.address().port, { HOST: '127.0.0.2' });
    assert.equal(r.status, 1, r.out);
    assert.ok(r.out.includes('서버가 켜져 있어요. 끈 뒤 다시 실행해 주세요.'), r.out);
    assert.ok(existsSync(r.dbFile));
    assert.ok(!r.out.includes('계속하려면'));
  } finally { await new Promise((res) => server.close(res)); }
});

test('the reset guide and docs/DEPLOY.md promise only what the check does', () => {
  const script = read('scripts/reset.mjs');
  const deploy = read('docs/DEPLOY.md');
  assert.ok(script.includes(PROMISE) && deploy.includes(PROMISE));
  for (const old of ['켜져 있으면 지우지 않고 멈춰요', '켜져 있으면 지우지 않고 멈춥니다']) {
    assert.ok(!script.includes(old), `reset.mjs: ${old}`);
    assert.ok(!deploy.includes(old), `DEPLOY.md: ${old}`);
  }
});
