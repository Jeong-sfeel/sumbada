// 고침 10차: 계정 표시에 '데이터 표시'를 더한다. 백업을 되돌리면 같은 번호가 다른 회원·다른 이미지를 가리킬 수 있으므로,
// 되돌리기가 확정될 때마다 (같은 거래 안에서) 새 값으로 바뀌는 짧은 무작위 글자를 계정 표시에 붙인다: u<번호>.<표시> / a<번호>.<표시>.
// 보낸 값이 다르면: 계정(점 앞)이 다르거나 점이 없으면 409 account_changed, 점 앞이 같고 점 뒤가 지금 표시와 다르면 (모양이 틀린 값도) 409 data_restored.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addMedia } from '../server/services/media.js';
import { buildBackup, restoreBackup } from '../server/services/backup.js';
import { renewDataMarker } from '../server/services/data-marker.js';
import { startApp, signupViaHttp, adminLogin, FIXED_NOW, TEST_ADMIN_PASSWORDS, CHANGED_ADMIN_PASSWORDS } from './helpers.js';

const HEADER = 'x-sumbada-actor';
const ACCOUNT_MESSAGE = '이 화면을 연 뒤 다른 계정으로 로그인됐어요. 화면을 새로 고쳐 주세요.';
const RESTORED_MESSAGE = '이 화면을 연 뒤 데이터가 백업으로 되돌려졌어요. 화면을 새로 고쳐 주세요.';
const MEMBER_TAG = /^u\d+\.[0-9a-f]{12}$/;
const ADMIN_TAG = /^a\d+\.[0-9a-f]{12}$/;

const marker = (db) => db.prepare("select value from site_state where key='data_marker'").get()?.value;
const memberActor = async (c) => (await c.json('GET', '/api/auth/me')).body.actor;
const adminActor = async (c) => (await c.json('GET', '/api/admin/auth/me')).body.actor;
const withHeader = (c, method, path, tag, extra = {}) => c.raw(method, path, { headers: { [HEADER]: tag }, ...extra });
const errorOf = async (res) => ({ status: res.status, ...(await res.json().catch(() => ({}))) });

async function backupOf(owner, members) {
  const dl = await owner.raw('GET', `/api/admin/backup${members ? '?members=1' : ''}`);
  assert.equal(dl.status, 200);
  return dl.text();
}
async function restore(owner, text) {
  const form = new FormData();
  form.append('file', new Blob([text], { type: 'application/json' }), 'backup.json');
  const rs = await owner.raw('POST', '/api/admin/backup/restore', { form });
  assert.equal(rs.status, 200, await rs.clone().text());
  return rs;
}

test('[10차-1] GET /api/auth/me and GET /api/admin/auth/me (and the admin login answer) carry actor in the shape <u|a><number>.<12 hex>; a visitor who is not logged in gets none', async () => {
  const { client, close, db } = await startApp({ now: () => FIXED_NOW });
  try {
    const visitor = client();
    assert.equal((await visitor.json('GET', '/api/auth/me')).body.actor, undefined);
    const me = client();
    await signupViaHttp(me);
    const tag = await memberActor(me);
    assert.match(tag, MEMBER_TAG);
    assert.equal(tag, `u${(await me.json('GET', '/api/app/me')).body.user.id}.${marker(db)}`);
    const owner = client();
    const login = await owner.json('POST', '/api/admin/auth/login', { username: 'owner', password: TEST_ADMIN_PASSWORDS.owner });
    assert.match(login.body.actor, ADMIN_TAG, '로그인 직후 화면도 같은 값을 쓴다');
    owner.setCsrf(login.body.csrf);
    assert.equal(await adminActor(owner), login.body.actor);
    assert.equal((await client().json('GET', '/api/admin/auth/me')).body.actor, undefined);
  } finally { await close(); }
});

test('[10차-1] the marker is kept in the database: a new server object on the same DB file shows the same marker', async () => {
  const dbPath = join(mkdtempSync(join(tmpdir(), 'sumbada-marker-')), 'a.db');
  const first = await startApp({ now: () => FIXED_NOW, dbPath });
  let tagA;
  try {
    const owner = first.client();
    await adminLogin(owner, 'owner');
    tagA = await adminActor(owner);
    assert.equal(tagA.split('.')[1], marker(first.db));
  } finally { await first.close(); }
  const second = await startApp({ now: () => FIXED_NOW, dbPath });
  try {
    const owner = second.client();
    const login = await owner.json('POST', '/api/admin/auth/login', { username: 'owner', password: CHANGED_ADMIN_PASSWORDS.owner });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert.equal(login.body.actor, tagA, '서버 객체를 새로 만들어도 같은 표시');
  } finally { await second.close(); }
});

