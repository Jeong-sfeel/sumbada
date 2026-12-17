// 고침 12차 T1: 기다린 뒤에는 requireAdmin 의 검사 전체를 같은 함수(checkAdmin)로 다시 한다.
// 이 파일이 실제로 시험하는 갈래: 권한 (역할이 낮아져 그 길의 권한을 잃음 → 403, 권한이 남으면 통과, 권한 이름이 없는 길은 역할과 무관), 세션이 끊김·계정이 지워짐 (401), 변화 없음 (통과하고 실제로 쓰임).
// 이 파일이 시험하지 않는 갈래: CSRF·비밀번호 변경 강제 (동작 시험 없음. checkAdmin 몸통 안에 그 검사들이 있다는 것만 [소스 확인] 으로 본다), 계정 표시·되돌리기 번호 (wait-recheck.test.js 가 이미지 올리기와 백업 되돌리기 두 길에서만 시험한다. 나머지 세 길은 시험하지 않는다).
// 기다림이 있는 관리자 길 다섯: 이미지 올리기·백업 되돌리기 (파일을 받는 동안), 관리자 추가·비밀번호 초기화·자기 비밀번호 바꾸기 (비밀번호 해시를 기다리는 동안).
// 시험은 기다림을 실제로 만든다: 파일 길은 요청 몸통을 늦게 보내고, 해시 길은 해시 함수(crypto.scrypt)를 한 번 붙잡아 둔다. 기다리는 사이 DB 를 바꾸고 풀어 준다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, adminLogin, CHANGED_ADMIN_PASSWORDS, FIXED_NOW } from './helpers.js';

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
/** 다음 crypto.scrypt 호출 하나를 붙잡아 둔다 (비밀번호 해시를 기다리는 요청을 만든다). entered: 붙잡힌 순간, release(): 풀어 준다. */
function holdNextScrypt() {
  const real = crypto.scrypt;
  let release;
  const gate = new Promise((r) => { release = r; });
  let entered;
  const enteredP = new Promise((r) => { entered = r; });
  crypto.scrypt = (...args) => { crypto.scrypt = real; syncBuiltinESMExports(); entered(); gate.then(() => real(...args)); };
  syncBuiltinESMExports();
  return { entered: enteredP, release };
}
const restoreForm = (text) => { const f = new FormData(); f.append('file', new Blob([text], { type: 'application/json' }), 'backup.json'); return f; };
const venueName = (db) => db.prepare('select name from venues order by id limit 1').get().name;

async function setup() {
  const clock = { calls: 0, now() { clock.calls += 1; return FIXED_NOW; } };
  const made = await startApp({ now: () => clock.now() });
  const owner = made.client();
  await adminLogin(owner, 'owner');
  const editor = made.client();
  await adminLogin(editor, 'editor');
  const id = (name) => made.db.prepare('select id from admins where username=?').get(name).id;
  return { ...made, clock, owner, editor, id };
}

