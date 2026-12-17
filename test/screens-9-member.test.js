// 고침 9차 — 회원 화면 (모양 A~E).
//  - 순수 함수(계정 확인, 보낼 값 만들기, 시간표 비교)와 api.js 의 머리글·잠금은 실제로 돌려 본다 (fetch·document 는 바꿔 끼운다).
//  - 화면 코드(브라우저 전용)는 소스 확인 시험이다 (이름에 '[소스 확인]' 을 붙였다). 동작을 보증하는 시험이 아니다.
//  - 서버와 맞물리는 부분(머리글 X-Sumbada-Actor, 오류 코드 account_changed·profile_changed·availability_changed·interview_already_done, 칸마다 base)은
//    여기서 HTTP 로 보지 않는다. 서버 쪽은 test/account-actor.test.js 와 test/profile-base.test.js 가 HTTP 로 본다. 이 파일은 화면이 그 이름·모양대로 보내고 받는지만 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const slice = (src, from, to) => {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `못 찾음: ${from}`);
  const b = to ? src.indexOf(to, a + from.length) : src.length;
  assert.ok(b > a, `못 찾음: ${to}`);
  return src.slice(a, b);
};
const before = (text, first, second, msg) => {
  const a = text.indexOf(first);
  const b = text.indexOf(second);
  assert.ok(a >= 0, `못 찾음: ${first}`);
  assert.ok(b >= 0, `못 찾음: ${second}`);
  assert.ok(a < b, msg || `${first} 가 ${second} 보다 앞에 있어야 해요`);
};
const page = (n) => read(`public/assets/js/app/pages/${n}.js`);

// ------------------------------------------------------------------ 가짜 document / fetch
function makeEl(tagName = 'div') {
  const el = {
    tagName: tagName.toUpperCase(), children: [], attrs: {}, style: {}, dataset: {}, listeners: {}, textContent: '', className: '',
    setAttribute(k, v) { this.attrs[k] = String(v); },
    append(...c) { this.children.push(...c); },
    prepend(...c) { this.children.unshift(...c); },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    closest() { return null; },
  };
  return el;
}
function fakeDoc({ controls = [], dialogs = [] } = {}) {
  const listeners = [];
  const doc = {
    body: makeEl('body'),
    documentElement: makeEl('html'),
    listeners,
    createElement: (t) => makeEl(t),
    querySelectorAll: (sel) => (sel.startsWith('dialog') ? dialogs : sel.includes('textarea') ? controls : []),
    addEventListener(type, fn, capture) { listeners.push({ type, fn, capture }); },
  };
  return doc;
}
const fakeEvent = (type, inside) => {
  const ev = { type, prevented: false, stopped: false, target: { closest: (sel) => (sel === '[data-account-lock]' && inside ? {} : null), tagName: 'DIV' },
    preventDefault() { ev.prevented = true; }, stopPropagation() { ev.stopped = true; }, stopImmediatePropagation() { ev.stopped = true; } };
  return ev;
};
function fakeFetch(responses) {
  const calls = [];
  const fn = async (path, init) => {
    calls.push({ path, init });
    const r = responses.shift() || { status: 200, body: {} };
    return { ok: r.status < 400, status: r.status, text: async () => JSON.stringify(r.body) };
  };
  fn.calls = calls;
  return fn;
}
let importNo = 0;
const freshApi = () => import(`../public/assets/js/common/api.js?case=${++importNo}`);

// ================================================================== 모양 A — 화면을 연 계정과 지금 계정이 다르다
test('[9-A] api(): after setActor every request (GET too) carries X-Sumbada-Actor; before it there is none; a later setActor does not change it', async () => {
  const realFetch = globalThis.fetch;
  try {
    const f = fakeFetch([{ status: 200, body: {} }, { status: 200, body: {} }, { status: 200, body: {} }, { status: 200, body: {} }]);
    globalThis.fetch = f;
    const { api, setActor, setCsrf } = await freshApi();
    setCsrf('tok');
    await api('/api/auth/me');
    assert.equal(f.calls[0].init.headers['X-Sumbada-Actor'], undefined, '화면을 연 계정을 알기 전에는 머리글이 없어요');
    setActor('u7');
    await api('/api/app/today');
    await api('/api/app/me', { method: 'PUT', body: { nickname: 'x' } });
    assert.equal(f.calls[1].init.headers['X-Sumbada-Actor'], 'u7', 'GET');
    assert.equal(f.calls[2].init.headers['X-Sumbada-Actor'], 'u7', 'PUT');
    setActor('u9'); // /me 를 다시 읽어 부른 것처럼: 화면을 연 계정으로 고정
    await api('/api/app/today');
    assert.equal(f.calls[3].init.headers['X-Sumbada-Actor'], 'u7');
  } finally { globalThis.fetch = realFetch; }
});

test('[9-A] api(): a 409 account_changed locks the whole screen once (sentence + [새로 고침]), the call still throws it, and later calls are refused without any request', async () => {
  const realFetch = globalThis.fetch;
  const realDoc = globalThis.document;
  try {
    const doc = fakeDoc();
    globalThis.document = doc;
    const f = fakeFetch([{ status: 409, body: { error: 'account_changed', message: '이 화면을 연 뒤 다른 계정으로 로그인됐어요. 화면을 새로 고쳐 주세요.' } }]);
    globalThis.fetch = f;
    const { api, setActor, isAccountLocked } = await freshApi();
    setActor('u1');
    assert.equal(isAccountLocked(), false);
    await assert.rejects(() => api('/api/app/matches/3/messages', { method: 'POST', body: { body: 'hi' } }), (e) => e.status === 409 && e.code === 'account_changed');
    const banners = doc.body.children.filter((c) => c.attrs['data-account-lock'] !== undefined);
    assert.equal(banners.length, 1, '안내는 한 번만');
    assert.ok(JSON.stringify(banners[0]).includes('이 화면을 연 뒤 다른 계정으로 로그인됐어요.'));
    assert.ok(JSON.stringify(banners[0]).includes('새로 고침'));
    assert.equal(f.calls.length, 1);
    assert.equal(isAccountLocked(), true);
    // 잠긴 뒤: 읽기든 쓰기든 요청을 보내지 않고 같은 오류로 거절한다 (3초·5초 읽기가 계속 두드리지 않고, 쓰기가 새 계정에게 가지 않는다)
    await assert.rejects(() => api('/api/app/pulse'), (e) => e.status === 409 && e.code === 'account_changed');
    await assert.rejects(() => api('/api/app/me', { method: 'PUT', body: {} }), (e) => e.code === 'account_changed');
    assert.equal(f.calls.length, 1, '잠긴 뒤에는 요청이 나가지 않아요');
    assert.equal(doc.body.children.filter((c) => c.attrs['data-account-lock'] !== undefined).length, 1, '다시 그리지 않아요');
  } finally { globalThis.fetch = realFetch; globalThis.document = realDoc; }
});

