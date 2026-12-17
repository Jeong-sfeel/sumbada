// 이미지 이름·경로는 앱이 스스로 쓰는 모양만 받고 지운다.
// - 되돌리기: media.filename 은 폴더 구분자 없는 한 칸 이름, users.photo_path 는 비어 있거나 정확히 /uploads/profile/<이름> 이고 두 회원이 같은 경로를 쓰지 않는다.
// - 삭제: 저장된 값과 다른 이름을 만들지 않는다 (끝 이름만 따서 지우지 않는다), 다른 회원이 쓰는 사진 파일은 지우지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';
import { seedIfEmpty } from '../server/seed/index.js';
import { buildBackup, restoreBackup, autoBackup } from '../server/services/backup.js';
import { addMedia, deleteMedia } from '../server/services/media.js';
import { makeUser, startApp, signupViaHttp, SEED_ENV, FIXED_NOW } from './helpers.js';

const MESSAGE = '이미지 이름이나 사진 경로가 맞지 않는 백업이라 되돌리지 않았어요.';
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-img-names-'));
  const uploadsDir = join(dir, 'uploads');
  mkdirSync(join(uploadsDir, 'profile'), { recursive: true });
  mkdirSync(join(uploadsDir, 'media'), { recursive: true });
  const db = openDb(join(dir, 'x.db'));
  await seedIfEmpty(db, SEED_ENV);
  return { db, dir, uploadsDir, backupsDir: join(dir, 'backups'), close: () => db.close() };
}
const put = (uploadsDir, kind, name) => writeFileSync(join(uploadsDir, kind, name), 'x');
const mediaRow = (db, filename) => addMedia(db, { filename, originalName: filename, mime: 'image/png', size: 1 }, FIXED_NOW);
const snapshot = (db) => JSON.stringify({
  media: db.prepare('select filename from media order by id').all(),
  photos: db.prepare('select id, photo_path from users order by id').all(),
});
const quiet = (fn) => {
  const original = console.error;
  const calls = [];
  console.error = (...a) => calls.push(a.map(String).join(' '));
  try { return { result: fn(), calls }; } finally { console.error = original; }
};
function refuses(db, mutate, ctx) {
  const { result: b } = quiet(() => buildBackup(db, { includeMembers: true, uploadsDir: ctx.uploadsDir }, FIXED_NOW));
  const backup = JSON.parse(JSON.stringify(b));
  mutate(backup);
  const before = snapshot(db);
  assert.throws(
    () => quiet(() => restoreBackup(db, backup, { uploadsDir: ctx.uploadsDir, backupsDir: ctx.backupsDir }, FIXED_NOW)),
    (e) => e.status === 400 && e.code === 'invalid_backup' && e.message.startsWith(MESSAGE),
  );
  assert.equal(snapshot(db), before, 'a refused restore changed the database');
  assert.equal(existsSync(ctx.backupsDir), false, 'a refused restore made a pre-restore backup');
}

test('[가] restore refuses a media file name that holds a folder separator, and leaves the database and files alone', async () => {
  const ctx = await setup();
  try {
    for (const bad of ['sub/x.png', 'sub\\x.png', '../x.png', '..\\x.png', '/x.png', '.hidden.png', 'x.svg', 'bad name.png']) {
      refuses(ctx.db, (b) => { b.tables.media.push({ id: 900, filename: bad, original_name: 'x', mime: 'image/png', size: 1, alt: '', uploaded_by: null, created_at: FIXED_NOW }); }, ctx);
    }
  } finally { ctx.close(); }
});

test('[가] restore refuses two media rows with the same file name (even when only the letter case differs)', async () => {
  const ctx = await setup();
  try {
    const row = (id, filename) => ({ id, filename, original_name: 'x', mime: 'image/png', size: 1, alt: '', uploaded_by: null, created_at: FIXED_NOW });
    refuses(ctx.db, (b) => { b.tables.media.push(row(901, 'same.png'), row(902, 'same.png')); }, ctx);
    refuses(ctx.db, (b) => { b.tables.media.push(row(901, 'same.png'), row(902, 'SAME.png')); }, ctx);
  } finally { ctx.close(); }
});

