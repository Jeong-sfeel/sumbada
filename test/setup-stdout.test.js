// 시험 실행 준비 파일 test/setup-stdout.mjs: npm test 가 --import 로 걸고, 그러면 node --test 가 돌리는 시험 파일 프로세스 안에서
// console.log·console.info 가 표준 출력이 아니라 표준 오류로 나간다 (표준 출력은 실행기가 시험 결과를 받는 길이다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// 시험 파일 프로세스 안에서 두 쓰기 함수를 잠시 바꿔 끼워, console.log·console.info 가 어디로 쓰는지 센다 (실제로는 쓰지 않는다).
const FIXTURE = `import { test } from 'node:test';
import assert from 'node:assert/strict';
test('console.log and console.info write to stderr, not stdout', () => {
  const out = [];
  const err = [];
  const ow = process.stdout.write;
  const ew = process.stderr.write;
  process.stdout.write = (chunk) => { out.push(String(chunk)); return true; };
  process.stderr.write = (chunk) => { err.push(String(chunk)); return true; };
  try { console.log('[인증] 표시 %d', 1); console.info('[안내] 표시'); } finally { process.stdout.write = ow; process.stderr.write = ew; }
  assert.deepEqual(out, []);
  assert.deepEqual(err, ['[인증] 표시 1\\n', '[안내] 표시\\n']);
});
`;

/** 저장소 폴더에서 node --test 를 새로 돌린다 (이 시험 프로세스의 NODE_TEST_CONTEXT 는 넘기지 않는다: 넘기면 안쪽 실행이 자식처럼 돈다). */
function runNodeTest(args) {
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-stdout-'));
  try {
    const file = join(dir, 'fixture.test.mjs');
    writeFileSync(file, FIXTURE);
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    delete env.NODE_OPTIONS;
    return spawnSync(process.execPath, [...args, file], { cwd: ROOT, env, encoding: 'utf8', timeout: 60000 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('[소스 확인] the npm test script is node --test with --import ./test/setup-stdout.mjs', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.test, 'node --test --import ./test/setup-stdout.mjs "test/*.test.js"');
});

test('with --import ./test/setup-stdout.mjs the test file process sends console.log and console.info to stderr, not stdout; the same check fails without it', () => {
  const withSetup = runNodeTest(['--test', '--test-reporter=tap', '--import', './test/setup-stdout.mjs']);
  assert.equal(withSetup.status, 0, `${withSetup.stdout}\n${withSetup.stderr}`);
  assert.match(withSetup.stdout, /^# pass 1$/m, withSetup.stdout);
  const without = runNodeTest(['--test', '--test-reporter=tap']);
  assert.equal(without.status, 1, `${without.stdout}\n${without.stderr}`);
  assert.match(without.stdout, /^# fail 1$/m, without.stdout);
});