test('[9-A] the lock blocks clicks, submits and edits outside its own banner (text stays selectable), makes text fields read-only and buttons disabled, and goes inside an open dialog', async () => {
  const { lockForAccountChange } = await import('../public/assets/js/common/account-lock.js');
  const text = Object.assign(makeEl('textarea'), { readOnly: false, disabled: false });
  const nick = Object.assign(makeEl('input'), { type: 'text', readOnly: false, disabled: false });
  const check = Object.assign(makeEl('input'), { type: 'checkbox', readOnly: false, disabled: false });
  const btn = Object.assign(makeEl('button'), { disabled: false });
  const sel = Object.assign(makeEl('select'), { disabled: false });
  const dlg = makeEl('dialog');
  const doc = fakeDoc({ controls: [text, nick, check, btn, sel], dialogs: [dlg] });
  assert.equal(lockForAccountChange('문장입니다.', doc), true);
  assert.equal(lockForAccountChange('문장입니다.', doc), false, '두 번 그리지 않아요');
  assert.equal(text.readOnly, true);
  assert.equal(nick.readOnly, true);
  assert.equal(check.disabled, true);
  assert.equal(btn.disabled, true);
  assert.equal(sel.disabled, true);
  assert.equal(doc.body.children.length, 0, '열린 창이 있으면 안내는 그 안에 들어가요 (창 뒤에 깔리지 않게)');
  assert.equal(dlg.children.length, 1);
  assert.ok(JSON.stringify(dlg.children[0]).includes('문장입니다.'));
  const types = doc.listeners.filter((l) => l.capture === true).map((l) => l.type);
  for (const t of ['click', 'submit', 'beforeinput', 'change']) assert.ok(types.includes(t), `${t} 를 캡처 단계에서 막아요`);
  for (const t of ['click', 'submit', 'beforeinput', 'change']) {
    const outside = fakeEvent(t, false);
    doc.listeners.filter((l) => l.type === t).forEach((l) => l.fn(outside));
    assert.equal(outside.prevented && outside.stopped, true, `${t}: 안내 밖은 막아요`);
    const inside = fakeEvent(t, true);
    doc.listeners.filter((l) => l.type === t).forEach((l) => l.fn(inside));
    assert.equal(inside.prevented, false, `${t}: 안내 안([새로 고침])은 막지 않아요`);
  }
});

test('[9-A] when the dialog that holds the banner closes (Esc, [닫기]) the banner moves to the body instead of being removed with it', async () => {
  const { lockForAccountChange } = await import('../public/assets/js/common/account-lock.js');
  const dlg = makeEl('dialog');
  const dialogs = [dlg];
  const doc = fakeDoc({ dialogs });
  assert.equal(lockForAccountChange('문장입니다.', doc), true);
  assert.equal(dlg.children.length, 1);
  const banner = dlg.children[0];
  // 이 앱의 창은 닫히면 dlg.remove() 로 사라진다: 창 안에 넣은 안내도 같이 사라지지 않게, 닫힐 때 body 로 옮긴다
  const closers = dlg.listeners.close || [];
  assert.ok(closers.length >= 1, '창이 닫힐 때 안내를 옮기는 수신기가 있어요');
  dialogs.length = 0; // 닫힌 창은 열린 창 목록에서 빠진다
  closers.forEach((fn) => { dlg.children.length = 0; fn(); }); // 창이 지워지는 것처럼 안내를 창에서 떼고 수신기를 부른다
  assert.equal(doc.body.children.includes(banner), true, '안내는 body 에 다시 붙어요');
});

test('[9-A] without an open dialog the banner goes to the top of the body; with no document at all nothing throws', async () => {
  const { lockForAccountChange } = await import('../public/assets/js/common/account-lock.js');
  const doc = fakeDoc();
  assert.equal(lockForAccountChange('x', doc), true);
  assert.equal(doc.body.children.length, 1);
  assert.equal(doc.body.children[0].attrs.role, 'alert');
  assert.equal(lockForAccountChange('x', undefined), false);
});

test('[9-A] accountChanged is true only when a user came back and it is another one; isAccountChangedError reads the code', async () => {
  const { accountChanged, isAccountChangedError, ACCOUNT_CHANGED_MESSAGE } = await import('../public/shared/member-guard.js');
  assert.equal(accountChanged({ id: 3 }, { id: 4 }), true);
  assert.equal(accountChanged({ id: 3 }, { id: 3 }), false);
  assert.equal(accountChanged({ id: 3 }, null), false, '로그아웃된 것은 다른 계정이 아니에요');
  assert.equal(accountChanged(null, { id: 3 }), false);
  assert.equal(isAccountChangedError({ status: 409, code: 'account_changed' }), true);
  assert.equal(isAccountChangedError({ status: 409, code: 'data_restored' }), true, '백업으로 되돌려졌다는 거절도 같은 화면 잠금이에요');
  assert.equal(isAccountChangedError({ status: 400, code: 'data_restored' }), false);
  assert.equal(isAccountChangedError({ status: 409, code: 'profile_changed' }), false);
  assert.equal(isAccountChangedError(null), false);
  assert.equal(ACCOUNT_CHANGED_MESSAGE, '이 화면을 연 뒤 다른 계정으로 로그인됐어요. 화면을 새로 고쳐 주세요.');
});

test('[10-1][소스 확인] the member screens never build the account tag themselves: the only setActor call takes the server\'s r.actor', () => {
  const dir = 'public/assets/js';
  const list = (d) => readdirSync(join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(`${d}/${e.name}`) : e.name.endsWith('.js') ? [`${d}/${e.name}`] : []));
  const files = [...list(`${dir}/app`), ...list(`${dir}/auth`)];
  const calls = files.filter((f) => /\bsetActor\(/.test(read(f)));
  assert.deepEqual(calls, [`${dir}/app/main.js`]);
  for (const f of files) assert.ok(!/['"`]u['"`]\s*\+|\`u\$\{/.test(read(f)), `${f}: 'u' + 번호 로 계정 표시를 만들지 않아요`);
  assert.ok(read(`${dir}/app/main.js`).includes('setActor(r.actor)'));
});

test('[10-6] accountLockFor: the same number with another data mark locks as data_restored, another number as account_changed, the same mark or no actor in the answer passes, a logged-out answer is left alone', async () => {
  const { accountLockFor, ACCOUNT_CHANGED_MESSAGE, DATA_RESTORED_MESSAGE } = await import('../public/shared/member-guard.js');
  assert.equal(DATA_RESTORED_MESSAGE, '이 화면을 연 뒤 데이터가 백업으로 되돌려졌어요. 화면을 새로 고쳐 주세요.');
  const me = { id: 3 };
  assert.deepEqual(accountLockFor(me, { id: 3 }, 'u3.aaaa11112222', 'u3.bbbb33334444'), { code: 'data_restored', message: DATA_RESTORED_MESSAGE }, '번호는 같고 데이터 표시만 달라요');
  assert.deepEqual(accountLockFor(me, { id: 4 }, 'u3.aaaa11112222', 'u4.aaaa11112222'), { code: 'account_changed', message: ACCOUNT_CHANGED_MESSAGE });
  assert.deepEqual(accountLockFor(me, { id: 4 }, 'u3.aaaa11112222', 'u4.bbbb33334444'), { code: 'account_changed', message: ACCOUNT_CHANGED_MESSAGE }, '번호가 다르면 늘 계정 잠금');
  assert.equal(accountLockFor(me, { id: 3 }, 'u3.aaaa11112222', 'u3.aaaa11112222'), null, '같은 표시는 통과');
  assert.equal(accountLockFor(me, { id: 3 }, undefined, undefined), null, '응답에 actor 가 없으면 지금 동작 (번호만 본다)');
  assert.equal(accountLockFor(me, { id: 3 }, 'u3.aaaa11112222', undefined), null);
  assert.equal(accountLockFor(me, { id: 3 }, undefined, 'u3.aaaa11112222'), null, '열 때 표시를 몰랐으면 비교하지 않아요');
  assert.equal(accountLockFor(me, undefined, 'u3.aaaa11112222', undefined), null, '로그아웃돼 user 가 없으면 지금 동작 그대로');
  assert.equal(accountLockFor(me, null, 'u3.aaaa11112222', 'u9.zzzz'), null);
});

test('[10-6][소스 확인] app main.js: refreshMe keeps the mark taken at open, asks accountLockFor before touching app.me, and locks with the code and sentence it returns', () => {
  const src = read('public/assets/js/app/main.js');
  assert.match(src, /import \{[^}]*\baccountLockFor\b[^}]*\} from '..\/..\/..\/shared\/member-guard\.js'/);
  const boot = slice(src, '(async () => {', '})();');
  assert.ok(boot.includes('app.actor = r.actor'), '화면을 열 때 고정한 표시를 자기 변수로도 들고 있어요');
  const re = slice(src, 'export async function refreshMe()', '\nasync function route()');
  assert.ok(re.includes('accountLockFor(app.me, r.user, app.actor, r.actor)'));
  before(re, 'accountLockFor(', 'app.me = r.user', '덮어쓰기 전에 가려요');
  assert.match(re, /failAccountChanged\(lock\.message, lock\.code\)/);
  assert.ok(!re.includes('accountChanged(app.me'), '번호만 비교하던 옛 길이 남아 있지 않아요');
});