test('[가] restore refuses a /uploads/... photo_path that is not exactly /uploads/profile/<name>, and two members on the same path', async () => {
  const ctx = await setup();
  try {
    const a = makeUser(ctx.db);
    const b2 = makeUser(ctx.db);
    for (const bad of ['/uploads/profile/sub/x.png', '/uploads/profile/../x.png', '/uploads/media/x.png', '/uploads/x.png', '/uploads/profile/', '/uploads/profile/x.svg', '/uploads/profile/.x.png', '/uploads/profile/a b.png', 'https://example.com/x.png', 'profile/x.png', 'x.png', 5]) {
      refuses(ctx.db, (b) => { b.tables.users.find((u) => u.id === a).photo_path = bad; }, ctx);
    }
    refuses(ctx.db, (b) => {
      b.tables.users.find((u) => u.id === a).photo_path = '/uploads/profile/same.png';
      b.tables.users.find((u) => u.id === b2).photo_path = '/uploads/profile/same.png';
    }, ctx);
  } finally { ctx.close(); }
});

test('[가] restore still accepts the shapes the app writes: empty photo_path, /uploads/profile/<name>, plain media names (and the seeded demo members)', async () => {
  const ctx = await setup();
  try {
    const a = makeUser(ctx.db);
    const b2 = makeUser(ctx.db);
    ctx.db.prepare('update users set photo_path=? where id=?').run('/uploads/profile/a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6.jpg', a);
    ctx.db.prepare("update users set photo_path='' where id=?").run(b2);
    put(ctx.uploadsDir, 'profile', 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6.jpg');
    mediaRow(ctx.db, 'fedcba98a6543210fedcba98b6543210.png');
    const { result: backup } = quiet(() => buildBackup(ctx.db, { includeMembers: true, uploadsDir: ctx.uploadsDir }, FIXED_NOW));
    assert.ok(backup.tables.users.length > 30, 'the demo members are part of the backup');
    const r = restoreBackup(ctx.db, JSON.parse(JSON.stringify(backup)), { uploadsDir: ctx.uploadsDir, backupsDir: ctx.backupsDir }, FIXED_NOW);
    assert.ok(r.restoredTables.includes('users') && r.restoredTables.includes('media'));
  } finally { ctx.close(); }
});

test('[가] a content-only backup is checked for media names too, and member photo paths are not looked at when the backup has no members', async () => {
  const ctx = await setup();
  try {
    // 회원의 사진 경로가 이상해도 회원 없는 백업은 그 경로를 보지 않는다: 알리지도 (missingImages), 거절하지도 않는다
    const u = makeUser(ctx.db);
    ctx.db.prepare('update users set photo_path=? where id=?').run('x.png', u);
    const { result: b } = quiet(() => buildBackup(ctx.db, { includeMembers: false, uploadsDir: ctx.uploadsDir }, FIXED_NOW));
    assert.equal(b.tables.users, undefined);
    assert.deepEqual(b.missingImages, []);
    const r = restoreBackup(ctx.db, JSON.parse(JSON.stringify(b)), { uploadsDir: ctx.uploadsDir, backupsDir: ctx.backupsDir }, FIXED_NOW);
    assert.ok(!r.restoredTables.includes('users'));
    assert.equal(ctx.db.prepare('select photo_path from users where id=?').get(u).photo_path, 'x.png', 'the member table was not touched');
    // 미디어 이름은 본다
    const bad = JSON.parse(JSON.stringify(b));
    bad.tables.media.push({ id: 900, filename: 'sub/x.png', original_name: 'x', mime: 'image/png', size: 1, alt: '', uploaded_by: null, created_at: FIXED_NOW });
    assert.throws(() => restoreBackup(ctx.db, bad, { uploadsDir: ctx.uploadsDir, backupsDir: ctx.backupsDir }, FIXED_NOW), (e) => e.code === 'invalid_backup' && e.message.startsWith(MESSAGE));
  } finally { ctx.close(); }
});

test('[가] deleting a media row whose stored name is not a one-piece image name drops only the row, never unlinks another file, and logs a line', async () => {
  const ctx = await setup();
  try {
    put(ctx.uploadsDir, 'media', 'x.png'); // 끝 이름이 같은 다른 정상 이미지
    mediaRow(ctx.db, 'x.png');
    const odd = ctx.db.prepare("insert into media(filename, original_name, mime, size, alt, created_at) values ('sub/x.png','x','image/png',1,'',?)").run(FIXED_NOW);
    const unlinked = [];
    const { calls } = quiet(() => deleteMedia(ctx.db, ctx.uploadsDir, Number(odd.lastInsertRowid), true, { unlinkSync: (f) => unlinked.push(f) }));
    assert.deepEqual(unlinked, [], 'a file was unlinked for a row whose name is not an image name');
    assert.equal(ctx.db.prepare("select count(*) c from media where filename='sub/x.png'").get().c, 0);
    assert.equal(ctx.db.prepare("select count(*) c from media where filename='x.png'").get().c, 1);
    assert.ok(existsSync(join(ctx.uploadsDir, 'media', 'x.png')));
    assert.equal(calls.length, 1, calls.join(' | '));
  } finally { ctx.close(); }
});

test('[가] a media row with a normal name is still deleted together with its file', async () => {
  const ctx = await setup();
  try {
    put(ctx.uploadsDir, 'media', 'ok.png');
    const m = mediaRow(ctx.db, 'ok.png');
    deleteMedia(ctx.db, ctx.uploadsDir, m.id, true);
    assert.equal(existsSync(join(ctx.uploadsDir, 'media', 'ok.png')), false);
  } finally { ctx.close(); }
});

test('[A] the backup lists every non-empty photo_path that is not exactly /uploads/profile/<name> in missingImages instead of dropping it silently', async () => {
  const ctx = await setup();
  try {
    const u = makeUser(ctx.db);
    put(ctx.uploadsDir, 'profile', 'x.png');
    const odd = ['/uploads/profile/sub/x.png', 'profile/x.png', 'x.png', 'https://example.com/x.png', '/Uploads/profile/x.png', '/uploads/media/x.png', '/uploads/profile/x.svg'];
    for (const path of odd) {
      ctx.db.prepare('update users set photo_path=? where id=?').run(path, u);
      const { result: b } = quiet(() => buildBackup(ctx.db, { includeMembers: true, uploadsDir: ctx.uploadsDir }, FIXED_NOW));
      assert.deepEqual(Object.keys(b.files), [], path);
      const expected = path === '/uploads/profile/x.svg' ? 'profile/x.svg' : path; // 이름만 틀린 /uploads/profile/<이름> 은 'profile/<이름>' 으로 적는다 (이미 있던 모양)
      assert.ok(b.missingImages.includes(expected), `${path}: ${JSON.stringify(b.missingImages)}`);
    }
    // 비어 있는 값(null·빈 글자)은 사진이 없는 회원이라 알릴 것이 없다
    for (const empty of ['', null]) {
      ctx.db.prepare('update users set photo_path=? where id=?').run(empty, u);
      const { result: c } = quiet(() => buildBackup(ctx.db, { includeMembers: true, uploadsDir: ctx.uploadsDir }, FIXED_NOW));
      assert.deepEqual(c.missingImages, []);
    }
    // 받는 모양이고 파일도 있으면 알릴 것이 없다
    ctx.db.prepare('update users set photo_path=? where id=?').run('/uploads/profile/x.png', u);
    const { result: d } = quiet(() => buildBackup(ctx.db, { includeMembers: true, uploadsDir: ctx.uploadsDir }, FIXED_NOW));
    assert.deepEqual(d.missingImages, []);
    assert.deepEqual(Object.keys(d.files), ['profile/x.png']);
  } finally { ctx.close(); }
});

const RESTORE_LINE = '[백업] 이 백업은 이미지 이름·사진 경로가 맞지 않는 줄이 있어 화면의 [백업으로 되돌리기] 로는 되돌릴 수 없어요:';
const opts = (ctx) => ({ uploadsDir: ctx.uploadsDir, backupsDir: ctx.backupsDir });
const restorable = (ctx, backup) => {
  try { quiet(() => restoreBackup(ctx.db, JSON.parse(JSON.stringify(backup)), opts(ctx), FIXED_NOW)); return true; } catch (e) {
    if (e.code === 'invalid_backup' && e.message.startsWith(MESSAGE)) return false;
    throw e;
  }
};

test('[D] a backup made from rows the restore would refuse is still made, names those values in missingImages and logs one line', async () => {
  const ctx = await setup();
  try {
    const a = makeUser(ctx.db);
    const b2 = makeUser(ctx.db);
    put(ctx.uploadsDir, 'media', 'Same.png');
    mediaRow(ctx.db, 'Same.png');
    ctx.db.prepare("insert into media(filename, original_name, mime, size, alt, created_at) values ('same.png','x','image/png',1,'',?)").run(FIXED_NOW);
    ctx.db.prepare('update users set photo_path=? where id in (?, ?)').run('/uploads/profile/shared.png', a, b2);
    const { result: b, calls } = quiet(() => buildBackup(ctx.db, { includeMembers: true, uploadsDir: ctx.uploadsDir }, FIXED_NOW));
    assert.ok(b.missingImages.includes('media/same.png'), JSON.stringify(b.missingImages));
    assert.ok(b.missingImages.includes('/uploads/profile/shared.png'), JSON.stringify(b.missingImages));
    assert.ok(Object.keys(b.files).includes('media/Same.png'), 'the file that exists is still packed');
    const lines = calls.filter((c) => c.includes(RESTORE_LINE));
    assert.equal(lines.length, 1, calls.join(' | '));
    assert.ok(lines[0].includes('media/same.png') && lines[0].includes('/uploads/profile/shared.png'));
  } finally { ctx.close(); }
});

test('[D] a file that is only missing from the disk is not a restore problem: it is named in missingImages but the restore line is not logged', async () => {
  const ctx = await setup();
  try {
    mediaRow(ctx.db, 'never.png');
    const { result: b, calls } = quiet(() => buildBackup(ctx.db, { includeMembers: true, uploadsDir: ctx.uploadsDir }, FIXED_NOW));
    assert.deepEqual(b.missingImages, ['media/never.png']);
    assert.equal(calls.filter((c) => c.includes(RESTORE_LINE)).length, 0, calls.join(' | '));
    assert.equal(restorable(ctx, b), true);
  } finally { ctx.close(); }
});

test('[D] the backup and the restore look at image names with the same function: a backup lists a restore problem exactly when the restore refuses it', async () => {
  const ctx = await setup();
  try {
    const a = makeUser(ctx.db);
    const b2 = makeUser(ctx.db);
    const cases = [
      ['clean', () => {}, true],
      ['empty photo', () => ctx.db.prepare("update users set photo_path='' where id=?").run(a), true],
      ['odd photo path', () => ctx.db.prepare('update users set photo_path=? where id=?').run('x.png', a), false],
      ['same photo path twice', () => { ctx.db.prepare('update users set photo_path=? where id in (?, ?)').run('/uploads/profile/p1.png', a, b2); }, false],
      ['photo path ok again', () => { ctx.db.prepare('update users set photo_path=? where id=?').run('/uploads/profile/p1.png', a); ctx.db.prepare("update users set photo_path='' where id=?").run(b2); }, true],
      ['media names differing by case', () => { mediaRow(ctx.db, 'One.png'); ctx.db.prepare("insert into media(filename, original_name, mime, size, alt, created_at) values ('one.png','x','image/png',1,'',?)").run(FIXED_NOW); }, false],
    ];
    for (const [name, mutate, ok] of cases) {
      mutate();
      const { result: b, calls } = quiet(() => buildBackup(ctx.db, { includeMembers: true, uploadsDir: ctx.uploadsDir }, FIXED_NOW));
      assert.equal(restorable(ctx, b), ok, `${name}: restorable`);
      assert.equal(calls.some((c) => c.includes(RESTORE_LINE)), !ok, `${name}: log line`);
    }
  } finally { ctx.close(); }
});

test('[D] the automatic, pre-restore and pre-reset backups are made by the same function, so they carry the same missingImages', async () => {
  const ctx = await setup();
  try {
    const a = makeUser(ctx.db);
    ctx.db.prepare('update users set photo_path=? where id=?').run('profile/x.png', a);
    for (const prefix of ['auto', 'pre-restore', 'pre-reset']) {
      const { result: file } = quiet(() => autoBackup(ctx.db, ctx.backupsDir, FIXED_NOW, Infinity, ctx.uploadsDir, prefix));
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      assert.ok(saved.missingImages.includes('profile/x.png'), `${prefix}: ${JSON.stringify(saved.missingImages)}`);
      assert.equal(restorable(ctx, saved), false, `${prefix}: the screen restore refuses it`);
    }
  } finally { ctx.close(); }
});

test('[D] restoreBackup and buildBackup both use imageNameProblems (one function), and nothing is left of the older shape checks', () => {
  const src = doc('server/services/backup.js');
  assert.match(src, /import \{[^}]*imageNameProblems[^}]*\} from '\.\.\/lib\/image-names\.js'/, 'backup.js 가 imageNameProblems 를 가져와야 해요');
  const restore = src.slice(src.indexOf('function checkRestoredImageNames('), src.indexOf('/**', src.indexOf('function checkRestoredImageNames(')));
  const build = src.slice(src.indexOf('export function buildBackup('), src.indexOf('function columnsOf('));
  assert.ok(restore.includes('imageNameProblems('), '되돌리기 검사');
  assert.ok(build.includes('imageNameProblems('), '만들기');
  assert.ok(!/isUploadsPath/.test(src), 'isUploadsPath 는 더 쓰이지 않아요');
  assert.ok(!doc('server/lib/image-names.js').includes('isUploadsPath'));
});