// 길마다: begin(s) 이 기다리는 요청을 만들고 { ready, finish, actorName, snapshot } 을 돌려준다.
const PATHS = {
  '이미지 올리기': {
    actor: 'owner', lowerTo: 'moderator', ok: 201,
    async begin(s) {
      const dir = join(s.app.locals.ctx.uploadsDir, 'media');
      const files = readdirSync(dir);
      const snapshot = () => JSON.stringify([s.db.prepare('select count(*) c from media').get().c, readdirSync(dir).sort()]);
      const unchanged = snapshot();
      const calls = s.clock.calls;
      const up = slowMultipart(s.owner, '/api/admin/media', { field: 'file', filename: 'a.png', mime: 'image/png', content: Buffer.alloc(4000, 7) });
      await until(() => s.clock.calls > calls && readdirSync(dir).length > files.length, '올리기가 시작됨');
      return { finish: () => { up.rest(); return up.result; }, snapshot, unchanged };
    },
  },
  '백업 되돌리기': {
    actor: 'owner', lowerTo: 'publisher', ok: 200,
    async begin(s) {
      const backupA = await (await s.owner.raw('GET', '/api/admin/backup')).text();
      s.db.prepare('update venues set name=? where id=(select min(id) from venues)').run('지금 장소');
      const calls = s.clock.calls;
      const up = slowMultipart(s.owner, '/api/admin/backup/restore', { field: 'file', filename: 'backup.json', mime: 'application/json', content: Buffer.from(backupA) });
      await until(() => s.clock.calls > calls, '되돌리기 올리기가 시작됨');
      await sleep(50);
      return { finish: () => { up.rest(); return up.result; }, snapshot: () => venueName(s.db), unchanged: '지금 장소' };
    },
  },
  '관리자 추가': {
    actor: 'owner', lowerTo: 'publisher', ok: 201,
    async begin(s) {
      const hold = holdNextScrypt();
      const p = s.owner.json('POST', '/api/admin/admins', { username: 'newbie', displayName: '새 관리자', role: 'editor' });
      await hold.entered;
      return { finish: async () => { hold.release(); const r = await p; return { status: r.status, body: r.body }; }, snapshot: () => s.db.prepare('select count(*) c from admins').get().c, unchanged: s.db.prepare('select count(*) c from admins').get().c };
    },
  },
  '비밀번호 초기화': {
    actor: 'owner', lowerTo: 'publisher', ok: 200,
    async begin(s) {
      const target = s.id('moderator');
      const hold = holdNextScrypt();
      const p = s.owner.json('POST', `/api/admin/admins/${target}/reset-password`, {});
      await hold.entered;
      return { finish: async () => { hold.release(); const r = await p; return { status: r.status, body: r.body }; }, snapshot: () => s.db.prepare('select password_hash h from admins where id=?').get(target).h, unchanged: s.db.prepare('select password_hash h from admins where id=?').get(target).h };
    },
  },
  '자기 비밀번호 바꾸기': {
    actor: 'editor', lowerTo: null, ok: 200,
    async begin(s) {
      const me = s.id('editor');
      const hold = holdNextScrypt();
      const p = s.editor.json('POST', '/api/admin/auth/change-password', { current: CHANGED_ADMIN_PASSWORDS.editor, next: `Zz9-${'k'.repeat(12)}` });
      await hold.entered;
      return { finish: async () => { hold.release(); const r = await p; return { status: r.status, body: r.body }; }, snapshot: () => s.db.prepare('select password_hash h from admins where id=?').get(me)?.h ?? null, unchanged: s.db.prepare('select password_hash h from admins where id=?').get(me).h };
    },
  },
};

for (const [label, spec] of Object.entries(PATHS)) {
  test(`[12차-T1] ${label}: nothing happened while waiting: it goes through as before`, async () => {
    const s = await setup();
    try {
      const w = await spec.begin(s);
      const res = await w.finish();
      assert.equal(res.status, spec.ok, JSON.stringify(res.body));
      assert.notEqual(w.snapshot(), w.unchanged, '실제로 쓰였다');
    } finally { await s.close(); }
  });

  if (spec.lowerTo) {
    test(`[12차-T1] ${label}: the admin's role was lowered while waiting: 403 forbidden and nothing is written`, async () => {
      const s = await setup();
      try {
        const w = await spec.begin(s);
        s.db.prepare('update admins set role=? where id=?').run(spec.lowerTo, s.id(spec.actor));
        const res = await w.finish();
        assert.equal(res.status, 403, JSON.stringify(res.body));
        assert.equal(res.body.error, 'forbidden');
        assert.equal(w.snapshot(), w.unchanged);
      } finally { await s.close(); }
    });
  } else {
    test(`[12차-T1] ${label}: the account was deleted while waiting: 401 admin_login_required and nothing is written`, async () => {
      const s = await setup();
      try {
        const changes = () => s.db.prepare("select count(*) c from audit_log where action='auth.password_change'").get().c;
        const changesBefore = changes();
        const w = await spec.begin(s);
        s.db.prepare('delete from admins where id=?').run(s.id(spec.actor)); // 세션도 함께 지워진다 (ON DELETE CASCADE)
        const res = await w.finish();
        assert.equal(res.status, 401, JSON.stringify(res.body));
        assert.equal(res.body.error, 'admin_login_required');
        assert.equal(changes(), changesBefore, '바꿨다는 기록이 늘지 않았다');
      } finally { await s.close(); }
    });
  }

  test(`[12차-T1] ${label}: the session was removed while waiting (logout or password reset): 401 admin_login_required and nothing is written`, async () => {
    const s = await setup();
    try {
      const w = await spec.begin(s);
      s.db.prepare('delete from admin_sessions where admin_id=?').run(s.id(spec.actor));
      const res = await w.finish();
      assert.equal(res.status, 401, JSON.stringify(res.body));
      assert.equal(res.body.error, 'admin_login_required');
      assert.equal(w.snapshot(), w.unchanged);
    } finally { await s.close(); }
  });
}

