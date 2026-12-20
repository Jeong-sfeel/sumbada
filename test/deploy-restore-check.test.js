// 백업 복원 확인 도구(deploy/restore-check.mjs): 백업 파일을 임시 폴더의 빈 DB 에 되돌려 보고 표별 줄 수를 견준다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startApp, signupViaHttp, FIXED_NOW } from './helpers.js';
import { buildBackup } from '../server/services/backup.js';
import { addMedia } from '../server/services/media.js';
import { checkRestore, compareCounts, findLatestBackup, formatRestoreReport } from '../deploy/restore-check.mjs';

const SCRIPT = fileURLToPath(new URL('../deploy/restore-check.mjs', import.meta.url));

/** 폴더 안 모든 항목의 (이름, 크기, 수정 시각) 목록. 값은 읽지 않는다. */
function snapshot(dir) {
  const out = [];
  const walk = (d, rel) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(d, e.name);
      const st = statSync(path);
      out.push(`${rel}${e.name}|${e.isDirectory() ? 'dir' : st.size}|${st.mtimeMs}`);
      if (e.isDirectory()) walk(path, `${rel}${e.name}/`);
    }
  };
  walk(dir, '');
  return out;
}

/** 회원 둘과 이미지 하나가 든 앱을 만들고, 회원 포함 백업 파일을 임시 폴더에 쓴다. */
async function makeBackupFile(prepare = () => {}) {
  const app = await startApp();
  const work = mkdtempSync(join(tmpdir(), 'sumbada-rc-test-'));
  const uploadsDir = join(work, 'uploads');
  mkdirSync(join(uploadsDir, 'media'), { recursive: true });
  mkdirSync(join(uploadsDir, 'profile'), { recursive: true });
  const backupsDir = join(work, 'backups');
  mkdirSync(backupsDir);
  const c1 = app.client();
  await signupViaHttp(c1, { phone: '01011114444', nickname: '복원테스트1' });
  const c2 = app.client();
  await signupViaHttp(c2, { phone: '01022224444', nickname: '복원테스트2', gender: 'F', seeking: 'M' });
  writeFileSync(join(uploadsDir, 'media', 'rc1.png'), 'PNGDATA');
  addMedia(app.db, { filename: 'rc1.png', originalName: 'rc1.png', mime: 'image/png', size: 7, alt: '', uploadedBy: 1 }, FIXED_NOW);
  prepare(app);
  const backup = buildBackup(app.db, { includeMembers: true, uploadsDir }, FIXED_NOW);
  const file = join(backupsDir, 'auto-20261220-030000.json');
  writeFileSync(file, JSON.stringify(backup));
  return { app, work, backup, file, backupsDir };
}

test('checkRestore: a real member backup restores into a temporary empty DB and every table and the image count match', async () => {
  const { app, work, backup, file } = await makeBackupFile();
  const tmpRoot = mkdtempSync(join(tmpdir(), 'sumbada-rc-root-'));
  try {
    const r = await checkRestore(file, { tmpRoot });
    assert.equal(r.error, undefined, r.error);
    assert.equal(r.ok, true, formatRestoreReport(r));
    assert.equal(r.includesMembers, true);
    const users = r.tables.find((t) => t.table === 'users');
    assert.equal(users.inBackup, backup.tables.users.length);
    assert.ok(users.inBackup >= 2);
    assert.equal(users.restored, users.inBackup);
    assert.ok(r.tables.every((t) => t.same), formatRestoreReport(r));
    assert.ok(r.tables.some((t) => t.table === 'content_versions'));
    assert.deepEqual(r.files, { inBackup: 1, restored: 1, same: true });
    // 임시 폴더는 성공해도 남지 않는다
    assert.deepEqual(readdirSync(tmpRoot), []);
  } finally { rmSync(tmpRoot, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); await app.close(); }
});

test('checkRestore: leaves the folder holding the backup, and its uploads, untouched (names, sizes and modified times)', async () => {
  const { app, work, file } = await makeBackupFile();
  const tmpRoot = mkdtempSync(join(tmpdir(), 'sumbada-rc-root-'));
  try {
    const before = snapshot(work);
    assert.ok(before.length >= 5);
    await checkRestore(file, { tmpRoot });
    assert.deepEqual(snapshot(work), before);
  } finally { rmSync(tmpRoot, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); await app.close(); }
});