const form = () => { const f = new FormData(); f.append('photo', new Blob([PNG], { type: 'image/png' }), 'me.png'); return f; };

test('[가] replacing a photo does not remove the old file while another member still uses the same path', async () => {
  const { client, close, db, app } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c, { finishInterview: false });
    const profileDir = join(app.locals.ctx.uploadsDir, 'profile');
    const first = (await (await c.raw('POST', '/api/app/me/photo', { form: form() })).json()).photoUrl;
    const other = makeUser(db);
    db.prepare('update users set photo_path=? where id=?').run(first, other); // 백업을 되돌려 두 회원이 같은 파일을 가리키게 된 상황
    const r = await c.raw('POST', '/api/app/me/photo', { form: form() });
    assert.equal(r.status, 200);
    assert.ok(existsSync(join(profileDir, first.split('/').pop())), 'the file another member still uses was removed');
  } finally { await close(); }
});

test('[가] replacing a photo whose stored old path is not exactly /uploads/profile/<name> removes no file', async () => {
  const { client, close, db, app } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c, { finishInterview: false });
    const profileDir = join(app.locals.ctx.uploadsDir, 'profile');
    writeFileSync(join(profileDir, 'x.png'), 'x');
    db.prepare('update users set photo_path=? where is_demo=0').run('/uploads/profile/sub/x.png');
    const r = await c.raw('POST', '/api/app/me/photo', { form: form() });
    assert.equal(r.status, 200);
    assert.ok(existsSync(join(profileDir, 'x.png')), 'a file with the same last name was removed');
  } finally { await close(); }
});