test('[10차-1] restoring a backup (with members, or content only) replaces the marker inside the restore, even when the backup file carries an older marker', async () => {
  const { client, close, db } = await startApp({ now: () => FIXED_NOW });
  try {
    const owner = await adminLogin(client(), 'owner');
    const m1 = marker(db) ?? (await adminActor(owner)).split('.')[1];
    assert.match(m1, /^[0-9a-f]{12}$/);
    const withMembers = await backupOf(owner, true);
    const contentOnly = await backupOf(owner, false);
    await restore(owner, withMembers);
    const m2 = marker(db);
    assert.notEqual(m2, m1, '회원 포함 백업을 되돌리면 바뀐다 (백업에 든 옛 값으로 돌아가지 않는다)');
    await restore(owner, contentOnly);
    const m3 = marker(db);
    assert.notEqual(m3, m2, '홈페이지만 되돌려도 바뀐다');
    assert.notEqual(m3, m1);
    assert.match(m3, /^[0-9a-f]{12}$/);
    assert.equal(await adminActor(owner), `a${(await owner.json('GET', '/api/admin/auth/me')).body.admin.id}.${m3}`);
  } finally { await close(); }
});

test('[10차-1] a restore refused before the transaction opens (wrong file format, 400) does not change the marker', async () => {
  const { client, close, db } = await startApp({ now: () => FIXED_NOW });
  try {
    const owner = await adminLogin(client(), 'owner');
    const before = (await adminActor(owner)).split('.')[1];
    const form = new FormData();
    form.append('file', new Blob(['{"format":"nope"}'], { type: 'application/json' }), 'backup.json');
    assert.equal((await owner.raw('POST', '/api/admin/backup/restore', { form })).status, 400);
    assert.equal(marker(db), before);
  } finally { await close(); }
});

test('[10차-b] a restore that fails after the marker was renewed inside the transaction (an image file cannot be written) is rolled back: the marker is the old value and the old tab still passes', async () => {
  const { client, close, db } = await startApp({ now: () => FIXED_NOW });
  try {
    const owner = await adminLogin(client(), 'owner');
    const oldActor = await adminActor(owner);
    const before = marker(db);
    const root = mkdtempSync(join(tmpdir(), 'sumbada-marker-'));
    const uploadsDir = join(root, 'uploads');
    const backupsDir = join(root, 'backups');
    for (const d of [join(uploadsDir, 'media'), backupsDir]) mkdirSync(d, { recursive: true });
    writeFileSync(join(uploadsDir, 'media', 'm1.png'), 'PNGDATA');
    addMedia(db, { filename: 'm1.png', originalName: 'm1.png', mime: 'image/png', size: 7, alt: '', uploadedBy: 1 }, FIXED_NOW);
    const backup = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
    const fresh = join(root, 'fresh');
    mkdirSync(join(fresh, 'media'), { recursive: true }); // 이미지 파일이 없는 새 폴더라 되돌리기가 파일을 써야 한다
    let markerInsideTransaction = null;
    const io = { writeFileSync() { markerInsideTransaction = marker(db); throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); } };
    assert.throws(() => restoreBackup(db, backup, { uploadsDir: fresh, backupsDir, io }, FIXED_NOW + 1000), (e) => e.status >= 400 && /ENOSPC/.test(e.message));
    assert.ok(markerInsideTransaction && markerInsideTransaction !== before, '파일을 쓰려던 순간에는 거래 안에서 표시가 이미 새 값이었다 (그래서 되돌려졌는지 볼 가치가 있다)');
    assert.equal(marker(db), before, 'ROLLBACK 뒤 표시는 되돌리기 전 값이다');
    const res = await withHeader(owner, 'GET', '/api/admin/media', oldActor);
    assert.equal(res.status, 200, '옛 표시를 든 탭의 요청은 계속 통과한다');
    assert.equal(await adminActor(owner), oldActor);
  } finally { await close(); }
});

