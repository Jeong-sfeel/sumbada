// 고침 11차 S4: 관리자 길 가운데 '파일을 받는 동안 기다리는' 길 (이미지 올리기, 백업 되돌리기) 은 기다림이 끝난 뒤, 쓰기 바로 앞에서 계정 표시를 다시 검사한다.
// 기다리는 사이 다른 요청의 되돌리기가 확정되면 옛 표시로 통과한 요청이 되돌린 뒤의 데이터에 쓰지 않는다 (409 data_restored, DB 와 파일은 그대로).
// 시험은 요청 몸통을 일부러 늦게 보내서 '기다리는 중' 을 실제로 만든다: 머리글을 보낸 뒤 서버가 로그인을 확인했는지 ctx.now 호출로 알아내고, 그 사이에 되돌리기를 끝낸 다음 나머지 몸통을 보낸다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, adminLogin, FIXED_NOW } from './helpers.js';

const marker = (db) => db.prepare("select value from site_state where key='data_marker'").get()?.value;
const adminActor = async (c) => (await c.json('GET', '/api/admin/auth/me')).body.actor;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** now() 가 불린 횟수를 세는 시계: 서버가 요청의 로그인을 확인할 때마다 한 번 불린다. */
function countingClock() {
  const clock = { calls: 0, now() { clock.calls += 1; return FIXED_NOW; } };
  return clock;
}

/** 몸통을 두 번에 나눠 보내는 multipart 요청. first() 가 끝난 뒤 서버는 몸통을 기다리는 중이다. rest() 로 나머지를 보낸다. */
function slowMultipart(c, path, { field, filename, mime, content, headers = {} }) {
  const boundary = `----sumbada${Math.random().toString(16).slice(2)}`;
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const half = Math.floor(content.length / 2);
  let ctrl;
  const body = new ReadableStream({ start(cc) { ctrl = cc; cc.enqueue(head); cc.enqueue(content.subarray(0, half)); } });
  const result = fetch(c.base + path, { method: 'POST', headers: { ...c.authHeaders(), ...headers, 'content-type': `multipart/form-data; boundary=${boundary}` }, body, duplex: 'half' })
    .then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
  return { result, rest() { ctrl.enqueue(content.subarray(half)); ctrl.enqueue(tail); ctrl.close(); } };
}
async function until(cond, what) {
  for (let i = 0; i < 200; i += 1) { if (cond()) return; await sleep(10); }
  assert.fail(`기다림 끝: ${what}`);
}

async function setup() {
  const clock = countingClock();
  const made = await startApp({ now: () => clock.now() });
  const owner = made.client();
  await adminLogin(owner, 'owner');
  return { ...made, clock, owner };
}
const restoreForm = (text) => { const f = new FormData(); f.append('file', new Blob([text], { type: 'application/json' }), 'backup.json'); return f; };
const venueName = (db) => db.prepare('select name from venues order by id limit 1').get().name;

test('[11차-S4] image upload: a restore that is confirmed while the file is still being received makes the upload 409 data_restored, and neither a media row nor a file is left', async () => {
  const s = await setup();
  try {
    const mediaDir = join(s.app.locals.ctx.uploadsDir, 'media');
    const oldActor = await adminActor(s.owner);
    const backup = await (await s.owner.raw('GET', '/api/admin/backup')).text();
    const rowsBefore = s.db.prepare('select count(*) c from media').get().c;
    const filesBefore = readdirSync(mediaDir);
    const calls = s.clock.calls;
    const up = slowMultipart(s.owner, '/api/admin/media', { field: 'file', filename: 'a.png', mime: 'image/png', content: Buffer.alloc(4000, 7), headers: { 'x-sumbada-actor': oldActor } });
    await until(() => s.clock.calls > calls && readdirSync(mediaDir).length > filesBefore.length, '서버가 로그인을 확인하고 파일을 받기 시작함');
    // 올리는 사이 되돌리기가 확정된다 (같은 관리자의 다른 탭: 새 표시를 든다)
    const rs = await s.owner.raw('POST', '/api/admin/backup/restore', { form: restoreForm(backup) });
    assert.equal(rs.status, 200, await rs.clone().text());
    up.rest();
    const res = await up.result;
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, 'data_restored');
    assert.equal(s.db.prepare('select count(*) c from media').get().c, rowsBefore, '미디어 목록에 섞이지 않았다');
    assert.deepEqual(readdirSync(mediaDir).sort(), filesBefore.sort(), '디스크에 이미 쓴 파일을 지웠다');
  } finally { await s.close(); }
});

test('[11차-S4] image upload: with no wait in between (and with an actor that is still current) it is 201 as before; a header-less upload still passes', async () => {
  const s = await setup();
  try {
    const actor = await adminActor(s.owner);
    const mk = (headers) => { const f = new FormData(); f.append('file', new Blob([Buffer.alloc(100, 1)], { type: 'image/png' }), 'a.png'); return s.owner.raw('POST', '/api/admin/media', { form: f, headers }); };
    assert.equal((await mk({ 'x-sumbada-actor': actor })).status, 201);
    assert.equal((await mk({})).status, 201);
  } finally { await s.close(); }
});