const doc = (rel) => readFileSync(join(import.meta.dirname, '..', rel), 'utf8').replace(/\r\n/g, '\n');

test('[가] the screen and the docs say a backup with odd image names or photo paths is refused, and that only a download by an admin leaves the missing-image count in the audit log', () => {
  const refuse = '이미지 이름이나 사진 경로가 맞지 않는 백업도 되돌리지 않아요';
  for (const f of ['public/assets/js/admin/pages/backup.js', 'docs/ADMIN_GUIDE.md', 'docs/REFERENCE.md']) assert.ok(doc(f).includes(refuse), `${f}: 거절 문장`);
  const guide = doc('docs/ADMIN_GUIDE.md');
  assert.ok(guide.includes('감사 로그에는 관리자가 내려받은 경우에만 그 개수가 남아요'));
  assert.ok(guide.includes('(위의 담지 못한 이미지 가운데 서버에 파일이 없던 것) 되돌려도 그 줄만 돌아오고'), '이름이 맞지 않는 줄은 되돌려지지 않아요');
  assert.ok(guide.includes('서버의 자동 백업은 서버 로그와 백업 파일 안의 `missingImages` 에 알리고, 감사 로그에는 파일 이름만 남겨요'));
  assert.ok(!guide.includes('서버 로그·감사 로그에 알려요'), '옛 문장이 남았어요');
  const screen = doc('public/assets/js/admin/pages/backup.js');
  assert.ok(screen.includes('감사 로그에는 그 개수가 남아요'));
  assert.ok(!screen.includes('missingImages 와 감사 로그에 알려요'));
});