test('[10차-1] admin: after a restore the old tab\'s requests (reads, writes, media DELETE) are 409 data_restored and change nothing; the new actor works; a header-less call still passes', async () => {
  const { client, close, db } = await startApp({ now: () => FIXED_NOW });
  try {
    const owner = await adminLogin(client(), 'owner');
    const oldTag = await adminActor(owner);
    db.prepare('delete from posts').run();
    const media = addMedia(db, { filename: 'aaaa9999aaaa9999aaaa9999aaaa9999.png', originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
    const text = await backupOf(owner, false);
    await restore(owner, text);
    const newTag = await adminActor(owner);
    assert.notEqual(newTag, oldTag);
    assert.equal(newTag.split('.')[0], oldTag.split('.')[0], '계정은 같다');
    const rows = () => db.prepare('select count(*) c from media').get().c;
    const before = rows();
    for (const [method, path, extra] of [
      ['GET', '/api/admin/content', {}],
      ['PUT', '/api/admin/settings', { body: { site_name: 'x', base: {} } }],
      ['DELETE', `/api/admin/media/${media.id}`, {}],
      ['DELETE', `/api/admin/media/${media.id}?force=1&usageToken=0000000000000000`, {}],
      ['GET', '/api/admin/backup', {}],
    ]) {
      const r = await errorOf(await withHeader(owner, method, path, oldTag, extra));
      assert.equal(r.status, 409, `${method} ${path}`);
      assert.equal(r.error, 'data_restored', `${method} ${path}`);
      assert.equal(r.message, RESTORED_MESSAGE);
    }
    assert.equal(rows(), before, '이미지는 지워지지 않았다');
    // _actor 쿼리 (내려받기 링크)도 같다
    const viaQuery = await errorOf(await owner.raw('GET', `/api/admin/backup?_actor=${oldTag}`));
    assert.equal(viaQuery.error, 'data_restored');
    assert.equal((await withHeader(owner, 'GET', '/api/admin/content', newTag)).status, 200);
    assert.equal((await owner.raw('GET', '/api/admin/content')).status, 200, '표시가 없는 호출은 지금처럼 통과');
  } finally { await close(); }
});

test('[10차-1] member: after a restore with members, logging in again as the same-numbered member (even a different person in the backup) still rejects the old tab with data_restored; another account number is account_changed', async () => {
  const { client, close, db } = await startApp({ now: () => FIXED_NOW });
  try {
    const me = client();
    await signupViaHttp(me, { phone: '01055554444', nickname: '가나다' });
    const owner = await adminLogin(client(), 'owner');
    const oldTag = await memberActor(me);
    const id = (await me.json('GET', '/api/app/me')).body.user.id;
    // 같은 번호 자리에 다른 사람이 있는 백업 (전화번호만 다르다)
    const backup = JSON.parse(await backupOf(owner, true));
    const row = backup.tables.users.find((u) => u.id === id);
    assert.ok(row, '백업에 회원이 있다');
    row.phone = '01099994444';
    row.nickname = '다른사람';
    await restore(owner, JSON.stringify(backup));
    assert.equal((await me.json('GET', '/api/app/me')).status, 401, '옛 로그인은 지워졌다');
    const again = client();
    const login = await again.json('POST', '/api/auth/login', { phone: '01099994444', password: 'pass1234!' });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert.equal(login.body.user.id, id, '같은 번호');
    const newTag = await memberActor(again);
    assert.notEqual(newTag, oldTag);
    for (const [method, path] of [['GET', '/api/app/me'], ['PUT', '/api/app/me'], ['POST', '/api/auth/logout']]) {
      const r = await errorOf(await withHeader(again, method, path, oldTag, method === 'GET' ? {} : { body: { nickname: '덮어쓰기', base: {} } }));
      assert.equal(r.status, 409, `${method} ${path}`);
      assert.equal(r.error, 'data_restored', `${method} ${path}`);
      assert.equal(r.message, RESTORED_MESSAGE);
    }
    assert.equal(db.prepare('select nickname from users where id=?').get(id).nickname, '다른사람', '쓰이지 않았다');
    assert.equal((await again.json('GET', '/api/app/me')).status, 200, '거절된 로그아웃은 로그아웃하지 않았다');
    assert.equal((await withHeader(again, 'GET', '/api/app/me', newTag)).status, 200);
    // 다른 계정 번호는 표시가 맞아도 account_changed
    const otherNo = newTag.replace(/^u(\d+)/, (_, n) => `u${Number(n) + 100}`);
    assert.equal((await errorOf(await withHeader(again, 'GET', '/api/app/me', otherNo))).error, 'account_changed');
  } finally { await close(); }
});

test('[10차-1] the two branches by the part before the first dot: no dot, another account number or type, empty, garbage, or nothing before the dot is account_changed; the right account with anything else after the dot (a wrong marker, or nothing) is data_restored', async () => {
  const { client, close } = await startApp({ now: () => FIXED_NOW });
  try {
    const me = client();
    await signupViaHttp(me);
    const tag = await memberActor(me);
    const [account, mark] = tag.split('.');
    const flip = mark.replace(/^./, (c) => (c === '0' ? '1' : '0'));
    const cases = [
      [`${account}.${flip}`, 'data_restored', RESTORED_MESSAGE],
      [account, 'account_changed', ACCOUNT_MESSAGE], // 옛 모양 (표시 없음)
      [`${account}.`, 'data_restored', RESTORED_MESSAGE],
      [`u9999.${mark}`, 'account_changed', ACCOUNT_MESSAGE],
      [`a${account.slice(1)}.${mark}`, 'account_changed', ACCOUNT_MESSAGE],
      ['', 'account_changed', ACCOUNT_MESSAGE],
      ['garbage', 'account_changed', ACCOUNT_MESSAGE],
      [`.${mark}`, 'account_changed', ACCOUNT_MESSAGE],
    ];
    for (const [sent, code, message] of cases) {
      const r = await errorOf(await withHeader(me, 'GET', '/api/app/me', sent));
      assert.equal(r.status, 409, JSON.stringify(sent));
      assert.equal(r.error, code, JSON.stringify(sent));
      assert.equal(r.message, message, JSON.stringify(sent));
    }
    assert.equal((await withHeader(me, 'GET', '/api/app/me', tag)).status, 200);
    assert.equal((await me.raw('GET', '/api/app/me')).status, 200, '표시가 없으면 통과');
  } finally { await close(); }
});

test('[소스 확인][10차-1] the restore sets a new marker inside the same transaction, before COMMIT', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../server/services/backup.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export function restoreBackup'));
  const renew = body.indexOf('renewDataMarker(db,');
  assert.ok(renew > body.indexOf("db.exec('BEGIN')") && renew < body.indexOf("db.exec('COMMIT')"));
});

test('[11차-S1] the new marker differs from the marker before the restore too (not only from the marker in the backup file): a first pick equal to the old marker is drawn again', async () => {
  const { client, close, db, app } = await startApp({ now: () => FIXED_NOW });
  try {
    const owner = await adminLogin(client(), 'owner');
    const { uploadsDir, backupsDir } = app.locals.ctx;
    const inBackup = marker(db); // 백업 파일에 들어가는 표시
    const backup = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
    assert.equal(backup.tables.site_state.find((r) => r.key === 'data_marker').value, inBackup);
    const beforeRestore = renewDataMarker(db); // 그 뒤 다른 되돌리기가 있었다: 지금 열린 화면은 이 값을 들고 있다
    const oldTag = await adminActor(owner);
    assert.ok(oldTag.endsWith(`.${beforeRestore}`));
    const picks = [beforeRestore, inBackup, 'aaaaaaaaaaaa']; // 처음 뽑은 값은 직전 표시, 두 번째는 백업에 든 표시와 같다
    let calls = 0;
    restoreBackup(db, backup, { uploadsDir, backupsDir, pickMarker: () => { calls += 1; return picks.shift() ?? 'bbbbbbbbbbbb'; } }, FIXED_NOW + 1000);
    assert.equal(marker(db), 'aaaaaaaaaaaa');
    assert.equal(calls, 3, '직전 표시와 같은 값, 백업에 든 값과 같은 값을 건너뛰고 세 번째 값을 썼다');
    assert.equal((await errorOf(await withHeader(owner, 'GET', '/api/admin/media', oldTag))).error, 'data_restored', '직전 표시를 든 화면은 거절된다');
  } finally { await close(); }
});

test('[11차-S1] a normal restore (default picker) leaves a marker of 12 hex characters', async () => {
  const { client, close, db, app } = await startApp({ now: () => FIXED_NOW });
  try {
    await adminLogin(client(), 'owner');
    const { uploadsDir, backupsDir } = app.locals.ctx;
    const backup = buildBackup(db, { includeMembers: false, uploadsDir }, FIXED_NOW);
    restoreBackup(db, backup, { uploadsDir, backupsDir }, FIXED_NOW + 1000);
    assert.match(marker(db), /^[0-9a-f]{12}$/);
  } finally { await close(); }
});
