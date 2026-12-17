// 프로필 사진(/uploads/profile)은 로그인한 회원이나 관리자에게만 준다. 홈페이지 이미지(/uploads/media)는 그대로 공개.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, signupViaHttp, adminLogin, FIXED_NOW } from './helpers.js';
import { addMedia } from '../server/services/media.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const photoForm = () => { const f = new FormData(); f.append('photo', new Blob([PNG], { type: 'image/png' }), 'me.png'); return f; };

async function memberWithPhoto() {
  const made = await startApp();
  const me = made.client();
  await signupViaHttp(me, { finishInterview: false });
  const photoUrl = (await (await me.raw('POST', '/api/app/me/photo', { form: photoForm() })).json()).photoUrl;
  return { ...made, me, photoUrl };
}

test('without a login the profile photo is 404, with the same answer as a file that does not exist', async () => {
  const { client, close, me, photoUrl } = await memberWithPhoto();
  try {
    const anon = client();
    const r = await anon.raw('GET', photoUrl);
    assert.equal(r.status, 404);
    const missing = await anon.raw('GET', '/uploads/profile/0000000000000000000000000000000.png');
    assert.equal(missing.status, 404);
    const denied = await r.text();
    assert.equal(denied, await missing.text());
    // 로그인한 회원이 없는 파일을 열었을 때의 응답과도 같은 모양이어야 한다 (파일이 있는지 알려 주지 않는다).
    const missingForMember = await me.raw('GET', '/uploads/profile/0000000000000000000000000000000.png');
    assert.equal(missingForMember.status, 404);
    assert.equal(denied, await missingForMember.text());
  } finally { await close(); }
});

test('a logged-in member gets the photo with a private cache header', async () => {
  const { close, me, photoUrl } = await memberWithPhoto();
  try {
    const r = await me.raw('GET', photoUrl);
    assert.equal(r.status, 200);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG);
    const cc = r.headers.get('cache-control') || '';
    assert.match(cc, /^private, max-age=\d+/);
    assert.ok(!/public/.test(cc));
    assert.equal((await me.raw('GET', '/uploads/profile/0000000000000000000000000000000.png')).status, 404);
  } finally { await close(); }
});

test('a logged-in admin gets the photo', async () => {
  const { client, close, photoUrl } = await memberWithPhoto();
  try {
    const ed = await adminLogin(client(), 'owner'); // 회원 보기 권한(members.view)이 있는 관리자 (편집자는 없다: profile-photo-admin.test.js)
    assert.equal((await ed.raw('GET', photoUrl)).status, 200);
  } finally { await close(); }
});

test('a suspended member does not get the photo (same rule as requireUser)', async () => {
  const { close, me, db, photoUrl } = await memberWithPhoto();
  try {
    db.prepare("update users set status='suspended' where is_demo=0").run();
    assert.equal((await me.raw('GET', photoUrl)).status, 404);
  } finally { await close(); }
});

test('home page images (/uploads/media, with a media row) and the default avatar stay public', async () => {
  const { client, close, app, db } = await memberWithPhoto();
  try {
    writeFileSync(join(app.locals.ctx.uploadsDir, 'media', 'sample.png'), PNG);
    addMedia(db, { filename: 'sample.png', originalName: 'sample.png', mime: 'image/png', size: PNG.length }, FIXED_NOW); // 홈페이지 이미지는 media 표에 줄이 있을 때만 열린다
    const anon = client();
    const r = await anon.raw('GET', '/uploads/media/sample.png');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('cache-control') || '', /public/);
    const demo = db.prepare('select id from users where is_demo=1 limit 1').get().id;
    assert.equal((await anon.raw('GET', `/avatar/${demo}.svg`)).status, 200);
  } finally { await close(); }
});
