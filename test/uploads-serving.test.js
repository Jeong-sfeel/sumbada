// 업로드 파일은 표가 지금 가리키는 것만 내준다: 프로필 사진은 어떤 회원의 photo_path 일 때만, 홈페이지 이미지는 media 표에 줄이 있을 때만.
// 파일이 디스크에 남아 있어도(교체·삭제 때 옛 파일 삭제가 실패한 경우) 줄이 없으면 없는 파일과 같은 404 이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, signupViaHttp, adminLogin, FIXED_NOW } from './helpers.js';
import { addMedia } from '../server/services/media.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const photoForm = () => { const f = new FormData(); f.append('photo', new Blob([PNG], { type: 'image/png' }), 'me.png'); return f; };
const MISSING = 'a0000000b0000000c0000000d000000.png';

test('[4] after a photo is replaced, the old address is 404 even if the old file is still on disk; the new address is 200', async () => {
  const { client, close, app } = await startApp();
  try {
    const me = client();
    await signupViaHttp(me, { finishInterview: false });
    const oldUrl = (await (await me.raw('POST', '/api/app/me/photo', { form: photoForm() })).json()).photoUrl;
    assert.equal((await me.raw('GET', oldUrl)).status, 200);
    const newUrl = (await (await me.raw('POST', '/api/app/me/photo', { form: photoForm() })).json()).photoUrl;
    assert.notEqual(oldUrl, newUrl);
    // 옛 파일 삭제가 실패한 상황을 흉내 낸다: 같은 이름의 파일이 디스크에 다시 놓인다.
    const dir = join(app.locals.ctx.uploadsDir, 'profile');
    writeFileSync(join(dir, oldUrl.split('/').pop()), PNG);
    assert.ok(existsSync(join(dir, oldUrl.split('/').pop())));
    const old = await me.raw('GET', oldUrl);
    assert.equal(old.status, 404);
    const missing = await me.raw('GET', `/uploads/profile/${MISSING}`);
    assert.equal(await old.text(), await missing.text(), 'the old address must answer exactly like a file that does not exist');
    assert.equal((await me.raw('GET', newUrl)).status, 200);
  } finally { await close(); }
});

test('[4] a profile file that no member points at is 404 for a logged-in member and for an admin', async () => {
  const { client, close, app } = await startApp();
  try {
    const me = client();
    await signupViaHttp(me, { finishInterview: false });
    writeFileSync(join(app.locals.ctx.uploadsDir, 'profile', 'orphan.png'), PNG);
    assert.equal((await me.raw('GET', '/uploads/profile/orphan.png')).status, 404);
    const ed = await adminLogin(client(), 'editor');
    assert.equal((await ed.raw('GET', '/uploads/profile/orphan.png')).status, 404);
  } finally { await close(); }
});

test('[2][3] /uploads/media serves a file only when the media table has a row with that file name', async () => {
  const { client, close, app, db } = await startApp();
  try {
    const dir = join(app.locals.ctx.uploadsDir, 'media');
    writeFileSync(join(dir, 'listed.png'), PNG);
    writeFileSync(join(dir, 'unlisted.png'), PNG);
    addMedia(db, { filename: 'listed.png', originalName: 'listed.png', mime: 'image/png', size: PNG.length }, FIXED_NOW);
    const anon = client();
    const ok = await anon.raw('GET', '/uploads/media/listed.png');
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('cache-control') || '', /public/);
    const no = await anon.raw('GET', '/uploads/media/unlisted.png');
    assert.equal(no.status, 404);
    const missing = await anon.raw('GET', `/uploads/media/${MISSING}`);
    assert.equal(missing.status, 404);
    assert.equal(await no.text(), await missing.text(), 'a file without a row must answer exactly like a file that does not exist');
  } finally { await close(); }
});

