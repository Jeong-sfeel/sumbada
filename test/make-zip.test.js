// 배포 압축(scripts/make-zip.ps1): git 이 추적하는 파일만 담는다. -ListOnly 는 목록만 내고 아무것도 만들지 않는다.
// PowerShell 5.1(Windows) 전용 스크립트라 Windows 가 아니면 건너뛴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(ROOT, 'scripts', 'make-zip.ps1');
const onWindows = process.platform === 'win32';
const skip = onWindows ? false : 'Windows PowerShell 전용';
const src = () => readFileSync(SCRIPT, 'utf8');
// 이 폴더 자체를 대상으로 하는 두 시험은 git 저장소일 때만 돈다 (zip 으로 받아 푼 사본에는 .git 이 없다).
const skipHere = skip || (existsSync(join(ROOT, '.git')) ? false : 'git 저장소가 아닌 사본');

/** 스크립트를 -ListOnly 로 돌린다. 옛 스크립트(-ListOnly 없음)는 zip 을 만들어 버리므로 돌리기 전에 막는다. */
function runList(script, cwd) {
  assert.match(readFileSync(script, 'utf8'), /\[switch\]\s*\$ListOnly/, 'make-zip.ps1 에 -ListOnly 스위치가 없어요');
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-ListOnly'], { cwd, encoding: 'utf8', timeout: 60000 });
  const lines = r.stdout.split(/\r?\n/).filter(Boolean);
  return { ...r, lines };
}
// 겹치는 경로의 기대 결과를 표로 직접 적는다 (고침 8차). [경로, 담지 않는가]. 스크립트와 이 표를 같은 순서로 흉내 내는 함수가 아니라, 사람이 정한 답이다.
// 규칙(스크립트 Test-NeverPack 의 순서): ① 저장소 맨 위의 data/·backups/ 아래는 모두 뺀다 ② 마지막이 아닌 어느 칸이든 이름이 .env 이거나 .env. 으로 시작하면 (대소문자 무시) 뺀다
// ③ 저장소 맨 위의 uploads/ 아래는 .gitkeep 만 담는다 ④ 마지막 이름이 .env 이거나 .env. 으로 시작하면 뺀다 (예외: 마지막 이름이 정확히 .env.example)
// (NTFS 는 이름의 대소문자를 같게 보므로 한 저장소에 두 모양이 겹치지 않게 골랐다.)
const EXPECTED = [
  // ① data/·backups/
  ['data/x.db', true], ['data/.env.example', true], ['data/.gitkeep', true], ['backups/y.json', true], ['backups/.env.example', true],
  ['docs/data/keep.md', false], ['server/data/x', false], ['docs/backups/z.txt', false],
  // ② .env 칸 (마지막이 아닌 칸)
  ['.ENV/x', true], ['config/.Env.local/y.txt', true], ['.env.example.d/x', true], ['docs/.env.local.d/z', true],
  // ②가 ③보다 먼저: uploads 안이어도 .env 칸이면 .gitkeep 도 뺀다
  ['uploads/.env.local/.gitkeep', true], ['uploads/.env.example.d/.gitkeep', true], ['uploads/media/.ENV/.gitkeep', true],
  // ③ uploads/
  ['uploads/.gitkeep', false], ['uploads/media/.gitkeep', false], ['uploads/a/.gitkeep', false], ['uploads/profile/.gitkeep', false],
  ['uploads/media/a.png', true], ['uploads/.env.example', true], ['uploads/media/.env.example', true], ['uploads/.env', true],
  // ④ 마지막 이름
  ['.env.example', false], ['docs/.env.example', false], ['config/.env.example', false], ['app/.env.example', false],
  ['.env.production', true], ['config2/.ENV.EXAMPLE', true], ['config2/.Env.local', true], ['docs/.envrc', false],
  // 그 밖
  ['server/index.js', false], ['keep2.txt', false],
];
// 같은 규칙을 순서 없이 독립 조건의 OR 로 쓴 것 (실제 저장소의 모든 추적 파일에 적용하는 데 쓴다). 위 표와 같은 답을 내는지는 아래 시험이 확인한다.
const isEnvName = (name) => name.toLowerCase() === '.env' || name.toLowerCase().startsWith('.env.');
function neverPack(path) {
  const lower = path.toLowerCase();
  const parts = path.split('/');
  const leaf = parts.at(-1);
  const inDataOrBackups = lower.startsWith('data/') || lower.startsWith('backups/');
  const envFolder = parts.slice(0, -1).some(isEnvName);
  const uploadsOther = lower.startsWith('uploads/') && leaf !== '.gitkeep';
  const envLeaf = isEnvName(leaf) && leaf !== '.env.example';
  return inDataOrBackups || envFolder || uploadsOther || envLeaf;
}
const zipsBesideRepo = () => readdirSync(dirname(ROOT)).filter((n) => /^sumbada_v\d+\.zip$/.test(n)).sort();