test('[A][D] the docs and the screen say the same thing the code does: any non-empty odd photo path is listed, and backups made from a database with such values cannot be restored from the screen', () => {
  const guide = doc('docs/ADMIN_GUIDE.md');
  const deploy = doc('docs/DEPLOY.md');
  const screen = doc('public/assets/js/admin/pages/backup.js');
  assert.ok(guide.includes('회원 사진 경로가 비어 있지 않은데 정확히 `/uploads/profile/<이름>` 모양이 아니면 (다른 폴더·https 주소·`profile/x.png` 같은 값 모두) 그 값도 같이 알려요'));
  assert.ok(!guide.includes('`/uploads/` 아래인데'), '옛 조건(/uploads/ 로 시작할 때만)이 남았어요');
  assert.ok(screen.includes('회원 사진 경로가 비어 있지 않은데 정확히 /uploads/profile/&lt;이름&gt; 모양이 아닌 경우도 같아요'));
  const sentence = 'DB 에 이미지 이름·사진 경로 규칙에 맞지 않거나 중복된 값이 있으면 (대소문자만 다른 이름도 중복이에요. 앱이 직접 만들지 않는 값이라 옛 버전의 백업을 되돌렸거나 DB 를 직접 고친 데이터에서만 생겨요) 그 상태로 만든 백업은 — 자동 백업과 되돌리기 직전·초기화 직전 백업도 — 화면의 [백업으로 되돌리기] 가 거절해요. 서버 로그에 한 줄이 남고 백업 파일 안의 `missingImages` 에 그 값이 적혀요';
  assert.ok(guide.includes(sentence), 'ADMIN_GUIDE');
  assert.ok(deploy.includes(sentence), 'DEPLOY');
  // 문장이 말하는 로그가 코드에 정말 있다
  assert.ok(doc('server/services/backup.js').includes('[백업] 이 백업은 이미지 이름·사진 경로가 맞지 않는 줄이 있어 화면의 [백업으로 되돌리기] 로는 되돌릴 수 없어요:'));
});