test('[12차-c] 이미지 올리기: the role was lowered while waiting but still has the permission of this road (owner to publisher keeps media.manage): 201 and the image is written', async () => {
  const s = await setup();
  try {
    const w = await PATHS['이미지 올리기'].begin(s);
    s.db.prepare("update admins set role='publisher' where username='owner'").run();
    const res = await w.finish();
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.notEqual(w.snapshot(), w.unchanged, '실제로 쓰였다');
  } finally { await s.close(); }
});

test('[12차-c] 자기 비밀번호 바꾸기: the road names no permission, so a role lowered while waiting does not stop it: 200 and the password changes', async () => {
  const s = await setup();
  try {
    const w = await PATHS['자기 비밀번호 바꾸기'].begin(s);
    s.db.prepare("update admins set role='moderator' where username='editor'").run();
    const res = await w.finish();
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.notEqual(w.snapshot(), w.unchanged, '실제로 바뀌었다');
  } finally { await s.close(); }
});

test('[소스 확인][12차-d] the body of checkAdmin holds the session read, the account mark, the CSRF check, the forced password change check and the permission check, in that order', () => {
  const mw = readFileSync(new URL('../server/auth/middleware.js', import.meta.url), 'utf8');
  const body = mw.slice(mw.indexOf('export function checkAdmin'), mw.indexOf('export function requireAdmin'));
  const at = ['loadAdmin(req)', 'assertActor(req', "X-CSRF-Token", 'must_change_pw', 'can(admin.role, perm)'].map((k) => body.indexOf(k));
  assert.ok(at.every((i) => i > -1), `검사가 몸통 안에 있다: ${at}`);
  assert.deepEqual([...at].sort((x, y) => x - y), at, '순서: 세션 → 계정 표시 → CSRF → 비밀번호 변경 강제 → 권한');
});

test('[소스 확인][12차-T1] requireAdmin and the re-check call the same checkAdmin; the five waiting roads call the re-check after their last await and before the write', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const mw = read('server/auth/middleware.js');
  const req = mw.slice(mw.indexOf('export function requireAdmin'), mw.indexOf('export function recheckAdminOf'));
  const rec = mw.slice(mw.indexOf('export function recheckAdminOf'));
  assert.ok(req.includes('checkAdmin(req, perm)') && rec.includes('checkAdmin(req, req.adminPerm)'));
  const system = read('server/routes/admin/system.js');
  const create = system.slice(system.indexOf("r.post('/admins'"), system.indexOf("r.put('/admins/:id'"));
  assert.ok(create.indexOf('await hashPassword') < create.indexOf('recheckAdminOf(req)') && create.indexOf('recheckAdminOf(req)') < create.indexOf('insert into admins'));
  const reset = system.slice(system.indexOf("'/admins/:id/reset-password'"), system.indexOf("'/admins/:id/unlock'"));
  assert.ok(reset.indexOf('await hashPassword') < reset.indexOf('recheckAdminOf(req)') && reset.indexOf('recheckAdminOf(req)') < reset.indexOf('tx(db'));
  const route = system.slice(system.indexOf("r.post('/backup/restore'"), system.indexOf("r.post('/backup/restore'") + 300);
  assert.ok(route.indexOf('restoreUpload.single') < route.indexOf('recheckAdmin,'));
  const auth = read('server/routes/admin/auth.js');
  const change = auth.slice(auth.indexOf("'/change-password'"));
  assert.ok(change.indexOf('await hashPassword') < change.indexOf('recheckAdminOf(req)') && change.indexOf('recheckAdminOf(req)') < change.indexOf('tx(db'));
  const media = read('server/routes/admin/media.js');
  const up = media.slice(media.indexOf(".single('file')"));
  assert.ok(up.indexOf('recheckAdminOf(req)') > 0 && up.indexOf('recheckAdminOf(req)') < up.indexOf('addMedia('));
});