test('[소스 확인] make-zip: the script is a BOM-marked UTF-8 file for PowerShell 5.1 and no longer copies the whole folder by exclusion', () => {
  const bytes = readFileSync(SCRIPT);
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 BOM 이 필요해요');
  const text = src();
  assert.ok(!/robocopy/i.test(text), '폴더를 통째로 복사하고 이름으로 빼는 방식을 버려야 해요');
  assert.ok(text.includes('ls-files') && text.includes('-z'), 'git ls-files -z 의 목록을 써야 해요');
  assert.ok(!text.includes('&&') && !text.includes('||'), 'PowerShell 5.1 에는 && · || 가 없어요');
  assert.ok(!/\)\s*\?\s*\S.*\s:\s/.test(text.replace(/#.*$/gm, '')), '삼항 연산자는 PowerShell 5.1 에 없어요');
});

test('make-zip -ListOnly: lists only git-tracked files (server/index.js yes; .env, data/, backups/, node_modules/ no) and creates nothing', { skip: skipHere }, () => {
  const before = zipsBesideRepo();
  const r = runList(SCRIPT, ROOT);
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.ok(r.lines.includes('server/index.js'));
  assert.ok(r.lines.includes('uploads/media/.gitkeep'));
  // '.env' 자체와 .env.example 이 아닌 .env.* 가 없어야 한다 (.env.example 은 추적하는 견본이라 들어간다).
  const bad = r.lines.filter((l) => l === '.env' || (l.startsWith('.env.') && l !== '.env.example') || /^(data|backups|node_modules)\//.test(l) || /^uploads\/(profile|media)\/(?!\.gitkeep$)/.test(l));
  assert.deepEqual(bad, []);
  assert.deepEqual(zipsBesideRepo(), before, 'ListOnly 는 저장소 위 폴더에 zip 을 만들면 안 돼요');
  // 목록은 git ls-files 와 같다 (작업 트리에서 지워진 파일만 빠질 수 있다).
  const tracked = spawnSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8' }).stdout.split('\0').filter(Boolean);
  const set = new Set(r.lines);
  for (const l of r.lines) assert.ok(tracked.includes(l), `추적하지 않는 파일: ${l}`);
  // 예상 목록에도 같은 제외 규칙을 적용한다 (neverPack: 위 표와 같은 답을 내는 독립 조건의 OR).
  for (const l of r.lines) assert.ok(!neverPack(l), `담으면 안 되는 파일: ${l}`);
  for (const f of tracked) if (existsSync(join(ROOT, f)) && !neverPack(f)) assert.ok(set.has(f), `빠진 추적 파일: ${f}`);
});

test('make-zip -ListOnly: an untracked folder or .env variant inside the repo never shows up', { skip: skipHere }, () => {
  const id = randomBytes(6).toString('hex');
  const folder = join(ROOT, `tmp-zip-check-${id}`);
  const variant = join(ROOT, `.env.zip-check-${id}`);
  try {
    mkdirSync(folder);
    writeFileSync(join(folder, 'secret.db'), 'x');
    writeFileSync(variant, 'X=1\n');
    const r = runList(SCRIPT, ROOT);
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    assert.ok(r.lines.includes('server/index.js'));
    assert.deepEqual(r.lines.filter((l) => l.includes(`tmp-zip-check-${id}`) || l.includes('secret.db') || l.includes('zip-check')), []);
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(variant, { force: true });
  }
});

test('make-zip: outside a git repository it stops with a message instead of packing anything', { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-zip-nogit-'));
  try {
    mkdirSync(join(dir, 'scripts'));
    cpSync(SCRIPT, join(dir, 'scripts', 'make-zip.ps1'));
    writeFileSync(join(dir, 'a.txt'), 'x');
    const r = runList(join(dir, 'scripts', 'make-zip.ps1'), dir);
    assert.notEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
    assert.deepEqual(r.lines, [], '목록을 내면 안 돼요');
    assert.ok(`${r.stdout}${r.stderr}`.includes('git 저장소가 아니라서 압축을 만들지 않았어요'), `git 저장소가 아니라는 안내가 필요해요: ${r.stderr}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/** 임시 폴더에 git 저장소(<임시>/sumbada)를 만들고 스크립트를 복사한다. 파일 하나는 추적하지 않는다. */
function tinyRepo() {
  const base = mkdtempSync(join(tmpdir(), 'sumbada-zip-repo-'));
  const repo = join(base, 'sumbada');
  mkdirSync(join(repo, 'scripts'), { recursive: true });
  mkdirSync(join(repo, 'docs'));
  cpSync(SCRIPT, join(repo, 'scripts', 'make-zip.ps1'));
  writeFileSync(join(repo, 'docs', '한글 이름.md'), '가나다\n');
  writeFileSync(join(repo, 'keep.txt'), 'k');
  writeFileSync(join(repo, 'gone.txt'), 'g');
  writeFileSync(join(repo, 'untracked.db'), 'u');
  const git = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  assert.equal(git('init', '-q').status, 0);
  assert.equal(git('add', 'scripts', 'docs', 'keep.txt', 'gone.txt').status, 0);
  rmSync(join(repo, 'gone.txt')); // 추적하지만 작업 트리에서는 지워진 파일
  return { base, repo, script: join(repo, 'scripts', 'make-zip.ps1') };
}

test('make-zip -ListOnly: Korean file names stay intact, deleted tracked files are skipped, untracked files are left out, and uncommitted changes are announced', { skip }, () => {
  const { base, repo, script } = tinyRepo();
  try {
    const r = runList(script, repo);
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    assert.deepEqual([...r.lines].sort(), ['docs/한글 이름.md', 'keep.txt', 'scripts/make-zip.ps1']);
    assert.ok(r.stderr.includes('커밋하지 않은 변경'), r.stderr);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('make-zip (real run in a throwaway repo): the zip lands beside the repo and holds only the tracked files', { skip }, () => {
  const { base, repo, script } = tinyRepo();
  try {
    assert.match(readFileSync(script, 'utf8'), /\[switch\]\s*\$ListOnly/);
    const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { cwd: repo, encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    const zip = join(base, 'sumbada_v1.zip');
    assert.ok(existsSync(zip), r.stdout);
    const out = join(base, 'out');
    mkdirSync(out);
    const x = spawnSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', zip, '-C', out], { encoding: 'utf8' });
    assert.equal(x.status, 0, x.stderr);
    const listing = [];
    const walk = (d, rel) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(join(d, e.name), `${rel}${e.name}/`); else listing.push(`${rel}${e.name}`); } };
    walk(out, '');
    assert.deepEqual(listing.sort(), ['sumbada/docs/한글 이름.md', 'sumbada/keep.txt', 'sumbada/scripts/make-zip.ps1']);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('make-zip docs say the zip holds only git-tracked files', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.ok(readme.includes('git 이 추적하는 파일만'), 'README: 추적하는 파일만 담는다고 적어야 해요');
  assert.ok(readme.includes('-ListOnly'), 'README: 목록만 보는 방법(-ListOnly)을 적어야 해요');
  assert.ok(!readme.includes('배포 zip 에는 data·backups·올린 이미지가 들어가지 않아요'), 'README 의 옛 설명이 남아 있어요');
});

// 추적 중이어도 담지 않는 것: .env 와 변형(.env.example 은 담음), data/·backups/ 아래, uploads/ 아래(.gitkeep 은 담음). 뺀 것이 있으면 오류 출력으로 알린다.
const SENTENCE = 'git 이 추적하는 파일만 담고, 그 가운데 .env·data·backups·uploads 안의 파일은 뺍니다';
test('make-zip -ListOnly: tracked .env, .env.*, data/, backups/ and uploads/ files are left out (.env.example and uploads .gitkeep stay) and the skipped ones are announced', { skip }, () => {
  const { base, repo, script } = tinyRepo();
  try {
    mkdirSync(join(repo, 'data'));
    mkdirSync(join(repo, 'backups'));
    mkdirSync(join(repo, 'uploads', 'media'), { recursive: true });
    mkdirSync(join(repo, 'docs', 'data'), { recursive: true });
    const files = { '.env': 'A=1\n', '.env.production': 'B=2\n', '.env.example': 'C=3\n', 'data/x.db': 'db', 'backups/y.json': '{}', 'uploads/media/a.png': 'png', 'uploads/media/.gitkeep': '', 'docs/data/keep.md': 'k' };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(repo, name), text);
    const add = spawnSync('git', ['-C', repo, 'add', '-f', ...Object.keys(files)], { encoding: 'utf8' });
    assert.equal(add.status, 0, add.stderr);
    const r = runList(script, repo);
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    assert.deepEqual([...r.lines].sort(), ['.env.example', 'docs/data/keep.md', 'docs/한글 이름.md', 'keep.txt', 'scripts/make-zip.ps1', 'uploads/media/.gitkeep']);
    const line = r.stderr.split(/\r?\n/).find((l) => l.includes('추적 중이지만 담지 않은 파일'));
    assert.ok(line, r.stderr);
    assert.ok(line.includes('추적 중이지만 담지 않은 파일 5개:'), line);
    for (const name of ['.env', '.env.production', 'data/x.db', 'backups/y.json', 'uploads/media/a.png']) assert.ok(line.includes(name), `${name} 가 안내에 없어요: ${line}`);
    assert.ok(!line.includes('.env.example') && !line.includes('.gitkeep'), line);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('make-zip: nothing is announced when nothing tracked was left out', { skip }, () => {
  const { base, repo, script } = tinyRepo();
  try {
    const r = runList(script, repo);
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    assert.ok(!r.stderr.includes('추적 중이지만 담지 않은 파일'), r.stderr);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('make-zip docs and the script say exactly what the script does', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const deploy = readFileSync(join(ROOT, 'docs', 'DEPLOY.md'), 'utf8');
  assert.ok(src().includes(SENTENCE), 'make-zip.ps1 의 설명');
  assert.ok(readme.includes(SENTENCE), 'README');
  assert.ok(deploy.includes(SENTENCE), 'docs/DEPLOY.md');
  assert.ok(readme.includes('설정으로 이름을 바꾼') || deploy.includes('설정으로 이름을 바꾼'), '이름을 바꾼 폴더는 추적하지 않는 한 담기지 않는다는 설명');
  for (const old of ['추적하지 않는 파일은 들어가지 않아요)', '이 폴더들 안의 데이터·올린 이미지는 들어가지 않아요']) assert.ok(!readme.includes(old), `README 의 옛 문장: ${old}`);
});

test('make-zip -ListOnly: .env is recognised whatever its letter case (.ENV, .Env.local, nested .ENV.production); only the exact .env.example is kept', { skip }, () => {
  const { base, repo, script } = tinyRepo();
  try {
    mkdirSync(join(repo, 'config'));
    // NTFS 는 .env 와 .ENV 를 같은 파일로 보므로 이 저장소에는 대문자 변형만 둔다.
    const files = { '.ENV': 'A=1\n', '.Env.local': 'B=2\n', 'config/.ENV.production': 'C=3\n', 'config/.env.example': 'D=4\n', '.ENV.EXAMPLE': 'E=5\n' };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(repo, name), text);
    const add = spawnSync('git', ['-C', repo, 'add', '-f', ...Object.keys(files)], { encoding: 'utf8' });
    assert.equal(add.status, 0, add.stderr);
    const r = runList(script, repo);
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    assert.deepEqual([...r.lines].sort(), ['config/.env.example', 'docs/한글 이름.md', 'keep.txt', 'scripts/make-zip.ps1']);
    const line = r.stderr.split(/\r?\n/).find((l) => l.includes('추적 중이지만 담지 않은 파일'));
    assert.ok(line && line.includes('4개'), r.stderr);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('make-zip docs say what the script does with .env letter case and with uploads (.gitkeep only)', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const deploy = readFileSync(join(ROOT, 'docs', 'DEPLOY.md'), 'utf8');
  for (const [name, text] of [['README', readme], ['DEPLOY', deploy], ['make-zip.ps1', src()]]) {
    assert.ok(text.includes('대소문자'), `${name}: .env 는 대소문자를 가리지 않고 뺀다고 적어야 해요`);
    assert.ok(/uploads[^\n]{0,30}\.gitkeep/.test(text), `${name}: uploads 안에서는 .gitkeep 만 담는다고 적어야 해요`);
  }
  assert.ok(readme.includes('마지막 이름이 정확히 `.env.example` 인 파일') && deploy.includes('마지막 이름이 정확히 `.env.example` 인 파일'));
  assert.ok(readme.includes('uploads 안에서는 `.gitkeep` 만 담아요') && deploy.includes('uploads 안에서는 `.gitkeep` 만 담아요'));
});

test('[7-마] make-zip -ListOnly: a tracked .env.example under data/, backups/ or uploads/ is left out too (the folder rule comes before the .env rule); one anywhere else is kept', { skip }, () => {
  const { base, repo, script } = tinyRepo();
  try {
    for (const d of ['data', 'backups', 'uploads/media', 'config']) mkdirSync(join(repo, d), { recursive: true });
    const files = { '.env.example': 'A=1\n', 'config/.env.example': 'B=2\n', 'data/.env.example': 'C=3\n', 'backups/.env.example': 'D=4\n', 'uploads/.env.example': 'E=5\n', 'uploads/media/.env.example': 'F=6\n', 'uploads/media/.gitkeep': '' };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(repo, name), text);
    const add = spawnSync('git', ['-C', repo, 'add', '-f', ...Object.keys(files)], { encoding: 'utf8' });
    assert.equal(add.status, 0, add.stderr);
    const r = runList(script, repo);
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    assert.deepEqual([...r.lines].sort(), ['.env.example', 'config/.env.example', 'docs/한글 이름.md', 'keep.txt', 'scripts/make-zip.ps1', 'uploads/media/.gitkeep']);
    const line = r.stderr.split(/\r?\n/).find((l) => l.includes('추적 중이지만 담지 않은 파일'));
    assert.ok(line && line.includes('4개'), r.stderr);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('[8-나] make-zip: the script checks data/·backups/, then every non-last part for .env, then uploads, then the last name, and README, DEPLOY and the script describe that order', () => {
  const text = src();
  const fn = text.slice(text.indexOf('function Test-NeverPack'), text.indexOf('$held = '));
  const at = (needle) => { const i = fn.indexOf(needle); assert.ok(i >= 0, `못 찾음: ${needle}`); return i; };
  const order = [at("StartsWith('data/'"), at('Test-EnvName $parts[$i]'), at("StartsWith('uploads/'"), at("-ceq '.env.example'"), at('Test-EnvName $leaf')];
  assert.deepEqual([...order].sort((x, y) => x - y), order, '① data/·backups/ → ② .env 칸 → ③ uploads → ④ 마지막 이름 순서여야 해요');
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const deploy = readFileSync(join(ROOT, 'docs', 'DEPLOY.md'), 'utf8');
  const doc = '아래 순서로 봐요. ① 저장소 맨 위의 data/·backups/ 아래는 모두 빼요 (그 안의 `.env.example` 도 담지 않아요). ② 경로의 마지막이 아닌 어느 칸이든 (폴더 이름이어도) 이름이 .env 이거나 .env. 으로 시작하면 대소문자를 가리지 않고 빼요 (uploads/.env.local/.gitkeep 처럼 uploads 안이어도 빠져요). ③ 저장소 맨 위의 uploads 안에서는 `.gitkeep` 만 담아요. ④ 마지막 이름이 .env 이거나 .env. 으로 시작하면 대소문자를 가리지 않고 빼요. 예외는 하나, 마지막 이름이 정확히 `.env.example` 인 파일이고 그 앞 칸에 그런 이름이 없을 때예요 (docs/data/ 처럼 더 깊은 곳의 data 폴더에는 ①·③ 이 닿지 않아요).';
  for (const [name, text2] of [['README', readme], ['DEPLOY', deploy]]) {
    assert.ok(text2.includes(doc), `${name}: 순서를 적은 문장`);
    assert.ok(!text2.includes('폴더 규칙을 먼저 봐요'), `${name}: 옛 순서 문장이 남았어요`);
    assert.ok(!text2.includes('그다음 .env 규칙'), `${name}: 옛 순서 문장이 남았어요`);
  }
  for (const needle of ['① 저장소 맨 위의 data/·backups/ 아래는 모두 뺍니다', '② 경로의 마지막이 아닌 어느 칸이든', '③ 저장소 맨 위의 uploads 안에서는 .gitkeep 만 담습니다', '④ 마지막 이름이 .env']) {
    assert.ok(text.includes(needle), `make-zip.ps1 머리 설명: ${needle}`);
  }
  assert.ok(!text.includes('폴더 규칙을 먼저'), 'make-zip.ps1: 옛 순서 문장이 남았어요');
});

test('[8-나] the expected-result table is consistent with the order-free OR rule, so the one the real-repo test uses is the same rule', () => {
  for (const [path, excluded] of EXPECTED) assert.equal(neverPack(path), excluded, path);
  // 표가 겹침을 실제로 다룬다: 옛 순서(uploads 가 .env 칸보다 먼저)면 답이 달라지는 경로가 표에 있다
  const oldOrder = (path) => {
    const lower = path.toLowerCase();
    if (lower.startsWith('data/') || lower.startsWith('backups/')) return true;
    if (lower.startsWith('uploads/')) return path.split('/').at(-1) !== '.gitkeep';
    const parts = path.split('/');
    if (parts.slice(0, -1).some(isEnvName)) return true;
    return parts.at(-1) !== '.env.example' && isEnvName(parts.at(-1));
  };
  const differs = EXPECTED.filter(([path, excluded]) => oldOrder(path) !== excluded).map(([path]) => path);
  assert.ok(differs.includes('uploads/.env.local/.gitkeep'), `표가 옛 순서의 오류를 잡지 못해요: ${differs}`);
});

test('[8-나] make-zip -ListOnly: the real script gives exactly the expected-result table for the overlapping paths (uploads/.env.local/.gitkeep is left out, uploads/.gitkeep and uploads/a/.gitkeep stay)', { skip }, () => {
  const { base, repo, script } = tinyRepo();
  try {
    for (const [path] of EXPECTED) {
      mkdirSync(join(repo, dirname(path)), { recursive: true });
      writeFileSync(join(repo, path), 'x');
    }
    const add = spawnSync('git', ['-C', repo, 'add', '-f', ...EXPECTED.map(([path]) => path)], { encoding: 'utf8' });
    assert.equal(add.status, 0, add.stderr);
    const r = runList(script, repo);
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    const packed = new Set(r.lines);
    for (const [path, excluded] of EXPECTED) assert.equal(!packed.has(path), excluded, `${path}: 기대는 ${excluded ? '뺀다' : '담는다'}`);
    // 표에 없는 파일(저장소의 기본 파일)은 그대로 담긴다
    for (const base0 of ['docs/한글 이름.md', 'keep.txt', 'scripts/make-zip.ps1']) assert.ok(packed.has(base0), base0);
    const line = r.stderr.split(/\r?\n/).find((l) => l.includes('추적 중이지만 담지 않은 파일'));
    assert.ok(line && line.includes(`${EXPECTED.filter(([, ex]) => ex).length}개`), r.stderr);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// 고침 7차-b [E]: .env 규칙은 경로의 어느 칸이든 본다. data/·backups/·uploads/ 규칙은 저장소 맨 위의 폴더만 본다.
test('[7b-E] make-zip -ListOnly: a folder named .env or .env.* hides everything under it (the .env rule looks at every part of the path); only a .env.example file with no such folder above it is kept', { skip }, () => {
  const { base, repo, script } = tinyRepo();
  try {
    for (const d of ['.env', 'config/.env.local', '.env.example', '.ENV.Local', 'config', 'server/data', 'app']) mkdirSync(join(repo, d), { recursive: true });
    const files = {
      '.env/secret.json': '{}', 'config/.env.local/keys.txt': 'k', '.env.example/x': 'x', '.ENV.Local/y.txt': 'y', '.env/.env.example': 'z',
      'config/.env.example': 'ok', 'app/.env.example': 'ok', 'server/data/x': 'ok',
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(repo, name), text);
    const add = spawnSync('git', ['-C', repo, 'add', '-f', ...Object.keys(files)], { encoding: 'utf8' });
    assert.equal(add.status, 0, add.stderr);
    const r = runList(script, repo);
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    assert.deepEqual([...r.lines].sort(), ['app/.env.example', 'config/.env.example', 'docs/한글 이름.md', 'keep.txt', 'scripts/make-zip.ps1', 'server/data/x']);
    const line = r.stderr.split(/\r?\n/).find((l) => l.includes('추적 중이지만 담지 않은 파일'));
    assert.ok(line && line.includes('5개'), r.stderr);
    for (const name of ['.env/secret.json', 'config/.env.local/keys.txt', '.env.example/x', '.ENV.Local/y.txt', '.env/.env.example']) assert.ok(line.includes(name), `${name} 가 안내에 없어요: ${line}`);
    // 시험의 예상 규칙(neverPack)도 같은 답을 낸다
    for (const name of Object.keys(files)) assert.equal(neverPack(name), !r.lines.includes(name), name);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('[7b-E] make-zip: data/·backups/·uploads/ are only the repository top-level folders (docs/data/keep.md and server/data/x are packed), and the docs say so and describe the .env rule for every part of the path', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const deploy = readFileSync(join(ROOT, 'docs', 'DEPLOY.md'), 'utf8');
  for (const [name, text] of [['README', readme], ['DEPLOY', deploy]]) {
    assert.ok(text.includes('(docs/data/ 처럼 더 깊은 곳의 data 폴더에는 ①·③ 이 닿지 않아요)'), `${name}: 맨 위 폴더만 본다는 문장`);
    assert.ok(text.includes('② 경로의 마지막이 아닌 어느 칸이든 (폴더 이름이어도) 이름이 .env 이거나 .env. 으로 시작하면 대소문자를 가리지 않고 빼요'), `${name}: .env 규칙 문장`);
    assert.ok(!text.includes('저장소 어느 폴더에 있든 .env 와 .env.* 는'), `${name}: 옛 문장(마지막 이름만 본다)이 남았어요`);
  }
  // README 폴더 구조 절의 한 줄도 같은 뜻
  assert.ok(readme.includes('(data·backups·uploads 는 저장소 맨 위의 폴더만 보고, .env 는 경로의 어느 칸이든 봐요)'));
  const text = src();
  assert.ok(text.includes('저장소 맨 위의 data/·backups/') && text.includes('마지막이 아닌 어느 칸이든'), 'make-zip.ps1 머리 설명');
  const fn = text.slice(text.indexOf('function Test-NeverPack'), text.indexOf('$held = '));
  assert.ok(fn.includes('Split(') && /for \(/.test(fn), '경로의 앞 칸을 하나씩 본다');
});