test('[10-5][소스 확인] no member screen compares the lock code letters itself (account_changed, data_restored) as a quoted string (comments are left out)', () => {
  const dir = 'public/assets/js';
  const list = (d) => readdirSync(join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(`${d}/${e.name}`) : e.name.endsWith('.js') ? [`${d}/${e.name}`] : []));
  const files = [...list(`${dir}/app`), ...list(`${dir}/auth`)];
  assert.ok(files.length > 10);
  for (const f of files) {
    const code = read(f).replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '')).join('\n');
    assert.ok(!/['"`](account_changed|data_restored)['"`]/.test(code), `${f}: 잠금 코드 글자를 직접 비교하지 않아요`);
  }
});

test('[10-2] logoutOutcome: success and 401 leave, the account lock (account_changed, data_restored) stays put, anything else stays on the screen with the failure sentence', async () => {
  const { logoutOutcome, LOGOUT_FAILED_MESSAGE } = await import('../public/shared/member-guard.js');
  assert.equal(LOGOUT_FAILED_MESSAGE, '로그아웃하지 못했어요. 연결을 확인하고 다시 눌러 주세요.');
  assert.equal(logoutOutcome(null), 'leave');
  assert.equal(logoutOutcome({ status: 401, code: 'unauthorized' }), 'leave', '이미 로그인이 풀려 있으면 로그아웃된 것이에요');
  assert.equal(logoutOutcome({ status: 409, code: 'account_changed' }), 'locked');
  assert.equal(logoutOutcome({ status: 409, code: 'data_restored' }), 'locked');
  assert.equal(logoutOutcome({ status: 0, code: 'network' }), 'stay', '네트워크 오류');
  assert.equal(logoutOutcome({ status: 500, code: 'error' }), 'stay');
  assert.equal(logoutOutcome({ status: 403, code: 'csrf' }), 'stay');
  assert.equal(logoutOutcome(new Error('boom')), 'stay');
});

test('[10-2][소스 확인] logout(): leaves for the front page only after success or 401; on any other failure it says so, frees both buttons and does not leave', () => {
  const src = read('public/assets/js/app/logout.js');
  assert.match(src, /import \{[^}]*\blogoutOutcome\b[^}]*\bLOGOUT_FAILED_MESSAGE\b[^}]*\} from '..\/..\/..\/shared\/member-guard\.js'|import \{[^}]*\bLOGOUT_FAILED_MESSAGE\b[^}]*\blogoutOutcome\b[^}]*\} from '..\/..\/..\/shared\/member-guard\.js'/);
  const fn = slice(src, 'export async function logout(', '\n}');
  assert.equal(fn.split("location.href = '/'").length - 1, 1, '이동은 한 곳뿐');
  const c = slice(fn, 'catch (err)', "location.href = '/'");
  assert.ok(c.includes('logoutOutcome(err)'));
  const stay = slice(c, "=== 'stay'", '\n    }');
  assert.ok(stay.includes('toast(LOGOUT_FAILED_MESSAGE') && stay.includes('gate.end()') && stay.includes('disabled = false') && stay.includes('return'), '실패하면 알리고 단추를 풀고 이동하지 않아요');
  assert.ok(c.includes("=== 'locked'") && c.indexOf("=== 'locked'") < c.indexOf("=== 'stay'") + 400, '화면 잠금은 잠금 안내만 남겨요');
  const lockBranch = slice(c, "=== 'locked'", '\n    }');
  assert.ok(lockBranch.includes('return') && !lockBranch.includes('toast('), '잠금 띠 위에 알림을 겹치지 않아요');
});

test('[9-A][소스 확인] app main.js: setActor(r.actor) right after the first /me, refreshMe locks when the id differs instead of replacing app.me, route() does not draw an error over the lock, [data-reload] reloads', () => {
  const src = read('public/assets/js/app/main.js');
  assert.match(src, /import \{[^}]*\bsetActor\b[^}]*\} from '..\/common\/api\.js'/);
  const boot = slice(src, '(async () => {', '})();');
  before(boot, "api('/api/auth/me')", 'setActor(r.actor)');
  before(boot, 'setActor(r.actor)', 'layout()');
  assert.equal(src.split('setActor(').length - 1, 1, '부르는 곳은 한 곳');
  const re = slice(src, 'export async function refreshMe()', '\nasync function route()');
  assert.ok(re.includes('accountLockFor(app.me, r.user'));
  before(re, 'accountLockFor(app.me, r.user', 'app.me = r.user', '다른 계정이면 app.me 를 덮기 전에 잠가요');
  assert.match(re, /failAccountChanged\(/);
  const route = slice(src, 'async function route()', '\nasync function pulse()');
  assert.match(src, /import \{[^}]*\bisAccountLocked\b[^}]*\} from '..\/common\/api\.js'/);
  before(route, 'if (isAccountLocked()) return;', 'views.enter()', '잠긴 뒤에는 화면을 비우거나 다시 그리지 않아요 (적던 글을 남겨 둬요: 뒤로 가기·결정 뒤 이동도 같은 길)');
  assert.ok(route.includes('isAccountChangedError(err)'), '잠금 안내 위에 오류 화면을 그리지 않아요 (두 코드 모두)');
  assert.match(src, /import \{[^}]*\bisAccountChangedError\b[^}]*\} from '..\/..\/..\/shared\/member-guard\.js'/);
  assert.ok(src.includes("closest('[data-reload]')") && src.includes('location.reload()'), '안내 안의 [새로 고침] 단추');
});

test('[9f-1][소스 확인] [로그아웃] of the side menu and of [마이페이지] go through one function (app/logout.js); no other file posts to /api/auth/logout', () => {
  const mod = read('public/assets/js/app/logout.js');
  assert.match(mod, /export (async )?function logout\(/);
  const main = read('public/assets/js/app/main.js');
  const me = page('me');
  assert.match(main, /import \{ logout \} from '.\/logout\.js'/);
  assert.match(me, /import \{ logout \} from '..\/logout\.js'/);
  const side = slice(main, "$('[data-logout]', root).addEventListener('click'", '\n  }');
  assert.ok(side.includes('logout()'), '옆 메뉴 단추가 그 함수를 불러요');
  const mine = slice(me, "'[data-logout-page]'", '\n  }');
  assert.ok(mine.includes('logout()'), '마이페이지 단추가 같은 함수를 불러요');
  const dir = 'public/assets/js/app';
  const files = [...readdirSync(join(root, dir)).filter((f) => f.endsWith('.js')).map((f) => `${dir}/${f}`), ...readdirSync(join(root, dir, 'pages')).map((f) => `${dir}/pages/${f}`)];
  const posting = files.filter((f) => read(f).includes('/api/auth/logout'));
  assert.deepEqual(posting, [`${dir}/logout.js`], '로그아웃 요청은 한 곳에만 있어요 (복사하지 않아요)');
  assert.ok(!/from '\.\/main\.js'|from '\.\.\/main\.js'/.test(mod), 'main.js 를 가져오지 않아요 (순환 가져오기 없음)');
});

test('[9f-2][소스 확인] logout(): locks every [로그아웃] button while the request runs so a second press goes nowhere (the outcome rules are in [10-2])', () => {
  const src = read('public/assets/js/app/logout.js');
  assert.match(src, /import \{[^}]*\bcreateInFlight\b[^}]*\} from '..\/..\/..\/shared\/edit-guard\.js'/);
  const fn = slice(src, 'export async function logout(', '\n}');
  before(fn, 'tryStart()', "api('/api/auth/logout'", '두 번 눌러도 한 번만 가요');
  assert.ok(src.includes('[data-logout], [data-logout-page]') && fn.includes('buttons().forEach') && fn.includes('disabled = true'), '요청 중에는 두 단추를 모두 잠가요');
  assert.ok(fn.includes("method: 'POST'"));
  assert.ok(!fn.includes('finally'), '실패해도 무조건 이동하지 않아요');
});

