// 프로필 사진 동시 교체: 지울 옛 사진은 요청을 시작할 때의 값(req.user)이 아니라 저장하는 순간의 DB 값으로 정한다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, writeFileSync, mkdirSync, unlinkSync } from 'node:fs';
import { join, basename } from 'node:path';
import { startApp, signupViaHttp, onceAfterQuery } from './helpers.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const form = () => { const f = new FormData(); f.append('photo', new Blob([PNG], { type: 'image/png' }), 'me.png'); return f; };
const upload = async (c) => c.raw('POST', '/api/app/me/photo', { form: form() });

test('[3] if another request replaced the photo while this one was uploading, the photo that request saved is removed too, and only the last photo stays', async () => {
  const { client, close, db, app } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c, { finishInterview: false });
    const profileDir = join(app.locals.ctx.uploadsDir, 'profile');
    const first = (await (await upload(c)).json()).photoUrl;
    // 두 번째 요청이 업로드를 기다리는 사이, 다른 요청이 사진을 racer 로 바꾸고 자기가 본 옛 사진(first)을 지운 것과 같은 상황을 만든다.
    onceAfterQuery(db, /update appointments set status='done'/, () => {
      unlinkSync(join(profileDir, basename(first)));
      writeFileSync(join(profileDir, 'racer0000000000000000000000000000.png'), PNG);
      db.prepare('update users set photo_path=? where is_demo=0').run('/uploads/profile/racer0000000000000000000000000000.png');
    });
    const r = await upload(c);
    assert.equal(r.status, 200);
    const last = (await r.json()).photoUrl;
    assert.equal(db.prepare('select photo_path from users where is_demo=0').get().photo_path, last);
    assert.deepEqual(readdirSync(profileDir), [basename(last)], 'a photo file of an earlier save was left behind');
    assert.notEqual(basename(first), basename(last));
  } finally { await close(); }
});

test('[3] two uploads at the same time leave exactly one photo file, the one the database points at', async () => {
  const { client, close, db, app } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c, { finishInterview: false });
    await upload(c);
    const results = await Promise.all([upload(c), upload(c), upload(c)]);
    assert.ok(results.every((r) => r.status === 200));
    const profileDir = join(app.locals.ctx.uploadsDir, 'profile');
    const saved = db.prepare('select photo_path from users where is_demo=0').get().photo_path;
    assert.deepEqual(readdirSync(profileDir), [basename(saved)]);
  } finally { await close(); }
});

test('[3] if the old photo file cannot be removed for a reason other than "already gone", it is logged and the upload still succeeds', async () => {
  const { client, close, db, app } = await startApp();
  const original = console.error;
  const calls = [];
  try {
    const c = client();
    await signupViaHttp(c, { finishInterview: false });
    await upload(c);
    const profileDir = join(app.locals.ctx.uploadsDir, 'profile');
    // 옛 사진 자리가 폴더면 unlink 가 ENOENT 가 아닌 이유(EPERM/EISDIR)로 실패한다
    const stuck = 'stuck000000000000000000000000000.png';
    onceAfterQuery(db, /update appointments set status='done'/, () => {
      mkdirSync(join(profileDir, stuck));
      db.prepare('update users set photo_path=? where is_demo=0').run(`/uploads/profile/${stuck}`);
    });
    console.error = (...a) => calls.push(a.map(String).join(' '));
    const r = await upload(c);
    console.error = original;
    assert.equal(r.status, 200);
    assert.ok(calls.some((l) => l.includes(stuck)), `the failure was not logged: ${calls.join(' | ')}`);
  } finally { console.error = original; await close(); }
});

test('[3] a photo that was already removed (ENOENT) is not logged', async () => {
  const { client, close, db } = await startApp();
  const original = console.error;
  const calls = [];
  try {
    const c = client();
    await signupViaHttp(c, { finishInterview: false });
    await upload(c);
    onceAfterQuery(db, /update appointments set status='done'/, () => {
      db.prepare('update users set photo_path=? where is_demo=0').run('/uploads/profile/gone0000000000000000000000000000.png'); // 파일은 없다
    });
    console.error = (...a) => calls.push(a.map(String).join(' '));
    const r = await upload(c);
    console.error = original;
    assert.equal(r.status, 200);
    assert.ok(!calls.some((l) => l.includes('gone0000')), calls.join(' | '));
  } finally { console.error = original; await close(); }
});
