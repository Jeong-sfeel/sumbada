// 고침 8차 [가]: 파일을 지우기 전에 '다른 줄이 아직 같은 이름을 쓰는가' 를 대소문자 구분 없이 본다.
// 윈도우·맥의 폴더에서는 abc.png 와 ABC.png 가 같은 파일이다. schema.sql 의 UNIQUE 는 대소문자를 가리므로 두 줄이 함께 있을 수 있다 (옛 백업·직접 넣은 값).
// 그 가운데 한 줄을 지우거나 사진을 바꿀 때 파일을 지우면 남은 줄의 파일이 사라진다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { imageNameKey, sameImageName, isImageName } from '../server/lib/image-names.js';
import { addMedia, deleteMedia } from '../server/services/media.js';
import { setPhoto } from '../server/services/users.js';
import { seeded, makeUser, startApp, signupViaHttp, FIXED_NOW } from './helpers.js';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const quiet = (fn) => {
  const original = console.error;
  const calls = [];
  console.error = (...a) => calls.push(a.map(String).join(' '));
  try { return { result: fn(), calls }; } finally { console.error = original; }
};

test('[8-가] imageNameKey lowers only ASCII letters, exactly like SQLite lower(), and sameImageName uses it', async () => {
  assert.equal(imageNameKey('AbC.PNG'), 'abc.png');
  assert.equal(sameImageName('abc.png', 'ABC.PNG'), true);
  assert.equal(sameImageName('abc.png', 'abd.png'), false);
  // 이미지 이름 규칙은 ASCII 만 받으므로 (isImageName) 규칙을 통과한 이름끼리는 JS 비교와 SQL lower() 비교가 같다.
  assert.equal(isImageName('é.png'), false);
  assert.equal(isImageName('K.png'), false, '켈빈 기호(JS 로는 k 로 내려가지만 SQLite lower() 는 그대로)는 이름 규칙이 거절한다');
  // 그래도 DB 에는 규칙 밖의 값이 있을 수 있으니, 비교 키가 SQLite lower() 와 같은 결과를 내는지 직접 본다.
  const db = await seeded();
  const samples = ['AbC.PNG', 'abc.png', 'K.png', 'K.png', 'İ.png', 'É.PNG', 'x_Y-Z.JPG', '', 'MIXED/Case.png'];
  for (const s of samples) {
    assert.equal(imageNameKey(s), db.prepare('select lower(?) k').get(s).k, `lower() 와 달라요: ${JSON.stringify(s)}`);
  }
  for (const a of samples) for (const b of samples) {
    const sql = db.prepare('select lower(?) = lower(?) e').get(a, b).e === 1;
    assert.equal(sameImageName(a, b), sql, `비교가 SQL 과 달라요: ${JSON.stringify(a)} ${JSON.stringify(b)}`);
  }
});

// ---------------------------------------------------------------- 미디어
function mediaSetup() {
  const uploadsDir = mkdtempSync(join(tmpdir(), 'sumbada-case-media-'));
  mkdirSync(join(uploadsDir, 'media'), { recursive: true });
  return uploadsDir;
}
const mediaRow = (db, filename) => addMedia(db, { filename, originalName: filename, mime: 'image/png', size: 1 }, FIXED_NOW);
const spy = () => { const calls = []; return { calls, io: { unlinkSync: (f) => { calls.push(f); } } }; };

test('[8-가] deleting a media row whose name differs only by letter case from another row removes the row but not the file, and logs one line', async () => {
  const db = await seeded();
  const uploadsDir = mediaSetup();
  const lower = mediaRow(db, 'cafe0000cafe0000cafe0000cafe0000.png');
  const upper = mediaRow(db, 'CAFE0000CAFE0000CAFE0000CAFE0000.png'); // UNIQUE 는 대소문자를 가리므로 들어간다
  assert.notEqual(lower.id, upper.id);
  const { calls: unlinked, io } = spy();
  const { calls: logs } = quiet(() => deleteMedia(db, uploadsDir, lower.id, false, io));
  assert.deepEqual(unlinked, [], '남은 줄이 같은 파일을 쓰는데 파일을 지웠어요');
  assert.equal(db.prepare('select count(*) c from media where id=?').get(lower.id).c, 0, '줄은 지워야 해요');
  assert.equal(db.prepare('select count(*) c from media where id=?').get(upper.id).c, 1);
  assert.equal(logs.length, 1, `로그 한 줄이어야 해요: ${logs}`);
  assert.ok(logs[0].includes(lower.filename));
  // 남은 줄을 지우면 이제 그 파일을 쓰는 줄이 없으니 파일을 지운다.
  const second = spy();
  quiet(() => deleteMedia(db, uploadsDir, upper.id, false, second.io));
  assert.equal(second.calls.length, 1);
  assert.ok(second.calls[0].endsWith(upper.filename));
});