test('checkRestore: a backup with a member row cut out is refused (broken links), and the temporary folder is still removed', async () => {
  const { app, work, backup, file } = await makeBackupFile();
  const tmpRoot = mkdtempSync(join(tmpdir(), 'sumbada-rc-root-'));
  try {
    const cut = structuredClone(backup);
    const victim = cut.tables.users.find((u) => u.nickname === '복원테스트1');
    cut.tables.users = cut.tables.users.filter((u) => u.id !== victim.id);
    const cutFile = join(work, 'backups', 'auto-20261220-030100.json');
    writeFileSync(cutFile, JSON.stringify(cut));
    const r = await checkRestore(cutFile, { tmpRoot });
    assert.equal(r.ok, false);
    assert.ok(r.error && r.error.length > 0);
    assert.match(r.error, /^되돌리기가 거절됐어요 \(400 invalid_backup\)$/, '오류 글 원문이 아니라 오류 종류만');
    assert.ok(!JSON.stringify(r).includes('복원테스트'), '회원 값은 결과에 없어요');
    assert.deepEqual(readdirSync(tmpRoot), [], '실패해도 임시 폴더가 남지 않아요');
    // 파일이 아닌 것·JSON 이 아닌 것도 실패로 돌려주고 던지지 않는다
    const junk = join(work, 'backups', 'auto-20261220-030200.json');
    writeFileSync(junk, 'not json');
    const r2 = await checkRestore(junk, { tmpRoot });
    assert.equal(r2.ok, false);
    const r3 = await checkRestore(join(work, 'nope.json'), { tmpRoot });
    assert.equal(r3.ok, false);
    assert.deepEqual(readdirSync(tmpRoot), []);
  } finally { rmSync(tmpRoot, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); await app.close(); }
});

test('compareCounts: a table whose restored count differs from the backup is reported as different', () => {
  const rows = compareCounts(['users', 'posts', 'media'], { users: [{}, {}], posts: [{}], media: [] }, { users: 2, posts: 0, media: 0 });
  assert.deepEqual(rows, [
    { table: 'users', inBackup: 2, expected: 2, restored: 2, same: true },
    { table: 'posts', inBackup: 1, expected: 1, restored: 0, same: false },
    { table: 'media', inBackup: 0, expected: 0, restored: 0, same: true },
  ]);
  // site_state: 되돌리기는 data_marker 줄을 새 값으로 덮으므로 (백업의 그 줄 빼고 + 1) 이 기대 줄 수다
  const site = compareCounts(['site_state'], { site_state: [{ key: 'published_version' }, { key: 'data_marker' }] }, { site_state: 2 });
  assert.deepEqual(site, [{ table: 'site_state', inBackup: 2, expected: 2, restored: 2, same: true }]);
  const site2 = compareCounts(['site_state'], { site_state: [{ key: 'published_version' }] }, { site_state: 2 });
  assert.deepEqual(site2, [{ table: 'site_state', inBackup: 1, expected: 2, restored: 2, same: true, reason: '데이터 표시 줄을 새로 씀' }]);
});

test('formatRestoreReport: prints table names, counts and same/different only, and the final verdict', async () => {
  const { app, work, file } = await makeBackupFile();
  const tmpRoot = mkdtempSync(join(tmpdir(), 'sumbada-rc-root-'));
  try {
    const r = await checkRestore(file, { tmpRoot });
    const text = formatRestoreReport(r);
    assert.match(text, /users\s+.*같음/);
    assert.ok(!text.includes('복원테스트') && !text.includes('01011114444'), '회원 값은 출력하지 않아요');
    assert.match(formatRestoreReport({ ok: false, error: '복원이 거절됐어요', tables: [], files: null }), /실패/);
    const bad = formatRestoreReport({ ...r, ok: false, tables: r.tables.map((t, i) => (i === 0 ? { ...t, restored: t.inBackup + 1, same: false } : t)) });
    assert.match(bad, /다름/);
  } finally { rmSync(tmpRoot, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); await app.close(); }
});