test('[R4] the docs say when the old profile photo file is left without a log line: only a failed delete logs; an odd old path or a path another member uses is left alone on purpose, with no log', () => {
  const part = '옛 사진 경로가 앱이 쓰는 `/uploads/profile/<이름>` 모양이 아니거나 다른 회원이 같은 경로를 쓰고 있으면 파일을 일부러 지우지 않고 로그도 남지 않아요';
  const guide = doc('docs/ADMIN_GUIDE.md');
  assert.ok(guide.includes(part), 'ADMIN_GUIDE');
  assert.ok(guide.includes('(지우려다 실패하면 서버 로그에 파일 이름이 남아요)'));
  assert.ok(!guide.includes('서버 로그에 파일 경로(옛 프로필 사진은 파일 이름)가 남으니 직접 지워 주세요'), '모든 경우에 로그가 남는다는 옛 문장이 남았어요');
  assert.ok(doc('docs/DEPLOY.md').includes(part), 'DEPLOY');
  // 코드: 로그는 지우려다 실패한 경우에만 (ENOENT 는 제외), 지우지 않는 경우에는 어디에도 로그가 없다
  const app = doc('server/routes/app.js');
  const swap = app.slice(app.indexOf('if (oldName) {'), app.indexOf('res.json({ photoUrl: url })'));
  assert.ok(swap.includes("e.code !== 'ENOENT') console.error("));
  assert.equal((swap.match(/console\.error/g) || []).length, 1);
});

test('[문서] REFERENCE says who can open a profile photo: an active member or an admin, for the photo currently registered, without looking at blocks or suspension of the owner', () => {
  const ref = doc('docs/REFERENCE.md');
  assert.ok(ref.includes('이용 중인 회원이면 지금 등록된 사진은 주소를 알면 열 수 있고, 사진 주인과의 차단 관계나 사진 주인의 정지 여부는 보지 않아요'));
  // 코드가 정말 그렇게 하는지: 사진 주인의 차단·정지를 보는 검사가 없다
  const index = doc('server/index.js');
  const block = index.slice(index.indexOf("app.use('/uploads/profile'"), index.indexOf('// API · 화면'));
  assert.ok(block.includes("user.status === 'active'") && block.includes('loadAdmin(req)'));
  assert.ok(!/blocks|isBlocked|suspended/.test(block), '코드가 차단·정지를 본다면 문서를 고쳐야 해요');
});

test('[가] the backup screen writes the placeholder names as text (&lt;…&gt;), not as a tag that the browser would swallow', () => {
  const screen = doc('public/assets/js/admin/pages/backup.js');
  assert.ok(!/<이름>|<이미지 이름>/.test(screen), 'innerHTML 안의 <이름> 은 태그로 읽혀 글자가 사라져요');
  assert.ok(screen.includes('/uploads/profile/&lt;이미지 이름&gt;'));
});