test('[8-가] a media row with a different name still has its file removed (the check is not over-wide)', async () => {
  const db = await seeded();
  const uploadsDir = mediaSetup();
  const a = mediaRow(db, 'aaaa0000aaaa0000aaaa0000aaaa0000.png');
  mediaRow(db, 'bbbb0000bbbb0000bbbb0000bbbb0000.png');
  const { calls, io } = spy();
  deleteMedia(db, uploadsDir, a.id, false, io);
  assert.equal(calls.length, 1);
});

// ---------------------------------------------------------------- 회원 사진
test('[8-가] setPhoto does not return the old photo name when another member has the same path in another letter case', async () => {
  const db = await seeded();
  const a = makeUser(db);
  const b = makeUser(db);
  db.prepare('update users set photo_path=? where id=?').run('/uploads/profile/beef0000beef0000beef0000beef0000.png', a);
  db.prepare('update users set photo_path=? where id=?').run('/uploads/profile/BEEF0000BEEF0000BEEF0000BEEF0000.png', b);
  assert.equal(setPhoto(db, a, '/uploads/profile/new00000new00000new00000new00000.png'), null, '다른 회원이 같은 파일을 쓰는데 지울 이름을 돌려줬어요');
  assert.equal(db.prepare('select photo_path from users where id=?').get(a).photo_path, '/uploads/profile/new00000new00000new00000new00000.png');
});

test('[8-가] setPhoto: replacing a photo with the same path in another letter case does not return a name to delete (it is the same file)', async () => {
  const db = await seeded();
  const a = makeUser(db);
  db.prepare('update users set photo_path=? where id=?').run('/uploads/profile/beef0000beef0000beef0000beef0000.png', a);
  assert.equal(setPhoto(db, a, '/uploads/profile/BEEF0000BEEF0000BEEF0000BEEF0000.png'), null);
});

test('[8-가] setPhoto still returns the old name when nobody else uses it, and when other members use other files', async () => {
  const db = await seeded();
  const a = makeUser(db);
  const b = makeUser(db);
  db.prepare('update users set photo_path=? where id=?').run('/uploads/profile/beef0000beef0000beef0000beef0000.png', a);
  db.prepare('update users set photo_path=? where id=?').run('/uploads/profile/other000other000other000other000.png', b);
  assert.equal(setPhoto(db, a, '/uploads/profile/new00000new00000new00000new00000.png'), 'beef0000beef0000beef0000beef0000.png');
});

test('[8-가] replacing a photo over HTTP keeps the old file when another member uses the same name in another letter case', async () => {
  const { client, close, db, app } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c, { finishInterview: false });
    const profileDir = join(app.locals.ctx.uploadsDir, 'profile');
    mkdirSync(profileDir, { recursive: true });
    const mine = 'cafe1111cafe1111cafe1111cafe1111.png';
    writeFileSync(join(profileDir, mine), PNG);
    db.prepare('update users set photo_path=? where is_demo=0').run(`/uploads/profile/${mine}`);
    const other = makeUser(db);
    db.prepare('update users set photo_path=? where id=?').run(`/uploads/profile/${mine.toUpperCase().replace('.PNG', '.png')}`, other);
    const form = new FormData();
    form.append('photo', new Blob([PNG], { type: 'image/png' }), 'me.png');
    const r = await c.raw('POST', '/api/app/me/photo', { form });
    assert.equal(r.status, 200);
    assert.ok(existsSync(join(profileDir, mine)), '다른 회원이 같은 이름(대소문자만 다름)을 쓰는데 옛 사진 파일이 지워졌어요');
  } finally { await close(); }
});

test('[8-가] the docs say what the code does about letter-case-only names, and the log line they mention exists', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
  const sentence = '대소문자만 다른 경로는 같은 경로로 봐요 (윈도우·맥의 폴더에서는 같은 파일이라서요). 미디어 보관함에서도 이름이 대소문자만 다른 다른 줄이 남아 있으면 줄만 지우고 파일은 지우지 않으며, 서버 로그에 한 줄이 남아요.';
  assert.ok(read('docs/ADMIN_GUIDE.md').includes(sentence), 'ADMIN_GUIDE');
  assert.ok(read('docs/DEPLOY.md').includes(sentence), 'DEPLOY');
  assert.ok(read('server/services/media.js').includes('[이미지 삭제] 이름이 대소문자만 다른 다른 줄이 같은 파일을 쓰고 있어 표의 줄만 지우고 파일은 지우지 않았어요'));
  // [바] 되돌리기 거절 문장: '앱이 만들지 않은' 값이 아니라 '규칙에 맞지 않거나 중복된' 값이다 (업로더가 만들지 않는 m1.png 같은 이름도 규칙은 통과한다)
  for (const f of ['docs/ADMIN_GUIDE.md', 'docs/DEPLOY.md']) {
    assert.ok(read(f).includes('DB 에 이미지 이름·사진 경로 규칙에 맞지 않거나 중복된 값이 있으면 (대소문자만 다른 이름도 중복이에요.'), f);
    assert.ok(!read(f).includes('앱이 만들지 않은 이미지 이름'), `${f}: 옛 표현이 남았어요`);
  }
  assert.equal(isImageName('m1.png'), true, '업로더가 만들지 않는 이름도 규칙은 통과한다');
});