test('[2][3] once the media row is deleted the address is 404 even if the file is still on disk (the delete of the file failed)', async () => {
  const { client, close, app, db } = await startApp();
  try {
    const dir = join(app.locals.ctx.uploadsDir, 'media');
    writeFileSync(join(dir, 'gone.png'), PNG);
    const media = addMedia(db, { filename: 'gone.png', originalName: 'gone.png', mime: 'image/png', size: PNG.length }, FIXED_NOW);
    const anon = client();
    assert.equal((await anon.raw('GET', '/uploads/media/gone.png')).status, 200);
    db.prepare('delete from media where id=?').run(media.id);
    assert.ok(readdirSync(dir).includes('gone.png'));
    assert.equal((await anon.raw('GET', '/uploads/media/gone.png')).status, 404);
  } finally { await close(); }
});

test('[2][3] odd paths never reach the folder: encoded slashes, dot segments, dotfiles and names with other characters are 404', async () => {
  const { client, close, app, db } = await startApp();
  try {
    writeFileSync(join(app.locals.ctx.uploadsDir, 'media', 'a.png'), PNG);
    addMedia(db, { filename: 'a.png', originalName: 'a.png', mime: 'image/png', size: PNG.length }, FIXED_NOW);
    const anon = client();
    for (const p of ['/uploads/media/%2e%2e%2fprofile%2fx.png', '/uploads/media/..%2fa.png', '/uploads/media/%00a.png', '/uploads/media/a.png%20', '/uploads/media/.a.png', '/uploads/media/']) {
      const r = await anon.raw('GET', p);
      assert.ok([404, 400].includes(r.status) && r.status !== 200, `${p} -> ${r.status}`);
    }
  } finally { await close(); }
});

test('[R7] an address with an encoded character in the file name is 404 even when the decoded name is listed (the in-use check looks at the plain address); the plain address is 200', async () => {
  const { client, close, app, db } = await startApp();
  try {
    writeFileSync(join(app.locals.ctx.uploadsDir, 'media', 'enc.png'), PNG);
    addMedia(db, { filename: 'enc.png', originalName: 'enc.png', mime: 'image/png', size: PNG.length }, FIXED_NOW);
    const anon = client();
    assert.equal((await anon.raw('GET', '/uploads/media/enc.png')).status, 200);
    for (const p of ['/uploads/media/enc%2Epng', '/uploads/media/%65nc.png', '/uploads/media/enc.p%6eg']) {
      assert.equal((await anon.raw('GET', p)).status, 404, p);
    }
    const me = client();
    await signupViaHttp(me, { finishInterview: false });
    const url = (await (await me.raw('POST', '/api/app/me/photo', { form: photoForm() })).json()).photoUrl;
    assert.equal((await me.raw('GET', url)).status, 200);
    assert.equal((await me.raw('GET', url.replace('.png', '%2Epng'))).status, 404, 'profile');
  } finally { await close(); }
});

test('[R7] the file is served only under a name that passes the image name rule (a listed name without an image extension is 404 too)', async () => {
  const { client, close, app, db } = await startApp();
  try {
    writeFileSync(join(app.locals.ctx.uploadsDir, 'media', 'noext'), PNG);
    db.prepare("insert into media(filename, original_name, mime, size, alt, created_at) values ('noext','x','image/png',1,'',?)").run(FIXED_NOW);
    assert.equal((await client().raw('GET', '/uploads/media/noext')).status, 404);
  } finally { await close(); }
});

test('[R7][소스 확인] the serving code uses the shared image name rule and does not decode the address itself', () => {
  const src = readFileSync(join(import.meta.dirname, '..', 'server', 'index.js'), 'utf8');
  const block = src.slice(src.indexOf('const uploadName'), src.indexOf('// API · 화면'));
  assert.ok(block.includes('isImageName('));
  assert.ok(!block.includes('decodeURIComponent'), '주소를 풀어서 보면 사용 검사가 보는 주소와 달라져요');
  assert.ok(block.includes("includes('%')"));
});
