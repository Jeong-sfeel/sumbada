// [9차-A] 화면을 연 계정과 지금 로그인한 계정이 다르면 (같은 브라우저의 다른 탭에서 다른 계정으로 로그인) 옛 탭의 요청은 쓰기도 읽기도 409 account_changed 로 거절된다.
// 약속: 화면이 X-Sumbada-Actor 머리글에 서버가 me 응답으로 준 actor (회원 u<번호>.<데이터 표시>, 관리자 a<번호>.<데이터 표시>) 를 싣는다. 머리글도 쿼리 _actor 도 없으면 통과 (화면이 아닌 호출).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, signupViaHttp, adminLogin, FIXED_NOW, TEST_ADMIN_PASSWORDS, CHANGED_ADMIN_PASSWORDS } from './helpers.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const HEADER = 'x-sumbada-actor';
const MESSAGE = '이 화면을 연 뒤 다른 계정으로 로그인됐어요. 화면을 새로 고쳐 주세요.';
// 계정 표시는 서버가 me 응답의 actor 로 준다 (u<번호>.<데이터 표시>, a<번호>.<데이터 표시>). 시험도 직접 만들지 않고 그 값을 쓴다.
const otherAccount = (tag) => tag.replace(/^([ua])(\d+)/, (_, k, n) => `${k}${Number(n) + 100}`);
const memberActor = async (c) => (await c.json('GET', '/api/auth/me')).body.actor;
const adminActor = async (c) => (await c.json('GET', '/api/admin/auth/me')).body.actor;

/** 모든 표의 모든 줄을 글자로 만든다 (쓰기가 하나도 없었는지 비교). */
function dumpAll(db) {
  const tables = db.prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%' order by name").all().map((t) => t.name);
  return JSON.stringify(tables.map((t) => [t, db.prepare(`select * from ${t}`).all()]));
}

