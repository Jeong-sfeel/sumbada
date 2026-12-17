// 고침 12차 T3: 거절된 올리기의 파일을 지우지 못하면 (이미 없음 ENOENT 말고) 삼키지 않고 서버 로그에 남긴다. 응답은 원래의 거절 그대로다.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { readdirSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discardFile } from '../server/lib/upload.js';
import { startApp, adminLogin, signupViaHttp, FIXED_NOW } from './helpers.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, what) {
  for (let i = 0; i < 300; i += 1) { if (cond()) return; await sleep(10); }
  assert.fail(`기다림 끝: ${what}`);
}
function slowMultipart(c, path, { field, filename, mime, content }) {
  const boundary = `----sumbada${Math.random().toString(16).slice(2)}`;
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const half = Math.floor(content.length / 2);
  let ctrl;
  const body = new ReadableStream({ start(cc) { ctrl = cc; cc.enqueue(head); cc.enqueue(content.subarray(0, half)); } });
  const result = fetch(c.base + path, { method: 'POST', headers: { ...c.authHeaders(), 'content-type': `multipart/form-data; boundary=${boundary}` }, body, duplex: 'half' })
    .then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
  return { result, rest() { ctrl.enqueue(content.subarray(half)); ctrl.enqueue(tail); ctrl.close(); } };
}
/** fs.unlinkSync 가 code 로 실패하게 만든다 (업로드 폴더 아래 파일만). 돌려주는 함수로 원래대로 돌린다. */
function failUnlink(code) {
  const real = fs.unlinkSync;
  fs.unlinkSync = (p, ...rest) => { if (String(p).includes('uploads')) throw Object.assign(new Error(`${code} 흉내`), { code }); return real(p, ...rest); };
  syncBuiltinESMExports();
  return () => { fs.unlinkSync = real; syncBuiltinESMExports(); };
}

test('[12차-T3] discardFile: a failure other than "already gone" is logged with the path and the code; ENOENT is quiet; it never throws', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sumbada-discard-'));
  const file = join(dir, 'uploads-x.png');
  writeFileSync(file, 'x');
  const log = mock.method(console, 'error', () => {});
  try {
    discardFile(join(dir, 'none.png'), '시험');
    assert.equal(log.mock.callCount(), 0, '이미 없으면 조용하다');
    const undo = failUnlink('EACCES');
    try { discardFile(file, '시험'); } finally { undo(); }
    assert.equal(log.mock.callCount(), 1);
    const line = String(log.mock.calls[0].arguments[0]);
    assert.ok(line.includes('시험') && line.includes(file) && line.includes('EACCES'));
    assert.ok(!line.includes('공개 주소') && !line.includes('백업'), '파일 종류를 모르는 로그라 그 파일이 어디로 나가는지는 말하지 않는다');
    assert.ok(existsSync(file), '지우지 못한 파일은 그대로다');
    discardFile(file, '시험');
    assert.equal(existsSync(file), false, '지울 수 있으면 지운다');
  } finally { log.mock.restore(); }
});

test('[12차-T3] a rejected admin image upload whose temp file cannot be deleted still answers the original 403 and logs the failure', async () => {
  const clock = { calls: 0, now() { clock.calls += 1; return FIXED_NOW; } };
  const s = await startApp({ now: () => clock.now() });
  try {
    const owner = s.client();
    await adminLogin(owner, 'owner');
    const dir = join(s.app.locals.ctx.uploadsDir, 'media');
    const files = readdirSync(dir);
    const calls = clock.calls;
    const up = slowMultipart(owner, '/api/admin/media', { field: 'file', filename: 'a.png', mime: 'image/png', content: Buffer.alloc(4000, 7) });
    await until(() => clock.calls > calls && readdirSync(dir).length > files.length, '올리기가 시작됨');
    s.db.prepare("update admins set role='moderator' where username='owner'").run();
    const log = mock.method(console, 'error', () => {});
    const undo = failUnlink('EACCES');
    let res;
    try { up.rest(); res = await up.result; } finally { undo(); }
    try {
      assert.equal(res.status, 403, JSON.stringify(res.body));
      assert.equal(res.body.error, 'forbidden');
      assert.ok(log.mock.calls.some((c) => String(c.arguments[0]).includes('이미지 올리기 거절') && String(c.arguments[0]).includes('EACCES')), '지우지 못했다는 로그가 남았다');
    } finally { log.mock.restore(); }
    assert.equal(s.db.prepare('select count(*) c from media').get().c, 0, '표에는 줄이 없다');
  } finally { await s.close(); }
});

test('[12차-T3] the same for a rejected member photo upload: original 403 suspended, and the failure is logged', async () => {
  const clock = { calls: 0, now() { clock.calls += 1; return FIXED_NOW; } };
  const s = await startApp({ now: () => clock.now() });
  try {
    const c = s.client();
    await signupViaHttp(c);
    const me = s.db.prepare('select id from users where is_demo=0').get().id;
    const dir = join(s.app.locals.ctx.uploadsDir, 'profile');
    const files = existsSync(dir) ? readdirSync(dir) : [];
    const calls = clock.calls;
    const up = slowMultipart(c, '/api/app/me/photo', { field: 'photo', filename: 'me.png', mime: 'image/png', content: Buffer.alloc(4000, 3) });
    await until(() => clock.calls > calls && (existsSync(dir) ? readdirSync(dir).length : 0) > files.length, '올리기가 시작됨');
    s.db.prepare("update users set status='suspended' where id=?").run(me);
    const log = mock.method(console, 'error', () => {});
    const undo = failUnlink('EACCES');
    let res;
    try { up.rest(); res = await up.result; } finally { undo(); }
    try {
      assert.equal(res.status, 403, JSON.stringify(res.body));
      assert.equal(res.body.error, 'suspended');
      assert.ok(log.mock.calls.some((c2) => String(c2.arguments[0]).includes('사진 올리기 거절') && String(c2.arguments[0]).includes('EACCES')));
    } finally { log.mock.restore(); }
    assert.equal(s.db.prepare('select photo_path from users where id=?').get(me).photo_path, null);
  } finally { await s.close(); }
});

test('[12차-T3] a leftover file that is in no table is not served and not put into a backup (media: only names in the table are served; backups carry only files the tables point to)', async () => {
  const s = await startApp({ now: () => FIXED_NOW });
  try {
    const owner = s.client();
    await adminLogin(owner, 'owner');
    const name = 'abcd1234abcd1234abcd1234abcd1234.png';
    writeFileSync(join(s.app.locals.ctx.uploadsDir, 'media', name), 'leftover');
    assert.equal((await fetch(`${s.base}/uploads/media/${name}`)).status, 404, '표에 줄이 없으면 열리지 않는다');
    const backup = JSON.parse(await (await owner.raw('GET', '/api/admin/backup')).text());
    assert.equal(Object.keys(backup.files ?? {}).some((k) => k.includes(name)), false, '백업에 담기지 않는다');
  } finally { await s.close(); }
});