test('[9f-3][소스 확인] [마이페이지] has a [로그아웃] button outside the side menu, which phones hide', () => {
  const me = page('me');
  assert.ok(/<button[^>]*class="btn [^"]*"[^>]*data-logout-page[^>]*>[^<]*로그아웃/.test(me), '마이페이지에 로그아웃 단추 (기존 btn 클래스)');
  const tag = me.match(/<button[^>]*data-logout-page[^>]*>/)[0];
  assert.ok(!tag.includes('style='), '인라인 값 없이');
  // 맨 아래: 마지막 카드(section) 안에 있다
  assert.ok(me.lastIndexOf('data-logout-page') > me.lastIndexOf('data-blocks'), '차단·신고 카드 뒤, 맨 아래에 있어요');
  const css = read('public/assets/css/app.css');
  const small = css.slice(css.indexOf('@media (max-width: 760px)'));
  assert.ok(/\.app-side \{ display: none; \}/.test(small), '좁은 폭에서는 옆 메뉴가 숨겨져요');
  assert.ok(!/data-logout-page|\.app-main[^{]*\{[^}]*display: none/.test(small), '마이페이지 안의 단추는 숨기지 않아요');
  const main = read('public/assets/js/app/main.js');
  const aside = slice(main, '<aside class="app-side"', '</aside>');
  assert.ok(!aside.includes('data-logout-page') && !me.includes('app-side'), '단추는 .app-side 밖에 있어요');
});

test('[9-A][소스 확인] api.js: the header is added in one place for every request, the 409 account_changed is handled in api() (not per screen), and the lock module touches no document at import time', () => {
  const api = read('public/assets/js/common/api.js');
  assert.ok(api.includes("headers['X-Sumbada-Actor']"));
  assert.ok(api.includes("'account_changed'"));
  assert.ok(api.includes('export const setActor') || api.includes('export function setActor'));
  const lock = read('public/assets/js/common/account-lock.js');
  assert.ok(!/^(?:document|window)\./m.test(lock), '불러올 때 document 를 만지지 않아요');
  // 화면 파일 어디에서도 account_changed 를 따로 처리하지 않는다 (한 곳)
  for (const n of ['me', 'chat', 'today', 'candidates', 'matches', 'interview']) {
    const s = page(n);
    for (const line of s.split('\n')) assert.ok(!/lockForAccountChange|failAccountChanged/.test(line), `${n}.js 가 직접 잠그면 안 돼요: ${line.trim()}`);
  }
});

// ================================================================== 모양 B — 바뀐 칸만, 기준값과 함께
test('[9-B] profileBaseOf copies what the server gave, and buildProfileBody sends only the fields that changed, each with its base', async () => {
  const { profileBaseOf, buildProfileBody } = await import('../public/shared/pref-form.js');
  const user = { nickname: '바다', district: '해운대구', intro: '안녕하세요', idealType: '다정한 사람', keywords: ['러닝', '독서'] };
  const base = profileBaseOf(user);
  assert.deepEqual(base, { nickname: '바다', district: '해운대구', intro: '안녕하세요', idealType: '다정한 사람', keywords: ['러닝', '독서'] });
  base.keywords.push('x');
  assert.deepEqual(user.keywords, ['러닝', '독서'], '복사본이에요');
  const same = { nickname: ' 바다 ', district: '해운대구', intro: '안녕하세요 ', idealType: '다정한 사람', keywords: ['독서', '러닝'] };
  const none = buildProfileBody(same, profileBaseOf(user));
  assert.deepEqual(none, { ok: true, unchanged: true, body: {} }, '앞뒤 공백과 관심사 순서만 다르면 바뀐 것이 아니에요');
  const one = buildProfileBody({ ...same, intro: ' 새 소개 ' }, profileBaseOf(user));
  assert.equal(one.ok, true);
  assert.deepEqual(one.body, { intro: '새 소개', base: { intro: '안녕하세요' } }, '이상형·닉네임은 안 보내고, base 도 보낸 칸만');
  const two = buildProfileBody({ ...same, nickname: '새이름', keywords: ['러닝'] }, profileBaseOf(user));
  assert.deepEqual(two.body, { nickname: '새이름', keywords: ['러닝'], base: { nickname: '바다', keywords: ['러닝', '독서'] } });
  const dist = buildProfileBody({ ...same, district: '수영구' }, profileBaseOf(user));
  assert.deepEqual(dist.body, { district: '수영구', base: { district: '해운대구' } });
});

test('[9-B] buildProfileBody never sends the four recommend groups, and a missing base refuses to build a body', async () => {
  const { buildProfileBody, profileBaseOf } = await import('../public/shared/pref-form.js');
  const r = buildProfileBody({ nickname: 'a', district: 'b', intro: 'c', idealType: 'd', keywords: ['k'], traits: { ei: 'E' }, pref: { ageMin: 1, ageMax: 2 } }, profileBaseOf({}));
  for (const k of ['traits', 'values', 'lifestyle', 'pref']) assert.equal(k in r.body, false, k);
  const noBase = buildProfileBody({ nickname: 'a' }, null);
  assert.equal(noBase.ok, false);
  assert.ok(noBase.message.includes('새로 고'));
});

test('[9-B] buildPrefBody sends base for exactly the groups it sends, taken from the raw server values (not from the form state); nothing changed sends nothing', async () => {
  const { buildPrefBody, prefStateOf, clonePrefState, prefBaseOf } = await import('../public/shared/pref-form.js');
  const user = { traits: { ei: 'E', jp: 'J', ft: 'F', hs: 'S' }, values: { contact: 'often', date: 'calm' }, lifestyle: { drink: 'no', smoke: 'no' }, pref: { ageMin: 18, ageMax: 40 } };
  const rawBase = prefBaseOf(user);
  assert.deepEqual(rawBase, user);
  assert.notEqual(rawBase.traits, user.traits, '복사본이에요');
  const saved = prefStateOf(user);
  const form = clonePrefState(saved);
  const none = buildPrefBody(form, saved, { min: 20, max: 35 }, rawBase);
  assert.equal(none.unchanged, true);
  assert.deepEqual(none.body, {});
  const one = buildPrefBody({ ...form, lifestyle: { drink: 'often', smoke: 'no' } }, saved, { min: 20, max: 35 }, rawBase);
  assert.deepEqual(one.body, { lifestyle: { drink: 'often', smoke: 'no' }, base: { lifestyle: { drink: 'no', smoke: 'no' } } });
  const age = buildPrefBody({ ...form, ageMin: '22', ageMax: '30' }, saved, { min: 20, max: 35 }, rawBase);
  assert.deepEqual(age.body, { pref: { ageMin: 22, ageMax: 30 }, base: { pref: { ageMin: 18, ageMax: 40 } } });
  const many = buildPrefBody({ ...form, traits: { ...form.traits, ei: 'I' }, lifestyle: { drink: 'often', smoke: 'no' } }, saved, null, rawBase);
  assert.deepEqual(Object.keys(many.body.base).sort(), ['lifestyle', 'traits']);
  // 기준 원본을 안 넘겨도 (예전 호출) 저장된 값에서 만든다
  const derived = buildPrefBody({ ...form, lifestyle: { drink: 'often', smoke: 'no' } }, saved, null);
  assert.deepEqual(derived.body.base, { lifestyle: { drink: 'no', smoke: 'no' } });
  // 저장된 값이 없으면 (처음 보내기) base 를 붙이지 않는다
  assert.equal('base' in buildPrefBody({ traits: user.traits, values: user.values, lifestyle: user.lifestyle, ageMin: '20', ageMax: '30' }).body, false);
});

test('[9-B] patternChanged compares the weekly times by meaning: order, empty days and repeated slots do not count', async () => {
  const { normalizePattern, patternChanged } = await import('../public/shared/member-guard.js');
  assert.equal(patternChanged({}, {}), false);
  assert.equal(patternChanged({ mon: [] }, {}), false, '칸을 켰다 끄면 빈 날이 남지만 같은 시간표예요');
  assert.equal(patternChanged({ mon: ['lunch', 'evening'] }, { mon: ['evening', 'lunch'] }), false);
  assert.equal(patternChanged({ mon: ['lunch', 'lunch'] }, { mon: ['lunch'] }), false);
  assert.equal(patternChanged({ mon: ['lunch'] }, {}), true);
  assert.equal(patternChanged({ mon: ['lunch'] }, { tue: ['lunch'] }), true);
  assert.equal(patternChanged(undefined, null), false);
  assert.deepEqual(normalizePattern({ sun: ['evening', 'lunch'], mon: [], xyz: ['lunch'] }), { sun: ['evening', 'lunch'] }, '모르는 날은 버려요');
});

test('[9-B] confirmDoneMessage names the result the server returned (confirmed vs. waiting for the other side), never a result it did not give', async () => {
  const { confirmDoneMessage } = await import('../public/shared/member-guard.js');
  assert.equal(confirmDoneMessage({ status: 'confirmed' }), '약속을 확정했어요.');
  assert.equal(confirmDoneMessage({ status: 'proposed' }), '내 확정을 남겼어요. 상대도 확정하면 약속이 잡혀요.');
  assert.equal(confirmDoneMessage(undefined), '확정 요청을 보냈어요.');
});

test('[9-C] keepsEntry is true for a refusal that must not clear what the member was typing (409 and 404), false for the account lock, validation and network errors; keepNoteHtml escapes the server sentence', async () => {
  const { keepsEntry, keepNoteHtml, KEEP_TEXT_NOTE } = await import('../public/shared/member-guard.js');
  assert.equal(keepsEntry({ status: 409, code: 'profile_changed' }), true);
  assert.equal(keepsEntry({ status: 404, code: 'not_found' }), true);
  assert.equal(keepsEntry({ status: 409, code: 'account_changed' }), false, '그 화면은 통째로 잠겨요');
  assert.equal(keepsEntry({ status: 400, code: 'invalid_pref' }), false);
  assert.equal(keepsEntry({ status: 0, code: 'network' }), false);
  assert.equal(keepsEntry(null), false);
  assert.equal(KEEP_TEXT_NOTE, '적은 내용은 복사해 둘 수 있어요.');
  const html = keepNoteHtml('그 사이 <b>바뀌었어요</b>.');
  assert.ok(html.includes('&lt;b&gt;'), '서버 문장은 이스케이프해요');
  assert.ok(html.includes(KEEP_TEXT_NOTE));
  assert.ok(html.includes('data-keep-note') && html.includes('data-reload') && html.includes('새로 고침'));
  assert.ok(keepNoteHtml('x', { attr: 'data-resync', label: '지금 내용 보기' }).includes('data-resync'));
});

// ---------------------------------------------------------------- 마이페이지 화면 코드
test('[9-B][소스 확인] me.js: [프로필 저장] sends only the changed fields with their base (from buildProfileBody), moves screen and base to the response, and keeps the typing on 409/404', () => {
  const src = read('public/assets/js/app/pages/me.js');
  assert.ok(/import \{[^}]*profileBaseOf[^}]*buildProfileBody[^}]*\} from '..\/..\/..\/..\/shared\/pref-form\.js'|import \{[^}]*buildProfileBody[^}]*profileBaseOf[^}]*\} from '..\/..\/..\/..\/shared\/pref-form\.js'/.test(src));
  assert.ok(src.includes('let profileBase = profileBaseOf(u)'), '서버가 준 값이 기준');
  const sub = slice(src, "$('[data-profile]', main).addEventListener('submit'", "$('#photo-file'");
  before(sub, 'buildProfileBody(', 'tryStart()');
  assert.match(sub, /if \(built\.unchanged\)/);
  assert.match(sub, /method: 'PUT', body: built\.body/);
  assert.ok(!/nickname: f\.nickname\.value/.test(sub), '칸을 통째로 보내던 옛 본문이 남았어요');
  before(sub, 'tryStart()', 'applyProfileLock()', '요청 전에 모든 칸을 잠가요');
  assert.ok(sub.includes('profileBase = profileBaseOf(r.user)'), '성공하면 기준을 응답으로 옮겨요');
  assert.ok(sub.includes('showProfile(r.user)') || sub.includes('fillProfile(r.user)'), '화면의 칸도 서버 값으로 맞춰요');
  const c = slice(sub, 'catch (err)', 'finally');
  assert.ok(c.includes("err.code === 'profile_changed'"), '닉네임이 이미 있다(nickname_taken, 409)는 고쳐서 다시 보내면 되므로 잠그지 않고, 내 정보가 바뀌었다(profile_changed)만 잠가요');
  assert.ok(!c.includes('keepsEntry('));
  assert.ok(c.includes('keepNoteHtml('), '적던 글을 둔 채 폼 안에 안내를 남겨요');
  assert.ok(c.includes('profileLocked = true'));
  assert.ok(!c.includes('.innerHTML =') && !c.includes('navigate('), '거절됐을 때 칸을 다시 그리거나 이동하지 않아요');
  assert.match(sub, /finally \{[^}]*profileGate\.end\(\)/);
  const lock = slice(src, 'const applyProfileLock', '\n  };');
  assert.ok(lock.includes('readOnly') && lock.includes('disabled'), '글 칸은 읽기 전용(복사 가능), 나머지는 잠금');
  assert.ok(lock.includes('profileGate.busy') && lock.includes('profileLocked'));
  assert.ok(lock.includes('select') && lock.includes('button'), '지역 선택과 관심사 단추도 잠가요 (관심사 단추는 폼 안의 button)');
  // 키워드 단추는 잠긴 동안 눌려도 바뀌지 않는다
  const kw = slice(src, "$('[data-kw]', main).addEventListener('click'", '// 추천 조건');
  assert.ok(kw.includes('profileGate.busy') && kw.includes('profileLocked'));
});