test('findLatestBackup: the newest server-made backup file name wins (-10 after -2); other files are ignored', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-rc-latest-'));
  try {
    assert.equal(findLatestBackup(dir), null);
    for (const n of ['auto-20261220-030000.json', 'auto-20261220-030000-2.json', 'auto-20261220-030000-10.json', 'auto-20261219-230000.json', 'notes.json', 'auto-bad.json']) writeFileSync(join(dir, n), '{}');
    assert.equal(findLatestBackup(dir), join(dir, 'auto-20261220-030000-10.json'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('CLI: a good backup file exits 0 with "같음" lines; a broken one exits 1; nothing is left in the temporary folder it was given', async () => {
  const { app, work, file } = await makeBackupFile();
  const tmpRoot = mkdtempSync(join(tmpdir(), 'sumbada-rc-root-'));
  try {
    const env = { ...process.env, TMPDIR: tmpRoot, TEMP: tmpRoot, TMP: tmpRoot };
    const ok = spawnSync(process.execPath, [SCRIPT, file], { encoding: 'utf8', env, timeout: 120000 });
    assert.equal(ok.status, 0, `${ok.stdout}\n${ok.stderr}`);
    assert.match(ok.stdout, /같음/);
    assert.ok(!ok.stdout.includes('복원테스트'));
    const junk = join(work, 'backups', 'auto-20261220-030200.json');
    writeFileSync(junk, JSON.stringify({ hello: 1 }));
    const bad = spawnSync(process.execPath, [SCRIPT, junk], { encoding: 'utf8', env, timeout: 120000 });
    assert.equal(bad.status, 1, `${bad.stdout}\n${bad.stderr}`);
    assert.deepEqual(readdirSync(tmpRoot), []);
    assert.ok(readFileSync(file, 'utf8').length > 0);
  } finally { rmSync(tmpRoot, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); await app.close(); }
});

const DAY = 24 * 3600 * 1000;

test('compareCounts: inquiries done more than 365 days before the restore time are expected to be gone (same rule as purgeOldInquiries); open ones stay', () => {
  const now = Date.parse('2026-12-20T00:00:00Z');
  const rows = [
    { status: 'done', updated_at: now - 366 * DAY }, // 지워짐
    { status: 'done', updated_at: now - 364 * DAY },
    { status: 'new', updated_at: now - 900 * DAY }, // 처리 전이라 남음
    { status: 'in_progress', updated_at: now - 900 * DAY },
  ];
  const [row] = compareCounts(['inquiries'], { inquiries: rows }, { inquiries: 3 }, now);
  assert.equal(row.inBackup, 4);
  assert.equal(row.expected, 3);
  assert.equal(row.same, true);
  assert.match(row.reason, /문의/);
});

test('checkRestore: a real backup holding an expired inquiry is still "same" (the restore removes it and the tool expects that), and the report says why', async () => {
  const old = Date.now() - 400 * DAY;
  const { app, work, file, backup } = await makeBackupFile(({ db }) => {
    const add = db.prepare("insert into inquiries(name, contact, message, status, created_at, updated_at) values ('n','c','m',?,?,?)");
    add.run('done', old, old);
    add.run('done', Date.now(), Date.now());
    add.run('new', old, old);
  });
  const tmpRoot = mkdtempSync(join(tmpdir(), 'sumbada-rc-root-'));
  try {
    assert.equal(backup.tables.inquiries.length, 3);
    const r = await checkRestore(file, { tmpRoot });
    assert.equal(r.ok, true, formatRestoreReport(r));
    const inq = r.tables.find((t) => t.table === 'inquiries');
    assert.deepEqual([inq.inBackup, inq.expected, inq.restored], [3, 2, 2]);
    assert.match(formatRestoreReport(r), /inquiries.*기대 2줄.*문의.*같음/);
  } finally { rmSync(tmpRoot, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); await app.close(); }
});

test('checkRestore: a backup that lists images it could not hold (missingImages) is not a success either; the names are never printed', async () => {
  const { app, work, backup } = await makeBackupFile();
  const tmpRoot = mkdtempSync(join(tmpdir(), 'sumbada-rc-root-'));
  try {
    const partial = { ...backup, filesSkipped: false, missingImages: ['secret-c.png'] };
    const f = join(work, 'backups', 'auto-20261220-030400.json');
    writeFileSync(f, JSON.stringify(partial));
    const r = await checkRestore(f, { tmpRoot });
    assert.equal(r.error, undefined, r.error);
    assert.equal(r.ok, false);
    assert.equal(r.missingImages, 1);
    assert.ok(r.tables.every((t) => t.same) && r.files.same, '줄 수와 파일 수는 같아도 성공이 아니에요');
    const text = formatRestoreReport(r);
    assert.match(text, /담지 못한 이미지가 1개/);
    assert.ok(!text.includes('secret-c'), '이미지 이름은 출력하지 않아요');
    assert.match(text, /결과: 실패/);
  } finally { rmSync(tmpRoot, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); await app.close(); }
});

test('checkRestore: a backup whose tables point at an image that is not in its files (and no filesSkipped / missingImages flag) is not a success; only the count is printed', async () => {
  const { app, work, backup } = await makeBackupFile();
  const tmpRoot = mkdtempSync(join(tmpdir(), 'sumbada-rc-root-'));
  try {
    assert.ok(backup.files['media/rc1.png'], '준비: 정상 백업에는 그 이미지가 들어 있어요');
    assert.ok(backup.tables.media.some((m) => m.filename === 'rc1.png'));
    const files = { ...backup.files };
    delete files['media/rc1.png'];
    const holed = { ...backup, files, filesSkipped: false, missingImages: [] };
    const f = join(work, 'backups', 'auto-20261220-030500.json');
    writeFileSync(f, JSON.stringify(holed));
    const r = await checkRestore(f, { tmpRoot });
    assert.equal(r.error, undefined, r.error);
    assert.equal(r.ok, false, formatRestoreReport(r));
    assert.ok(r.tables.every((t) => t.same) && r.files.same, '줄 수와 파일 수(0=0)는 같아도 성공이 아니에요');
    assert.equal(r.unrestoredImages, 1);
    const text = formatRestoreReport(r);
    assert.match(text, /1개/);
    assert.ok(!text.includes('rc1'), '이미지 이름은 출력하지 않아요');
    assert.match(text, /결과: 실패/);
    assert.deepEqual(readdirSync(tmpRoot), []);
    // 정상 백업은 그대로 성공이고, 빠진 이미지는 0개
    const good = join(work, 'backups', 'auto-20261220-030600.json');
    writeFileSync(good, JSON.stringify(backup));
    const ok = await checkRestore(good, { tmpRoot });
    assert.equal(ok.ok, true, formatRestoreReport(ok));
    assert.equal(ok.unrestoredImages, 0);
  } finally { rmSync(tmpRoot, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); await app.close(); }
});

test('checkRestore: "회원 정보 포함" follows the tables that were actually restored, not the includesMembers flag in the file', async () => {
  const { app, work, backup } = await makeBackupFile();
  const tmpRoot = mkdtempSync(join(tmpdir(), 'sumbada-rc-root-'));
  try {
    // 회원 표는 그대로 들어 있는데 표시만 false 인 (또는 빠진) 백업
    for (const [name, flagged] of [['auto-20261220-031000.json', { ...backup, includesMembers: false }], ['auto-20261220-031100.json', (({ includesMembers, ...rest }) => rest)(backup)]]) {
      const f = join(work, 'backups', name);
      writeFileSync(f, JSON.stringify(flagged));
      const r = await checkRestore(f, { tmpRoot });
      assert.equal(r.error, undefined, r.error);
      const restoredUsers = r.tables.some((t) => t.table === 'users');
      assert.equal(r.includesMembers, restoredUsers, name);
      assert.ok(formatRestoreReport(r).includes(restoredUsers ? '회원 정보 포함' : '회원 정보 없음'), name);
      assert.equal(restoredUsers, true, '이 백업은 회원 표가 되돌려져요');
    }
  } finally {
    await app.close();
    rmSync(work, { recursive: true, force: true });
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('checkRestore: a backup whose images were all left out (filesSkipped) is not a success, even though 0 = 0 images; missingImages are counted, never listed', async () => {
  const { app, work, backup } = await makeBackupFile();
  const tmpRoot = mkdtempSync(join(tmpdir(), 'sumbada-rc-root-'));
  try {
    const skipped = { ...backup, filesSkipped: true, files: {}, missingImages: ['secret-a.png', 'secret-b.png'] };
    const f = join(work, 'backups', 'auto-20261220-030300.json');
    writeFileSync(f, JSON.stringify(skipped));
    const r = await checkRestore(f, { tmpRoot });
    assert.equal(r.ok, false);
    assert.equal(r.filesSkipped, true);
    assert.equal(r.missingImages, 2);
    assert.ok(r.tables.every((t) => t.same), '줄 수 자체는 같아도 성공이 아니에요');
    const text = formatRestoreReport(r);
    assert.match(text, /이 백업에는 이미지가 빠져 있어요/);
    assert.match(text, /2개/);
    assert.ok(!text.includes('secret-a'), '이미지 이름은 출력하지 않아요');
    assert.match(text, /결과: 실패/);
    assert.deepEqual(readdirSync(tmpRoot), []);
    const cli = spawnSync(process.execPath, [SCRIPT, f], { encoding: 'utf8', env: { ...process.env, TMPDIR: tmpRoot, TEMP: tmpRoot, TMP: tmpRoot }, timeout: 120000 });
    assert.equal(cli.status, 1, `${cli.stdout}\n${cli.stderr}`);
    assert.match(cli.stdout, /이미지가 빠져 있어요/);
  } finally { rmSync(tmpRoot, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); await app.close(); }
});