test('[11차-S4] backup restore: a restore that is confirmed while another restore file is still being received wins; the slow one is 409 data_restored and does not overwrite it', async () => {
  const s = await setup();
  try {
    const oldActor = await adminActor(s.owner);
    const backupA = await (await s.owner.raw('GET', '/api/admin/backup')).text(); // 장소 이름이 원래대로인 백업
    s.db.prepare('update venues set name=? where id=(select min(id) from venues)').run('B 장소');
    const backupB = await (await s.owner.raw('GET', '/api/admin/backup')).text();
    const calls = s.clock.calls;
    const slow = slowMultipart(s.owner, '/api/admin/backup/restore', { field: 'file', filename: 'backup.json', mime: 'application/json', content: Buffer.from(backupA), headers: { 'x-sumbada-actor': oldActor } });
    await until(() => s.clock.calls > calls, '서버가 로그인을 확인함');
    await sleep(50); // 몸통을 받는 중
    const fast = await s.owner.raw('POST', '/api/admin/backup/restore', { form: restoreForm(backupB) });
    assert.equal(fast.status, 200, await fast.clone().text());
    const afterFast = marker(s.db);
    assert.equal(venueName(s.db), 'B 장소');
    slow.rest();
    const res = await slow.result;
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, 'data_restored');
    assert.equal(venueName(s.db), 'B 장소', '느린 되돌리기가 앞의 결과를 덮지 않았다');
    assert.equal(marker(s.db), afterFast, '표시도 앞의 되돌리기 값 그대로다');
  } finally { await s.close(); }
});

test('[11차-S4] backup restore: a restore sent with the current actor and no wait in between works (200), and so does one without any actor', async () => {
  const s = await setup();
  try {
    const actor = await adminActor(s.owner);
    const backup = await (await s.owner.raw('GET', '/api/admin/backup')).text();
    assert.equal((await s.owner.raw('POST', '/api/admin/backup/restore', { form: restoreForm(backup), headers: { 'x-sumbada-actor': actor } })).status, 200);
    assert.equal((await s.owner.raw('POST', '/api/admin/backup/restore', { form: restoreForm(backup) })).status, 200);
  } finally { await s.close(); }
});

test('[11차-S4] a call that carries no actor at all is stopped too: an upload or a restore that waited while a restore was confirmed is 409 data_changed, nothing is written and no file is left', async () => {
  const s = await setup();
  try {
    const mediaDir = join(s.app.locals.ctx.uploadsDir, 'media');
    const backupA = await (await s.owner.raw('GET', '/api/admin/backup')).text();
    s.db.prepare('update venues set name=? where id=(select min(id) from venues)').run('B 장소');
    const backupB = await (await s.owner.raw('GET', '/api/admin/backup')).text();
    const rowsBefore = s.db.prepare('select count(*) c from media').get().c;
    const filesBefore = readdirSync(mediaDir);
    // (1) 표시 없는 이미지 올리기
    let calls = s.clock.calls;
    const up = slowMultipart(s.owner, '/api/admin/media', { field: 'file', filename: 'a.png', mime: 'image/png', content: Buffer.alloc(4000, 7) });
    await until(() => s.clock.calls > calls && readdirSync(mediaDir).length > filesBefore.length, '올리기가 시작됨');
    assert.equal((await s.owner.raw('POST', '/api/admin/backup/restore', { form: restoreForm(backupB) })).status, 200);
    up.rest();
    const upRes = await up.result;
    assert.equal(upRes.status, 409, JSON.stringify(upRes.body));
    assert.equal(upRes.body.error, 'data_changed');
    assert.equal(s.db.prepare('select count(*) c from media').get().c, rowsBefore);
    assert.deepEqual(readdirSync(mediaDir).sort(), filesBefore.sort());
    // (2) 표시 없는 되돌리기: 느린 쪽(A)이 앞선 되돌리기(B)를 덮지 않는다
    calls = s.clock.calls;
    const slow = slowMultipart(s.owner, '/api/admin/backup/restore', { field: 'file', filename: 'backup.json', mime: 'application/json', content: Buffer.from(backupA) });
    await until(() => s.clock.calls > calls, '되돌리기 올리기가 시작됨');
    await sleep(50);
    assert.equal((await s.owner.raw('POST', '/api/admin/backup/restore', { form: restoreForm(backupB) })).status, 200);
    const afterFast = marker(s.db);
    slow.rest();
    const res = await slow.result;
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, 'data_changed');
    assert.equal(venueName(s.db), 'B 장소');
    assert.equal(marker(s.db), afterFast);
  } finally { await s.close(); }
});