test('[9-B][소스 확인] me.js: [추천 조건 저장] sends base from the raw server values, moves saved/base to the response, redraws the chips from it, and keeps the typing on 409 profile_changed', () => {
  const src = read('public/assets/js/app/pages/me.js');
  assert.ok(src.includes('let prefBase = prefBaseOf(u)'));
  const h = slice(src, "$('[data-pref]', main)?.addEventListener('submit'", 'const profileGate');
  assert.match(h, /buildPrefBody\([^)]*, saved, bounds, prefBase\)/);
  assert.ok(h.includes('prefBase = prefBaseOf(r.user)'));
  assert.ok(h.includes('saved = prefStateOf(r.user)'));
  assert.ok(h.includes('syncPrefChips()'), '저장 응답의 서버 값에 맞춰 선택 단추 표시(is-on·aria-pressed)까지 다시 맞춰요');
  const sync = slice(src, 'const syncPrefChips', '\n  };');
  assert.ok(sync.includes('is-on') && sync.includes('aria-pressed') && sync.includes('prefState['));
  const c = slice(h, 'catch (err)', 'finally');
  assert.ok(c.includes("err.code === 'profile_changed'"));
  assert.ok(c.includes('keepNoteHtml(') && c.includes('lockPref('));
  assert.ok(!c.includes('innerHTML ='));
  // 잠금은 글 칸(나이)은 읽기 전용, 나머지는 막는다
  const lock = slice(src, 'const applyPrefLock', '\n  };');
  assert.ok(lock.includes('readOnly'));
});