/** 서버 소스에서 길(메서드·주소)을 뽑는다. 길을 직접 적지 않아서 새 길이 생겨도 이 시험이 따라간다. */
function routesOf(file, prefix = '') {
  const out = [];
  for (const m of read(file).matchAll(/\br\.(get|post|put|delete)\(\s*'([^']+)'/g)) out.push({ method: m[1].toUpperCase(), path: `${prefix}${m[2]}`.replace(/:[A-Za-z]+/g, '1') });
  return out;
}

test('[9차-A][소스 확인] requireUser 와 requireAdmin 이 계정 표시를 본다: 회원은 DB 를 쓰기 전에, 관리자는 CSRF 검사보다 앞에', () => {
  const mw = read('server/auth/middleware.js');
  assert.ok(/x-sumbada-actor/i.test(mw) && mw.includes('account_changed') && mw.includes(MESSAGE), '머리글 이름·오류 코드·문장');
  // 검사 전체는 checkUser·checkAdmin 한 함수에 있고 (처음 검사와 기다림 뒤의 다시 검사가 같은 함수를 부른다), 계정 표시는 그 안에서 다른 검사보다 앞이다.
  const checkUser = mw.slice(mw.indexOf('export function checkUser'), mw.indexOf('export function requireUser'));
  assert.ok(checkUser.indexOf('assertActor') > -1 && checkUser.indexOf('assertActor') < checkUser.indexOf("'suspended'"), 'checkUser: 정지 확인보다 앞');
  const user = mw.slice(mw.indexOf('export function requireUser'), mw.indexOf('export function recheckUserOf'));
  assert.ok(user.indexOf('checkUser(req)') > -1 && user.indexOf('checkUser(req)') < user.indexOf('update users set last_active_at'), 'requireUser: 검사가 last_active_at 쓰기보다 앞');
  const checkAdmin = mw.slice(mw.indexOf('export function checkAdmin'), mw.indexOf('export function requireAdmin'));
  assert.ok(checkAdmin.indexOf('assertActor') > -1 && checkAdmin.indexOf('assertActor') < checkAdmin.indexOf("X-CSRF-Token"), 'checkAdmin: CSRF 검사보다 앞');
  const admin = mw.slice(mw.indexOf('export function requireAdmin'), mw.indexOf('export function recheckAdminOf'));
  assert.ok(admin.includes('checkAdmin(req, perm)'), 'requireAdmin 은 checkAdmin 을 부른다');
  // 두 길 묶음(회원 앱 두 곳)이 requireUser 를 tick 보다 앞에 건다.
  for (const f of ['server/routes/app.js', 'server/routes/match.js']) assert.ok(/r\.use\(requireUser, tick\)/.test(read(f)), f);
  // 관리자 길은 로그인 길 하나만 빼고 모두 requireAdmin 을 건다.
  for (const f of ['content', 'posts', 'media', 'venues', 'members', 'system', 'auth']) {
    for (const line of read(`server/routes/admin/${f}.js`).split('\n').filter((l) => /\br\.(get|post|put|delete)\(\s*'/.test(l))) {
      if (f === 'auth' && line.includes("'/login'")) continue;
      assert.ok(line.includes('requireAdmin('), `${f}: ${line.trim()}`);
    }
  }
});

async function twoMembers() {
  const made = await startApp({ now: () => FIXED_NOW });
  const tab = made.client(); // 같은 브라우저(쿠키 통) 하나
  await signupViaHttp(tab, { phone: '01055554444', nickname: '가나다' });
  const a = (await tab.json('GET', '/api/app/me')).body.user.id;
  const ta = await memberActor(tab);
  await signupViaHttp(tab, { phone: '01066664444', nickname: '라마바' }); // 다른 탭에서 다른 계정으로 로그인한 것과 같다 (쿠키가 바뀐다)
  const b = (await tab.json('GET', '/api/app/me')).body.user.id;
  const tb = await memberActor(tab);
  assert.notEqual(a, b);
  return { ...made, tab, a, b, ta, tb };
}

test('[9차-A] member: no header passes, the same account passes, another account is 409 account_changed with the sentence, for reads and writes, and nothing is written', async () => {
  const { tab, a, b, ta, tb, db, close } = await twoMembers();
  try {
    const send = (method, path, tag, body) => tab.raw(method, path, { headers: tag === undefined ? {} : { [HEADER]: tag }, body }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
    assert.equal((await send('GET', '/api/app/me')).status, 200, '머리글 없음 = 통과');
    assert.equal((await send('GET', '/api/app/me', tb)).status, 200, '같은 계정 = 통과');
    const before = dumpAll(db);
    const write = await send('PUT', '/api/app/me', ta, { nickname: '덮어쓰기' });
    assert.equal(write.status, 409);
    assert.equal(write.body.error, 'account_changed');
    assert.equal(write.body.message, MESSAGE);
    const read = await send('GET', '/api/app/me', ta);
    assert.equal(read.status, 409, '읽기도 거절');
    assert.equal(read.body.error, 'account_changed');
    assert.equal(dumpAll(db), before, 'DB 는 한 글자도 바뀌지 않았다 (last_active_at·데모 응답 처리 포함)');
    assert.equal((await send('GET', '/api/app/me', tb)).body.user.nickname, '라마바');
    assert.equal(db.prepare('select nickname from users where id=?').get(a).nickname, '가나다');
  } finally { await close(); }
});

test('[9차-A] member: every road under /api/app (found in the route files) is 409 for another account (of /api/auth/* only logout is guarded, see the logout test)', async () => {
  const { tab, a, b, ta, tb, db, close } = await twoMembers();
  try {
    const roads = [...routesOf('server/routes/app.js', '/api/app'), ...routesOf('server/routes/match.js', '/api/app')];
    assert.ok(roads.length >= 20, `길을 ${roads.length}개만 찾았어요`);
    const before = dumpAll(db);
    for (const { method, path } of roads) {
      const r = await tab.raw(method, path, { headers: { [HEADER]: ta }, ...(method === 'GET' ? {} : { body: {} }) });
      assert.equal(r.status, 409, `${method} ${path}`);
      assert.equal((await r.json()).error, 'account_changed', `${method} ${path}`);
    }
    assert.equal(dumpAll(db), before);
    // /api/auth/* 는 로그아웃만 이 검사를 한다 (로그인·가입·me 는 뺀다: 아래 로그아웃 시험이 본다). 여기서는 me 만 확인한다.
    const me = await tab.raw('GET', '/api/auth/me', { headers: { [HEADER]: ta } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).user.id, b);
  } finally { await close(); }
});

test('[9차-A] admin: another admin logged in on the same browser makes the old tab 409 account_changed even with the old tab\'s own CSRF token (not 403 csrf), and nothing is written', async () => {
  const made = await startApp({ now: () => FIXED_NOW });
  const tab = made.client();
  try {
    const first = await tab.json('POST', '/api/admin/auth/login', { username: 'owner', password: TEST_ADMIN_PASSWORDS.owner });
    tab.setCsrf(first.body.csrf);
    await tab.json('POST', '/api/admin/auth/change-password', { current: TEST_ADMIN_PASSWORDS.owner, next: CHANGED_ADMIN_PASSWORDS.owner });
    const ownerId = (await tab.json('GET', '/api/admin/auth/me')).body.admin.id;
    const ownerTag = await adminActor(tab);
    const oldCsrf = first.body.csrf;
    // 다른 탭에서 다른 관리자로 로그인 (쿠키가 바뀐다)
    await adminLogin(tab, 'publisher');
    const pubId = (await tab.json('GET', '/api/admin/auth/me')).body.admin.id;
    const pubTag = await adminActor(tab);
    assert.notEqual(ownerId, pubId);
    const send = (method, path, tag, csrf, body) => tab.raw(method, path, { headers: { ...(tag ? { [HEADER]: tag } : {}), 'x-csrf-token': csrf }, ...(body ? { body } : {}) });
    const before = dumpAll(made.db);
    const stale = await send('PUT', '/api/admin/settings', ownerTag, oldCsrf, { site_name: 'x', base: {} });
    assert.equal(stale.status, 409, '옛 탭의 CSRF 값으로 보내도 403 이 아니라 409');
    const body = await stale.json();
    assert.equal(body.error, 'account_changed');
    assert.equal(body.message, MESSAGE);
    assert.equal((await send('GET', '/api/admin/content', ownerTag, oldCsrf)).status, 409, '읽기도 거절');
    assert.equal(dumpAll(made.db), before);
    // 머리글 없음·같은 계정은 통과 (지금 세션의 새 CSRF 값)
    const nowCsrf = (await tab.json('GET', '/api/admin/auth/me')).body.csrf;
    assert.equal((await send('GET', '/api/admin/content', undefined, nowCsrf)).status, 200);
    assert.equal((await send('GET', '/api/admin/content', pubTag, nowCsrf)).status, 200);
  } finally { await made.close(); }
});

test('[9차-A] admin: every road under /api/admin (found in the route files, except the login road) is 409 for another admin, and nothing is written', async () => {
  const made = await startApp({ now: () => FIXED_NOW });
  const c = made.client();
  try {
    await adminLogin(c, 'owner');
    const me = (await c.json('GET', '/api/admin/auth/me')).body;
    const otherTag = otherAccount(me.actor);
    const files = ['content', 'posts', 'media', 'venues', 'members', 'system'];
    const roads = [...files.flatMap((f) => routesOf(`server/routes/admin/${f}.js`, '/api/admin')), ...routesOf('server/routes/admin/auth.js', '/api/admin/auth').filter((x) => !x.path.endsWith('/login'))];
    assert.ok(roads.length >= 45, `길을 ${roads.length}개만 찾았어요`);
    const before = dumpAll(made.db);
    for (const { method, path } of roads) {
      const r = await c.raw(method, path, { headers: { [HEADER]: otherTag }, ...(method === 'GET' || method === 'DELETE' ? {} : { body: {} }) });
      assert.equal(r.status, 409, `${method} ${path}`);
      assert.equal((await r.json()).error, 'account_changed', `${method} ${path}`);
    }
    assert.equal(dumpAll(made.db), before);
    // 로그인 길은 이 검사에서 뺀다
    const login = await c.raw('POST', '/api/admin/auth/login', { headers: { [HEADER]: otherTag }, body: { username: 'owner', password: 'x' } });
    assert.equal(login.status, 401);
  } finally { await made.close(); }
});

test('[9차-c] admin download links carry no header: the query _actor is checked when the header is absent (another account is 409 account_changed, the same account passes, the header wins when both are present, neither passes)', async () => {
  const made = await startApp({ now: () => FIXED_NOW });
  const c = made.client();
  try {
    await adminLogin(c, 'owner');
    const mine = await adminActor(c);
    const other = otherAccount(mine);
    const get = (path, { header, actor } = {}) => c.raw('GET', `${path}${actor === undefined ? '' : `${path.includes('?') ? '&' : '?'}_actor=${actor}`}`, { headers: header === undefined ? {} : { [HEADER]: header } });
    for (const path of ['/api/admin/backup', '/api/admin/backup/db']) {
      const wrong = await get(path, { actor: other });
      assert.equal(wrong.status, 409, `${path}: 다른 계정의 _actor`);
      const body = await wrong.json();
      assert.equal(body.error, 'account_changed');
      assert.equal(body.message, MESSAGE);
      assert.equal((await get(path, { actor: mine })).status, 200, `${path}: 같은 계정의 _actor`);
      assert.equal((await get(path)).status, 200, `${path}: 둘 다 없으면 통과`);
      assert.equal((await get(path, { header: mine, actor: other })).status, 200, `${path}: 머리글이 있으면 머리글만 본다 (맞음)`);
      assert.equal((await get(path, { header: other, actor: mine })).status, 409, `${path}: 머리글이 있으면 머리글만 본다 (틀림)`);
    }
    assert.equal((await get('/api/admin/backup/files', { actor: other })).status, 409, '내려받기 목록 길도 같다');
    // 같은 값이 여러 번 오거나 빈 값이면 맞지 않는 것으로 본다
    assert.equal((await c.raw('GET', `/api/admin/backup?_actor=${mine}&_actor=${mine}`)).status, 409);
    assert.equal((await c.raw('GET', '/api/admin/backup?_actor=')).status, 409);
  } finally { await made.close(); }
});

test('[9차-c] member logout: a header that names another account is 409 account_changed and does NOT log the new account out; the same account, no header, and no session still log out (login, signup and me with another account header are NOT 409)', async () => {
  const { tab, a, b, ta, tb, close } = await twoMembers();
  try {
    const out = (tag) => tab.raw('POST', '/api/auth/logout', { headers: tag === undefined ? {} : { [HEADER]: tag } });
    // 로그인·me 는 다른 계정의 머리글이 붙어도 거절하지 않는다
    assert.equal((await tab.raw('GET', '/api/auth/me', { headers: { [HEADER]: ta } })).status, 200);
    const login = await tab.raw('POST', '/api/auth/login', { headers: { [HEADER]: ta }, body: { phone: '01066664444', password: 'pass1234!' } });
    assert.equal(login.status, 200, '로그인은 검사하지 않는다');
    const stale = await out(ta);
    assert.equal(stale.status, 409);
    const body = await stale.json();
    assert.equal(body.error, 'account_changed');
    assert.equal(body.message, MESSAGE);
    assert.equal((await tab.json('GET', '/api/app/me')).status, 200, '새 계정은 로그아웃되지 않았다');
    assert.equal((await tab.json('GET', '/api/app/me')).body.user.id, b);
    assert.equal((await out(tb)).status, 200);
    assert.equal((await tab.json('GET', '/api/app/me')).status, 401, '같은 계정 표시는 로그아웃한다');
    // 로그아웃된 뒤 (세션 없음) 는 무슨 머리글이어도 그대로 끝난다
    assert.equal((await out(ta)).status, 200);
    // 가입도 다른 계정의 머리글이 붙어도 거절하지 않는다
    const phone = '01077774444';
    const code = (await tab.json('POST', '/api/auth/request-code', { target: phone, purpose: 'phone' })).body.demoCode;
    const token = (await tab.json('POST', '/api/auth/verify-code', { target: phone, purpose: 'phone', code })).body.token;
    const signup = await tab.raw('POST', '/api/auth/signup', { headers: { [HEADER]: ta }, body: { phoneToken: token, realName: '테스터', nickname: '사아자', gender: 'M', seeking: 'F', birthYear: 2000, district: '해운대구', jobType: 'student', password: 'pass1234!', busanConfirm: true } });
    assert.equal(signup.status, 201, '가입은 검사하지 않는다');
    // 머리글 없음 = 화면이 아닌 호출
    assert.equal((await out()).status, 200);
    assert.equal((await tab.json('GET', '/api/app/me')).status, 401);
  } finally { await close(); }
});

test('[소스 확인][9차-c] assertActor reads the header first and the _actor query only when the header is absent; the member logout road calls it', () => {
  const mw = read('server/auth/middleware.js');
  const fn = mw.slice(mw.indexOf('export function assertActor'), mw.indexOf('export function loadUser'));
  assert.ok(fn.includes('_actor') && fn.includes('X-Sumbada-Actor'));
  assert.ok(fn.indexOf("req.get('X-Sumbada-Actor')") > -1 && fn.indexOf("req.get('X-Sumbada-Actor')") < fn.indexOf('req.query'));
  const auth = read('server/routes/auth.js');
  assert.ok(auth.slice(auth.indexOf("r.post('/logout'"), auth.indexOf("r.get('/me'")).includes('assertActor('));
});