test('[9-D][소스 확인] me.js: [해제] takes the member number and name at the press, before the confirm window (the row can change while it is open)', () => {
  const src = read('public/assets/js/app/pages/me.js');
  const ub = slice(src, "const unblockGate = createInFlight();", '\n}\n');
  before(ub, 'const targetId = b.dataset.unblock', 'confirmDialog(');
  before(ub, 'const targetName = b.dataset.name', 'confirmDialog(');
  assert.ok(!/after confirm/.test(ub));
  const afterConfirm = ub.slice(ub.indexOf('confirmDialog('));
  assert.ok(!afterConfirm.includes('b.dataset'), '확인창 뒤에는 단추의 값을 다시 읽지 않아요');
  assert.ok(afterConfirm.includes('/api/app/blocks/${targetId}'));
});

// ---------------------------------------------------------------- 대화방
test('[9-B][소스 확인] chat.js: the saved times are the base (raw server value), [가능 시간 저장] sends { pattern, base } only when the times changed, and availability_changed keeps the chosen grid locked with a note until [서버의 지금 시간표 보기] is pressed', () => {
  const src = page('chat');
  assert.ok(src.includes('let savedPattern = data.myPattern || {}'));
  assert.ok(src.includes('patternChanged('));
  const avail = slice(src, "t.closest('[data-save-avail]')", "t.closest('[data-avail-reload]')");
  assert.match(avail, /if \(!patternChanged\(pattern, savedPattern\)\)/, '바뀐 것이 없으면 보내지 않아요');
  before(avail, 'patternChanged(', 'planGate.tryStart()');
  assert.match(avail, /body: \{ pattern, base: savedPattern \}/);
  assert.ok(avail.includes('savedPattern = r.availability'));
  assert.ok(avail.includes("err.code === 'availability_changed'"));
  assert.ok(avail.includes('showAvailNote('), '고르던 격자를 덮지 않고 안내를 남겨요');
  assert.ok(!avail.includes('reloadAvailability'), '거절 직후 서버 값으로 덮지 않아요 (사용자가 [서버의 지금 시간표 보기] 를 눌러야 읽어요)');
  const reload = slice(src, 'async function reloadAvailability()', '\n  }\n');
  assert.ok(reload.includes("api('/api/app/me')"));
  assert.ok(reload.includes('savedPattern =') && reload.includes('pattern ='));
  assert.ok(reload.includes('drawAvail()'));
  const press = slice(src, "t.closest('[data-avail-reload]')", "t.closest('[data-coord]')");
  assert.ok(press.includes('planGate.tryStart()') && press.includes('await reloadAvailability()'));
  before(press, 'await reloadAvailability()', 'availNoteMsg = null', '읽는 데 성공한 뒤에만 잠금을 풀어요');
  const lock = slice(src, 'function lockPlan()', '\n  }\n');
  assert.ok(lock.includes('availNoteMsg') && lock.includes('[data-slot]') && lock.includes('[data-save-avail]') && lock.includes('[data-coord]'), '안내가 있는 동안 격자·저장·조율 단추를 잠가요');
  assert.ok(src.includes("attr: 'data-avail-reload'") && src.includes('서버의 지금 시간표 보기'));
  assert.ok(src.includes('planStale = true'), '다시 읽지 못하면 잠가요');
});

test('[9-B][소스 확인] chat.js: [바다에게 약속 잡아 달라기] saves the times only when they changed (with base), and on availability_changed it does not coordinate, keeps the chosen grid locked and says so (no automatic re-read)', () => {
  const src = page('chat');
  const coord = slice(src, "t.closest('[data-coord]')", "t.closest('[data-confirm]')");
  assert.match(coord, /if \(patternChanged\(pattern, savedPattern\)\) \{[\s\S]*body: \{ pattern, base: savedPattern \}[\s\S]*savedPattern = [^;]*availability/);
  before(coord, 'patternChanged(', "/coordinate`", '저장은 조율보다 먼저, 바뀌었을 때만');
  const c = slice(coord, 'catch (err)', 'finally');
  assert.ok(c.includes("err.code === 'availability_changed'"));
  before(c, "err.code === 'availability_changed'", 'isConflictError(err)', '시간표 거절은 일반 409 처리보다 먼저 가려요');
  assert.ok(c.includes('showAvailNote(') && !c.includes('reloadAvailability'), '조율은 하지 않고 고르던 격자를 남긴 채 안내해요');
  // 시간표 거절은 거기서 끝난다: 일반 알림·약속 다시 읽기를 겹쳐 하지 않는다
  const branch = slice(c, "err.code === 'availability_changed'", 'toast(err.message');
  assert.ok(branch.includes('return;') && !branch.includes('refreshOrLock('));
  assert.ok(c.includes('조율은 하지 않았어요'));
});

test('[9-C][소스 확인] chat.js: while a message is being sent the input is read-only and restored afterwards; the report window locks every field while sending and, on 404/409, stays open locked with the note; feedback 409/404 keeps what was typed', () => {
  const src = page('chat');
  const send = slice(src, "$('[data-send]', main).addEventListener('submit'", "main.addEventListener('click'");
  before(send, 'sendGate.tryStart()', 'input.readOnly = true');
  assert.match(send, /finally \{[^}]*input\.readOnly = false/);
  const rep = slice(src, "dlg.querySelector('[data-rep]').addEventListener('submit'", "dlg.addEventListener('close'");
  assert.ok(rep.includes('f.reason.disabled') && rep.includes('f.detail.readOnly'));
  assert.ok(rep.includes('keepsEntry(err)') && rep.includes('keepNoteHtml('));
  assert.match(rep, /finally \{[^}]*reportGate\.end\(\)/);
  const fb = slice(src, "main.addEventListener('submit'", 'function report()');
  assert.ok(fb.includes('keepsEntry(err)'));
  assert.ok(fb.includes('feedbackKept = true'));
  assert.ok(fb.includes('keepNoteHtml('));
  const lock = slice(src, 'function lockPlan()', '\n  }\n');
  assert.ok(lock.includes('feedbackKept') && lock.includes("name === 'comment'") && lock.includes('readOnly'));
  const poll = slice(src, 'const timer = setInterval(', 'ctx.setCleanup(() => clearInterval(timer))');
  assert.ok(poll.includes('!feedbackKept'), '잠가 둔 피드백 칸을 3초 읽기가 다시 그리지 않아요');
  // 피드백은 폼을 그릴 때의 약속 번호를 쓴다
  assert.ok(src.includes('data-appt="${appt.id}"'));
  assert.ok(fb.includes('f.dataset.appt'));
});

test('[9-D][소스 확인] chat.js: [차단] takes the member number at the press, before the confirm window', () => {
  const src = page('chat');
  const blk = slice(src, "if (t.closest('[data-block]'))", '\n  });');
  before(blk, 'const targetId = partner.id', 'confirmDialog(');
  assert.ok(blk.slice(blk.indexOf('confirmDialog(')).includes('targetId }'));
  assert.ok(!blk.slice(blk.indexOf('confirmDialog(')).includes('targetId: partner.id'));
});

test('[9-E][소스 확인] chat.js: the confirm sentence comes from what the server returned (confirmDoneMessage), not from the press', () => {
  const src = page('chat');
  const conf = slice(src, "t.closest('[data-confirm]')", "t.closest('[data-met]')");
  assert.ok(conf.includes('confirmDoneMessage(appt)'));
  assert.ok(!conf.includes("toast('약속을 확정했어요.'"));
});

// ---------------------------------------------------------------- 인터뷰
test('[9-B][소스 확인] interview.js: 409 interview_already_done keeps the typed draft (locked, selectable) with the server sentence and a [오늘의 추천으로 가기] button; it leaves only when the member presses it', () => {
  const src = page('interview');
  const accept = slice(src, "form.addEventListener('submit'", 'box.scrollIntoView');
  const c = slice(accept, 'catch (err)', 'finally');
  assert.ok(c.includes("err.code === 'interview_already_done'"));
  before(c, "err.code === 'interview_already_done'", 'keepsEntry(err)', '이미 마친 인터뷰는 일반 409 처리보다 먼저');
  const done = slice(c, "err.code === 'interview_already_done'", 'keepsEntry(err)');
  assert.ok(done.includes('draftKept = true') && done.includes('keepNoteHtml('), '적던 초안을 둔 채 폼을 잠그고 안내를 남겨요');
  assert.ok(done.includes("attr: 'data-go-today'"), '[오늘의 추천으로 가기] 단추');
  assert.ok(!done.includes('navigate(') && !done.includes('refreshMe(') && !done.includes('syncOrLock()'), '알아서 떠나거나 다시 읽지 않아요');
  // 떠나는 것은 단추를 눌렀을 때만: 내 정보를 다시 읽은 뒤 오늘의 추천으로
  const go = slice(src, "closest('[data-go-today]')", '\n  });');
  assert.ok(go.includes('ctx.refreshMe()'), 'app.me 의 interviewDone 이 옛 값이라 오늘의 추천에 옛 안내가 뜨지 않게 먼저 다시 읽어요');
  before(go, 'ctx.refreshMe()', "ctx.navigate('/app/today'");
  const keep = slice(c, 'keepsEntry(err)');
  assert.ok(keep.includes('keepNoteHtml(') && keep.includes('draftKept'), '고치던 초안을 서버 초안으로 덮지 않고 잠가 둬요');
  assert.ok(!keep.includes('syncOrLock()'), '알아서 다시 읽지 않아요 (사용자가 단추로 읽어요)');
  assert.ok(accept.includes('lockDraft(true)'), '요청 중에는 초안 칸을 잠가요');
});

test('[9-C][소스 확인] interview.js: a text answer refused with a 409 other than interview_step_changed is kept in the log as an unsent note after the screen is re-read (a different question must not take the old text, but nothing is lost)', () => {
  const src = page('interview');
  const ans = slice(src, 'async function answer(', '\n  function drawDraft');
  const c = slice(ans, 'catch (err)', '\n    }\n  }');
  assert.match(c, /isConflictError\(err\)[\s\S]*syncOrLock\(\)[\s\S]*unsentNote\(value\)/);
  assert.ok(src.includes('function unsentNote('));
  assert.ok(slice(src, 'function unsentNote(', '\n  }\n').includes('esc('));
});

// ---------------------------------------------------------------- 후보·오늘의 추천
test('[9-B][소스 확인] candidates.js: already_interested sets the heart to sent and then re-reads the list from the server so the remaining count is right', () => {
  const src = page('candidates');
  const heart = slice(src, "const heart = ev.target.closest('[data-heart]')", '\n  });');
  const a = slice(heart, "err.code === 'already_interested'", '} else if (isConflictError(err))');
  assert.ok(a.includes('markSent(heart)'));
  assert.ok(a.includes('await load()'));
  before(a, 'markSent(heart)', 'await load()');
});

test('[9-E][소스 확인] today.js: [하루 넘기기] only says the day was passed; the result cards do not promise tomorrow\'s pick', () => {
  const src = page('today');
  assert.ok(src.includes("toast('하루를 넘겼어요.', 'ok')"));
  assert.ok(!src.includes('새 추천이 도착했어요'));
  const card = slice(src, 'function resultHtml(', '\n  }\n');
  assert.ok(!card.includes('내일 또 새로운 분을 소개할게요') && !card.includes('내일 다시 만나요'), '아직 모르는 결과를 말하지 않아요');
  assert.ok(card.includes('매칭됐어요!') && card.includes('수락했어요') && card.includes('패스했어요'));
});

test('[9-E][소스 확인] member app: every success sentence in toast( / result cards is listed in the table of this round (a new one fails here until it is checked against what the code knows at that moment)', () => {
  // 훑기 표와 같은 목록: 파일 → toast 성공 문장(앞 12자) 개수. 새 성공 문장이 생기면 이 숫자를 보고 표를 다시 본다.
  const table = { 'app/main.js': 1, 'app/pages/candidates.js': 1, 'app/pages/chat.js': 5, 'app/pages/interview.js': 1, 'app/pages/me.js': 3, 'app/pages/today.js': 1, 'auth/signup.js': 1 };
  for (const [rel, expected] of Object.entries(table)) {
    const src = read(`public/assets/js/${rel}`);
    const n = [...src.matchAll(/toast\([^;\n]*'(?:ok)'/g)].length;
    assert.equal(n, expected, `${rel}: 'ok' 알림이 ${n}곳이에요 (표에는 ${expected})`);
  }
});

// ---------------------------------------------------------------- 로그인·가입 (모양 C)
test('[9-C][소스 확인] login.js: while a login request is in flight the phone and password fields are read-only too, and they are freed (text kept) when it fails', () => {
  const src = read('public/assets/js/auth/login.js');
  before(src, 'gate.tryStart()', 'form.phone.readOnly = true');
  assert.ok(src.includes('form.pw.readOnly = true'));
  assert.match(src, /catch \(e\) \{[\s\S]*form\.phone\.readOnly = false[\s\S]*form\.pw\.readOnly = false[\s\S]*gate\.end\(\)/);
});

test('[9-C][소스 확인] signup.js: the password step locks both password fields and [이전] while the signup request is in flight, and only frees them when it did not succeed', () => {
  const src = read('public/assets/js/auth/signup.js');
  const pw = slice(src, 'function stepPassword()', 'function render()');
  assert.ok(pw.includes('setBusy(form, true)'), '다른 단계와 같은 잠금 함수를 써요');
  assert.match(pw, /finally \{ if \(!signedUp\) setBusy\(form, false\); \}/);
  assert.ok(!pw.includes('btn.disabled'), '제출 단추만 잠그던 옛 방식이 남았어요');
});

// ================================================================== 9차-b
test('[10-3][소스 확인] interview.js: a screen-lock 409 on an answer does not redraw the input (picked options and typed text stay as they were, text stays selectable)', () => {
  const src = page('interview');
  const ans = slice(src, 'async function answer(', '\n  function drawDraft');
  const pre = slice(ans, 'async function answer(', 'try {');
  assert.ok(pre.includes('readOnly = true'), '요청 중 글 칸은 읽기 전용 (선택·복사 가능)');
  assert.ok(!/querySelectorAll\('button,input'\)\.forEach\(\(x\) => \{ x\.disabled = true/.test(ans), '글 칸을 disabled 로 잠그지 않아요 (복사할 수 없어짐)');
  const c = slice(ans, 'catch (err)', '\n    }\n  }');
  const at = c.indexOf('isAccountChangedError(err)');
  assert.ok(at >= 0);
  const branch = c.slice(at, c.indexOf('\n', at));
  assert.ok(/return;/.test(branch), '잠금이면 거기서 끝나요');
  for (const bad of ['drawInput(', 'refillText(', 'innerHTML', 'toast(', 'unsentNote(']) assert.ok(!branch.includes(bad), `잠금 가지에서 ${bad} 를 하지 않아요`);
  assert.ok(!src.includes('function refillText('), '쓰지 않게 된 다시 채우기 길을 없앴어요');
});

test('[10-4] keepNoteHtml(keep:false) leaves out the "적은 내용" sentence; the default still has it', async () => {
  const { keepNoteHtml, KEEP_TEXT_NOTE } = await import('../public/shared/member-guard.js');
  assert.ok(keepNoteHtml('문장').includes(KEEP_TEXT_NOTE));
  const plain = keepNoteHtml('문장', { attr: 'data-resync', label: '읽기', keep: false });
  assert.ok(!plain.includes(KEEP_TEXT_NOTE) && plain.includes('문장') && plain.includes('data-resync') && plain.includes('읽기'));
});

test('[10-4][소스 확인] interview.js: interview_step_changed shows the note and the [서버의 지금 내용 보기] button even when the answer was empty (no text to copy)', () => {
  const src = page('interview');
  const un = slice(src, 'function unsentNote(', '\n  }\n');
  assert.ok(!/if \(!text\) return;/.test(un), '빈 답이어도 그대로 나가지 않아요');
  assert.ok(un.includes('extraHtml') && un.includes('text ?'), '글이 있을 때만 \'보내지 못한 답\' 줄을 그려요');
  const ans = slice(src, 'async function answer(', '\n  function drawDraft');
  const step = slice(ans, "err.code === 'interview_step_changed'", 'isConflictError(err)');
  assert.ok(step.includes('keep:'), '복사할 글이 없으면 \'적은 내용\' 문장을 빼요');
});

test('[9b-1][소스 확인] interview.js: every answer carries the key of the question on screen (taken when the answer is pressed), and 409 interview_step_changed keeps the unsent answer without re-reading by itself', () => {
  const src = page('interview');
  const ans = slice(src, 'async function answer(', '\n  function drawDraft');
  before(ans, 'const stepKey = state.step.key', "api('/api/app/interview'", '화면의 질문 열쇠는 요청 전에 잡아요');
  assert.match(ans, /body: \{ answer: value, step: stepKey \}/);
  const c = slice(ans, 'catch (err)', '\n    }\n  }');
  assert.ok(c.includes("err.code === 'interview_step_changed'"));
  before(c, "err.code === 'interview_step_changed'", 'isConflictError(err)', '질문이 바뀐 거절은 일반 409 처리보다 먼저');
  const step = slice(c, "err.code === 'interview_step_changed'", 'isConflictError(err)');
  assert.ok(step.includes('unsentNote(value'), '보내지 못한 답을 글로 남겨요');
  assert.ok(step.includes('data-resync'), '서버 내용은 사용자가 단추를 눌러야 읽어요');
  assert.ok(!step.includes('syncOrLock()'), '알아서 다시 읽지 않아요');
});

test('[9b-2][소스 확인] member screens: in every catch that toasts, redraws or navigates (not only the ones that branch on isConflictError) the account-lock check comes first, and its own branch only returns (no redraw, no refill, no second sentence)', () => {
  const sites = [
    ['today', 'async function decide(', '\n  main.addEventListener'],
    ['candidates', "const heart = ev.target.closest('[data-heart]')", '\n  });'],
    ['chat', "t.closest('[data-coord]')", "t.closest('[data-met]')"],
    ['chat', "t.closest('[data-met]')", 'const star = '],
    ['chat', "main.addEventListener('submit'", 'function report()'],
    ['interview', 'async function answer(', '\n  function drawDraft'],
    ['interview', "form.addEventListener('submit'", 'box.scrollIntoView'],
    // 9차-c: isConflictError 로 갈라지지 않는 쓰기·읽기 catch 도 같은 줄로 잠금 안내만 남긴다
    ['chat', "t.closest('[data-save-avail]')", "t.closest('[data-avail-reload]')"],
    ['chat', "t.closest('[data-avail-reload]')", "t.closest('[data-coord]')"],
    ['chat', "$('[data-send]', main).addEventListener('submit'", "main.addEventListener('click'"],
    ['chat', "if (t.closest('[data-block]'))", "main.addEventListener('submit'"],
    ['chat', "dlg.querySelector('[data-rep]').addEventListener('submit'", "dlg.addEventListener('close'"],
    ['today', "const advBtn = ev.target.closest('[data-advance]')", '\n  });'],
    ['me', "$('[data-pref]', main)?.addEventListener('submit'", "$('[data-profile]', main)"],
    ['me', "$('[data-profile]', main).addEventListener('submit'", 'const photoGate'],
    ['me', "$('#photo-file', main).addEventListener('change'", 'const unblockGate'],
    ['me', 'const unblockGate = createInFlight();', '\n}\n'],
    ['interview', 'async function retryDraft(', '\n  // 초안 폼의 안내에서'],
  ];
  for (const [name, from, to] of sites) {
    const src = page(name);
    assert.ok(/import \{[^}]*isAccountChangedError[^}]*\} from '..\/..\/..\/..\/shared\/member-guard\.js'/.test(src), `${name}.js 가 isAccountChangedError 를 가져와요`);
    const part = slice(src, from, to);
    // 자리 안의 catch (err) 를 모두 본다 (처음 것만 보지 않는다)
    const catches = part.split('catch (err)').slice(1);
    assert.ok(catches.length >= 1, `${name}: ${from} 에 catch 가 있어요`);
    for (const c of catches) {
      const guard = c.indexOf('isAccountChangedError(err)');
      assert.ok(guard >= 0, `${name}: ${from} 의 catch 에 계정 잠금 확인이 있어요`);
      for (const word of ['toast(', 'isConflictError(', 'keepsEntry(', 'drawPlan(', 'drawInput(', 'drawAvail(', 'refillText(', 'unsentNote(', 'navigate(', 'syncOrLock(', 'refreshOrLock(', 'prefMessage(', 'lockPref(', 'showAvailNote(', 'keepNoteHtml(']) {
        const at = c.indexOf(word);
        if (at >= 0) assert.ok(guard < at, `${name}: ${word} 보다 앞에서 계정 잠금을 가려야 해요`);
      }
      // 잠금 가지 자신은 돌아가기만 한다: 같은 줄 안에서 다시 그리거나 칸을 채우거나 비우지 않는다
      const line = c.slice(guard, c.indexOf('\n', guard));
      assert.ok(/return/.test(line), `${name}: 잠금 가지가 같은 줄에서 돌아가요`);
      for (const bad of ['draw', 'innerHTML', 'refill', '.value', 'insertAdjacent', 'toast(']) assert.ok(!line.includes(bad), `${name}: 잠금 가지에서 ${bad} 를 하지 않아요 (${line.trim()})`);
    }
  }
});
