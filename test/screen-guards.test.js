// 화면 코드(브라우저 전용, 시험 환경 없음)의 소스 확인 시험: 늦게 온 응답 버리기, 저장 중 편집 보호, 뒤로 가기 확인
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
const count = (text, needle) => text.split(needle).length - 1;
const before = (text, first, second, msg) => {
  const a = text.indexOf(first);
  const b = text.indexOf(second);
  assert.ok(a >= 0, `못 찾음: ${first}`);
  assert.ok(b >= 0, `못 찾음: ${second}`);
  assert.ok(a < b, msg || `${first} 가 ${second} 보다 앞에 있어야 해요`);
};

// ------------------------------------------------------------------ [8] 가입 인증의 늦은 응답
test('[소스 확인] signup: both code requests and both verifications drop a response whose address changed meanwhile', () => {
  const src = read('public/assets/js/auth/signup.js');
  assert.ok(src.includes("from '../../../shared/edit-guard.js'") && src.includes('isStaleResponse'));
  const phone = slice(src, 'function stepPhone()', 'function stepInfo()');
  const email = slice(src, 'function stepEmail()', 'function stepPassword()');
  // 응답을 쓰기 전에 주소·단계를 보는지는 처리기마다 따로 아래 '[5] signup' 시험이 확인한다 (첫 indexOf 만 보면 다른 처리기의 검사 하나로 통과해 버린다).
  const verify = slice(email, "$('[data-verify]', root).addEventListener", '\n}\n');
  // 요청을 보낼 때의 주소를 지역 변수에 잡아 둔다
  assert.match(email, /const requested = /);
  assert.match(verify, /const target = state\.email/);
});

test('[소스 확인] signup: the get-code and confirm buttons are disabled while a request is in flight (phone and email steps)', () => {
  const src = read('public/assets/js/auth/signup.js');
  const phone = slice(src, 'function stepPhone()', 'function stepInfo()');
  const email = slice(src, 'function stepEmail()', 'function stepPassword()');
  assert.match(src, /function setBusy\(/);
  assert.ok(count(phone, 'setBusy(form, true)') >= 2, '휴대폰: 요청과 확인 모두 버튼을 잠가야 해요');
  assert.ok(count(email, 'setBusy(form, true)') >= 2, '이메일: 요청과 확인 모두 버튼을 잠가야 해요');
  assert.ok(count(phone, 'setBusy(form, false)') >= 2 && count(email, 'setBusy(form, false)') >= 2, '끝나면 다시 풀어야 해요');
});

// ------------------------------------------------------------------ [12] 저장을 기다리는 동안의 편집
for (const page of ['content', 'design', 'menus']) {
  test(`${page}: save button is locked while saving; an edit made meanwhile keeps the screen and the unsaved marker; the new updatedAt is kept`, () => {
    const src = read(`public/assets/js/admin/pages/${page}.js`);
    assert.ok(src.includes("from '../../../../shared/edit-guard.js'"));
    assert.ok(src.includes('createEditCounter') && src.includes('saveOutcome('));
    assert.ok(src.includes('edits.bump()'), '편집 횟수를 세야 해요');
    const save = page === 'content' ? slice(src, 'async function save()', '\n  main.addEventListener') : slice(src, "closest('[data-save]'))", 'catch (err)');
    assert.match(save, /saving/, '진행 중 표시가 있어야 해요');
    assert.match(save, /\[data-save\][^\n]*\.disabled = true|setSaving\(true\)/, '저장 버튼을 잠가야 해요');
    // 새 updatedAt 은 편집이 끼었어도 받는다 (saveOutcome 확인보다 앞)
    before(save, 'data.draft.updatedAt = r.updatedAt', 'saveOutcome(');
    // 화면을 다시 그리거나 표시를 끄는 일은 편집이 없었을 때만
    assert.match(save, /if \(outcome\.redraw\)|if \(!outcome\.editedWhileSaving\)/);
    before(save, 'saveOutcome(', 'setDirty(false)');
    if (page === 'content') {
      before(save, 'outcome.redraw', 'doc = structuredClone(r.doc)');
      before(save, 'outcome.redraw', 'drawForm()');
    }
  });
}

test('content: Ctrl+S goes through save(), which refuses a second save while one is pending', () => {
  const src = read('public/assets/js/admin/pages/content.js');
  const save = slice(src, 'async function save()', '\n  main.addEventListener');
  before(save, 'if (saving', 'await api(');
  assert.match(src, /ev\.key === 's'\)[^\n]*save\(\)/);
});

test('[소스 확인] design and menus: every edit goes through one function that counts it', () => {
  for (const page of ['design', 'menus']) {
    const src = read(`public/assets/js/admin/pages/${page}.js`);
    // ctx.setDirty(true) 는 편집을 세는 함수 안에만 있다
    assert.equal(count(src, 'ctx.setDirty(true)'), 1, `${page}: ctx.setDirty(true) 를 직접 부르는 곳이 남았어요`);
    assert.match(src, /edits\.bump\(\);\s*ctx\.setDirty\(true\)/);
  }
});

// ------------------------------------------------------------------ 관찰: 브라우저 뒤로·앞으로도 이동 확인
test('[소스 확인] admin main: browser back/forward asks the same leave question as the menu; cancel restores the address and keeps the unsaved marker', () => {
  const src = read('public/assets/js/admin/main.js');
  assert.ok(src.includes("from '../../../shared/edit-guard.js'") && src.includes('canLeave'));
  const pop = slice(src, "window.addEventListener('popstate'", "window.addEventListener('beforeunload'");
  assert.ok(pop.includes('canLeave('), 'popstate 가 이동 확인을 거쳐야 해요');
  assert.ok(pop.includes('history.pushState('), '취소하면 원래 주소로 되돌려야 해요');
  before(pop, 'canLeave(', 'adm.dirty = false', '저장 안 한 변경 표시를 확인 전에 지우면 안 돼요');
  before(pop, 'canLeave(', 'route()');
  // 메뉴 이동(navigate)과 같은 문구·같은 판단 함수를 쓴다
  const nav = slice(src, 'export function navigate(', 'async function route()');
  assert.ok(nav.includes('canLeave('));
  assert.equal(count(src, '저장하지 않은 변경이 있어요. 이동할까요?'), 1, '문구는 한 곳에서만 정해야 해요');
  // 현재 주소를 기억해 둔다 (취소할 때 되돌릴 곳)
  assert.match(src, /currentUrl = /);
});

// ------------------------------------------------------------------ 고침 5차-c [3] 떠난 화면의 늦은 저장 응답
test('[3] admin main: every screen gets a setDirty bound to its own view number, raised synchronously at the top of route() before the page module is loaded', () => {
  const src = read('public/assets/js/admin/main.js');
  assert.ok(src.includes('createViewTracker'), 'edit-guard 의 createViewTracker 를 써야 해요');
  const route = slice(src, 'async function route()', '\nfunction changePasswordScreen');
  before(route, 'views.enter()', 'await import(', '번호는 화면 모듈을 불러오기 전에 올려야 해요');
  assert.match(route, /views\.scoped\(/, 'setDirty 는 그 화면 번호에 묶여야 해요');
  assert.match(route, /isActive:/, '화면이 지금 보이는지 묻는 길도 줘야 해요');
  assert.doesNotMatch(route, /setDirty: \(v\) => \{ adm\.dirty = v; \}/, '번호 없이 adm.dirty 를 바로 바꾸는 setDirty 가 남았어요');
});

test('[3][소스 확인] content: after the save response, a screen that was left neither redraws nor touches the form', () => {
  const src = read('public/assets/js/admin/pages/content.js');
  const save = slice(src, 'async function save()', '\n  main.addEventListener');
  assert.ok(save.includes('ctx.isActive()'), '저장 응답 뒤 지금 보이는 화면인지 봐야 해요');
  before(save, 'ctx.isActive()', 'drawForm()');
  before(save, 'ctx.isActive()', 'doc = structuredClone(r.doc)');
});

// ------------------------------------------------------------------ 고침 5차-c [2] 요청 취소 뒤 옛 문서
test('[2] content: the first open and [요청 취소] fill data, doc and selection through one function', () => {
  const src = read('public/assets/js/admin/pages/content.js');
  assert.match(src, /function adopt\(/, '받은 응답으로 상태를 채우는 함수가 있어야 해요');
  const adopt = slice(src, 'function adopt(', '\n  }\n');
  assert.ok(adopt.includes('doc = structuredClone('), 'adopt 가 편집 문서(doc)를 새로 채워야 해요');
  assert.ok(adopt.includes('data = '), 'adopt 가 data 를 채워야 해요');
  assert.ok(adopt.includes('selected'), 'adopt 가 고른 섹션도 정해야 해요');
  const cancel = slice(src, "closest('[data-cancel]')", 'const up = ');
  assert.ok(cancel.includes('adopt(await api('), '요청 취소 뒤 받은 응답을 adopt 로 채워야 해요');
  assert.ok(!/data = await api\(/.test(cancel), '취소 뒤 data 만 바꾸는 코드가 남았어요');
  before(cancel, 'adopt(', 'drawForm()');
  // 처음 열 때도 같은 함수
  const head = slice(src, 'export async function render(ctx)', 'main.innerHTML');
  assert.ok(head.includes('adopt(await api('), '처음 열 때도 adopt 를 써야 해요');
});

// ------------------------------------------------------------------ 고침 5차-c [4] 가입 화면
test('[4][소스 확인] signup: while a code request is in flight the back and next buttons are locked too', () => {
  const src = read('public/assets/js/auth/signup.js');
  const busy = slice(src, 'function setBusy(', '\n}\n');
  assert.ok(busy.includes('[data-back]') && busy.includes('[data-next]'), 'setBusy 가 [이전]·[다음]도 잠가야 해요');
});

// 처리기 네 개(휴대폰 받기·휴대폰 확인·이메일 받기·이메일 확인) 각각의 안에서 따로 본다.
// 한 처리기의 검사 하나를 지우면 그 처리기의 시험이 실패해야 하므로, 파일 전체에서 첫 indexOf 나 개수만 세지 않는다.
const signupHandlers = () => {
  const src = read('public/assets/js/auth/signup.js');
  const phone = slice(src, 'function stepPhone()', 'function stepInfo()');
  const email = slice(src, 'function stepEmail()', 'function stepPassword()');
  return [
    { name: '휴대폰 인증번호 받기', body: slice(phone, "$('[data-send]', root).addEventListener", "form.addEventListener('submit'"), addr: 'form.phone.value.trim()', writes: ["$('[data-code-area]'", "$('[data-demo]'"] },
    { name: '휴대폰 인증 확인', body: slice(phone, "form.addEventListener('submit'", '\n}\n'), addr: 'form.phone.value.trim()', writes: ['state.phoneToken =', 'state.step = 2', 'render()'] },
    { name: '이메일 인증번호 받기', body: slice(email, "$('[data-send]', root).addEventListener", "$('[data-verify]', root).addEventListener"), addr: 'form.email.value.trim()', writes: ["$('[data-code-area]'", "$('[data-demo]'"] },
    // 이메일 확인은 다른 단계로 넘어간 뒤에도 인증 결과(토큰)만은 기억하므로, 단계 검사는 토큰 저장 뒤·화면 갱신 앞에 있다.
    { name: '이메일 인증 확인', body: slice(email, "$('[data-verify]', root).addEventListener", '\n}\n'), addr: 'form.email.value.trim()', writes: ['state.emailToken ='], screen: ["toast('이메일 인증을 마쳤어요.'", 'render()'] },
  ];
};

test('[5] signup: each of the four handlers keeps the step captured before the request', () => {
  for (const h of signupHandlers()) {
    const api = h.body.indexOf('await api(');
    assert.ok(api >= 0, `${h.name}: 요청이 있어야 해요`);
    const head = h.body.slice(0, api);
    assert.match(head, /const step = state\.step/, `${h.name}: 요청을 보내기 전에 지금 단계를 잡아 둬야 해요`);
    assert.ok(head.includes('setBusy(form, true)'), `${h.name}: 요청 전에 버튼을 잠가야 해요`);
  }
});

test('[5] signup: in each handler, after the response, the address check and the step check come before the screen or state is touched (and again in the error path)', () => {
  for (const h of signupHandlers()) {
    const api = h.body.indexOf('await api(');
    const afterApi = h.body.slice(api);
    const c = afterApi.indexOf('} catch');
    assert.ok(c > 0, `${h.name}: catch 가 있어야 해요`);
    const ok = afterApi.slice(0, c);
    const fail = afterApi.slice(c);
    const idx = (text, needle) => text.indexOf(needle);
    // 주소 검사: 이 처리기 안에서, 상태·화면을 쓰는 첫 줄보다 앞
    assert.ok(idx(ok, 'isStaleResponse(') >= 0, `${h.name}: 응답 뒤 주소 검사가 없어요`);
    assert.ok(ok.includes(h.addr), `${h.name}: 지금 주소(${h.addr})와 비교해야 해요`);
    const firstWrite = Math.min(...h.writes.map((w) => (idx(ok, w) >= 0 ? idx(ok, w) : Infinity)));
    assert.ok(firstWrite < Infinity, `${h.name}: 응답을 쓰는 줄을 못 찾음`);
    assert.ok(idx(ok, 'isStaleResponse(') < firstWrite, `${h.name}: 주소 검사가 응답을 쓰는 줄보다 앞에 있어야 해요`);
    // 단계 검사: 이 처리기 안에서, 화면을 바꾸는 첫 줄보다 앞
    assert.ok(idx(ok, 'stepChanged(') >= 0, `${h.name}: 응답 뒤 단계 검사가 없어요`);
    const screens = h.screen || h.writes;
    const firstScreen = Math.min(...screens.map((w) => (idx(ok, w) >= 0 ? idx(ok, w) : Infinity)));
    assert.ok(firstScreen < Infinity, `${h.name}: 화면을 바꾸는 줄을 못 찾음`);
    assert.ok(idx(ok, 'stepChanged(') < firstScreen, `${h.name}: 단계 검사가 화면 갱신보다 앞에 있어야 해요`);
    // 오류 처리에서도 같은 두 검사를 한다 (떠난 단계에 오류 글이 찍히지 않게)
    assert.ok(fail.includes('isStaleResponse(') && fail.includes('stepChanged('), `${h.name}: 오류 처리에서도 주소·단계를 봐야 해요`);
    assert.ok(fail.includes('setBusy(form, false)'), `${h.name}: 끝나면 버튼을 풀어야 해요`);
  }
});

test('[4][소스 확인] signup: stepChanged is defined once from the step the page was on', () => {
  const src = read('public/assets/js/auth/signup.js');
  assert.match(src, /const stepChanged = \(step\) => isStaleResponse\(step, state\.step\)/, '단계가 바뀌었는지 보는 함수가 있어야 해요');
});

// ------------------------------------------------------------------ 고침 5차-d [1][2] 게시글 편집창
const POSTS = 'public/assets/js/admin/pages/posts.js';
const postsParts = () => {
  const src = read(POSTS);
  const editor = slice(src, 'async function openEditor(', '\n  main.addEventListener');
  const submit = slice(editor, "form.addEventListener('submit'", "form.addEventListener('click'");
  const click = slice(editor, "form.addEventListener('click'", '\n  }\n');
  return { src, editor, submit, click };
};

test('[1] posts: uses the shared guards (in-flight gate, unsaved-request message, leave question), one gate for the whole page', () => {
  const { src, editor } = postsParts();
  assert.ok(src.includes("from '../../../../shared/edit-guard.js'"));
  for (const name of ['createInFlight', 'unsavedRequestMessage', 'canLeave']) assert.ok(src.includes(name), `${name} 를 써야 해요`);
  assert.ok(!editor.includes('createInFlight()'), '잠금은 편집창마다가 아니라 화면 하나에 하나예요 (아래 [6b-10] 시험)');
});

test('[1] posts: request / approve / publish-now / restore / delete all run under the same gate', () => {
  const { click } = postsParts();
  before(click, 'gate.tryStart()', 'await api(', '요청을 보내기 전에 잠가야 해요');
  assert.match(click, /finally \{[^}]*gate\.end\(\)/);
  for (const marker of ['/request`', '/approve`', '/restore`', '{ method: \'DELETE\' }']) assert.ok(click.includes(marker), `${marker} 처리가 있어야 해요`);
  // 서버 상태를 바꾼 뒤에는 새로 그린다 (요청 중에는 다른 글을 열 수 없으니 그리는 글은 늘 요청을 보낸 글이다: 잠금이 보장한다)
  assert.ok(click.includes('reopen()'));
});

test('[1] posts: typing and a cover picked from the media dialog raise the unsaved marker, and a locked form has no way to type at all', () => {
  const { editor, click } = postsParts();
  assert.match(editor, /form\.addEventListener\('input', \(\) => setDirty\(true\)\)/, '입력할 때마다 표시를 켜야 해요');
  // 코드로 채우는 대표 이미지도 편집이다 (input 이벤트가 안 일어난다)
  const pick = slice(click, "closest('[data-pick]')", 'catch (err)');
  assert.ok(pick.includes('setDirty(true)'));
  assert.ok(editor.includes('data-dirty'), '저장하지 않은 변경 표시가 있어야 해요');
});

test('[2] posts: [승인 요청] and [바로 게시] with unsaved changes send nothing and say save first', () => {
  const { click } = postsParts();
  before(click, 'unsavedRequestMessage(', 'gate.tryStart()', '확인은 요청을 시작하기 전에 해야 해요');
  before(click, 'unsavedRequestMessage(', 'await api(');
  // 두 버튼 모두 이 확인을 거친다 (조건이 바로 그 두 버튼이고, 조건 안에서 확인한다)
  const cond = "if (t.closest('[data-request], [data-selfpub]')) {";
  assert.ok(click.includes(cond), '[승인 요청]·[바로 게시] 둘 다 확인해야 해요');
  before(click, cond, 'unsavedRequestMessage(');
  assert.ok(click.indexOf('unsavedRequestMessage(') - click.indexOf(cond) < 120, '확인이 그 조건 안에 있어야 해요');
  // 안내만 띄우고 끝낸다 (입력은 그대로 둔다 = 새로 그리지 않는다)
  const block = slice(click, 'unsavedRequestMessage(', 'gate.tryStart()');
  assert.match(block, /return/);
  assert.ok(!block.includes('openEditor(') && !block.includes('reopen('));
});

// ------------------------------------------------------------------ 고침 5차-d [3][4] 화면 번호에 묶기
test('[3][소스 확인] admin main: setCleanup is bound to the screen number (a left screen\'s late cleanup is run at once, not stored)', () => {
  const src = read('public/assets/js/admin/main.js');
  const route = slice(src, 'async function route()', '\nfunction changePasswordScreen');
  assert.match(route, /views\.scopedCleanup\(viewId,/, 'setCleanup 은 그 화면 번호에 묶여야 해요');
  assert.doesNotMatch(route, /setCleanup: \(fn\) => \{ adm\.cleanup = fn; \}/, '번호 없이 adm.cleanup 을 바로 바꾸는 setCleanup 이 남았어요');
});

test('[4][소스 확인] admin main: ctx.navigate is bound to the screen number (a left screen\'s late navigate is ignored); the menu\'s own navigate is not wrapped', () => {
  const src = read('public/assets/js/admin/main.js');
  const route = slice(src, 'async function route()', '\nfunction changePasswordScreen');
  assert.match(route, /navigate: views\.scoped\(viewId, navigate\)/);
  assert.doesNotMatch(route, /main, adm, navigate,/, '번호 없는 navigate 를 그대로 넘기고 있어요');
  // 메뉴 클릭·뒤로 가기는 지금 화면 번호와 상관없이 이동해야 한다
  assert.match(src, /ev\.preventDefault\(\);\n  navigate\(a\.getAttribute\('href'\)\);/);
});

// ------------------------------------------------------------------ 고침 6차-b [1] 가입 인증: 입력칸 잠금 · 보이는 값과 비교 · 넘어가기 전 확인
const SIGNUP = 'public/assets/js/auth/signup.js';

test('[6b-1][소스 확인] signup: while a request is in flight the number, address and code fields are read-only too (not disabled, so the code field can still take focus)', () => {
  const busy = slice(read(SIGNUP), 'function setBusy(', '\n}\n');
  assert.ok(busy.includes("$$('input', form)") && busy.includes('readOnly = on'), 'setBusy 가 입력칸도 잠가야 해요');
});

test('[6b-1] signup: after a response, the requested address is compared with what the field shows now, never with state', () => {
  for (const h of signupHandlers()) {
    const field = h.addr.includes('phone') ? 'phone' : 'email';
    const shown = new RegExp(`isStaleResponse\\((requested|target), form\\.${field}\\.value\\.trim\\(\\)\\)`, 'g');
    assert.ok((h.body.match(shown) || []).length >= 2, `${h.name}: 응답 뒤(성공·오류 둘 다) 입력칸에 보이는 값과 비교해야 해요`);
    assert.ok(!/isStaleResponse\((requested|target), state\./.test(h.body), `${h.name}: state 의 값과 비교하면 안 돼요`);
  }
});

test('[6b-1] signup: [확인] on the phone step and on the email step refuse an address other than the one the code was sent to, before locking or sending', () => {
  const hs = signupHandlers();
  for (const [h, kind, field] of [[hs[1], 'phone', 'phone'], [hs[3], 'emailCode', 'email']]) {
    const call = `unverifiedAddressMessage('${kind}', form.${field}.value, state.${field})`;
    assert.ok(h.body.includes(call), `${h.name}: ${call} 가 있어야 해요`);
    before(h.body, call, 'setBusy(form, true)', `${h.name}: 잠그고 보내기 전에 확인해야 해요`);
    before(h.body, call, 'await api(');
    const after = h.body.slice(h.body.indexOf(call), h.body.indexOf(call) + 200);
    assert.match(after, /return showErr\(/, `${h.name}: 다르면 안내만 하고 보내지 않아야 해요`);
  }
});

test('[6b-1][소스 확인] signup: [다음] on the email step, once an address is verified, refuses a field that shows another address (same wording method as the phone step)', () => {
  const email = slice(read(SIGNUP), 'function stepEmail()', 'function stepPassword()');
  const next = slice(email, "$('[data-next]', root).addEventListener", "$('[data-send]', root).addEventListener");
  assert.ok(next.includes("unverifiedAddressMessage('email', form.email.value, state.email)"));
  assert.ok(next.includes('state.emailToken'), '인증을 마친 주소가 있을 때만 확인해야 해요 (건너뛰기는 그대로)');
  before(next, 'unverifiedAddressMessage(', 'state.step = 4', '다음 단계로 가기 전에 확인해야 해요');
  assert.ok(!next.includes('form.email.value.trim() !== state.email'), '문구를 손으로 쓰지 말고 같은 함수를 써야 해요');
});

// ------------------------------------------------------------------ 고침 6차-c [12] 이메일은 선택 항목: 인증 뒤에 칸을 비우면 이메일 없이 넘어간다
test('[6c-12] signup: the email is optional on the server, and on the email step a verified address whose field was emptied is dropped (token and address) and the step goes on without an email', () => {
  // 서버: 이메일 토큰이 없으면 이메일 없이 가입된다
  assert.match(read('server/services/users.js'), /input\.emailToken \? peekToken\(db, input\.emailToken, 'email', now\) : null/);
  const email = slice(read(SIGNUP), 'function stepEmail()', 'function stepPassword()');
  const next = slice(email, "$('[data-next]', root).addEventListener", "$('[data-send]', root).addEventListener");
  const cleared = slice(next, 'isBlankAddress(form.email.value)', 'unverifiedAddressMessage(');
  assert.ok(cleared.includes("state.emailToken = ''") && cleared.includes("state.email = ''"), '인증 토큰과 주소를 비워야 해요');
  before(next, 'isBlankAddress(form.email.value)', 'unverifiedAddressMessage(', '비운 경우를 인증 주소 확인보다 먼저 가려야 해요');
  assert.match(read(SIGNUP), /import \{[^}]*isBlankAddress[^}]*\} from '..\/..\/..\/shared\/edit-guard\.js'/);
  before(next, "state.emailToken = ''", 'state.step = 4');
  assert.ok(!cleared.includes('showErr'), '비웠을 때는 막지 않아요');
  // 가입 요청에는 토큰이 비면 보내지 않는다
  assert.ok(read(SIGNUP).includes('emailToken: state.emailToken || undefined'));
});

// ------------------------------------------------------------------ 고침 6차-c [1] 되돌리기·충돌 뒤 다시 그리기도 저장 안 한 변경을 지키지 않고는 하지 않는다
test('[6c-1] posts: [이 내용으로 되돌리기] with unsaved changes sends nothing and says save first, like [승인 요청] and [바로 게시]', () => {
  const { click } = postsParts();
  const cond = "if (t.closest('[data-rev]')) {";
  assert.ok(click.includes(cond), '되돌리기도 저장 안 한 변경을 확인해야 해요');
  const at = click.indexOf(cond);
  const block = click.slice(at, click.indexOf('gate.tryStart()', at));
  assert.ok(block.includes('unsavedRestoreMessage(dirty)'));
  assert.match(block, /toast\(msg[^\n]*\n?[^\n]*return;/, '안내만 띄우고 끝내야 해요');
  assert.ok(!block.includes('reopen(') && !block.includes('openEditor('), '안내만 하고 새로 그리지 않아요 (입력은 그대로)');
  before(click, cond, 'gate.tryStart()', '확인은 요청을 시작하기 전에 해야 해요');
  assert.ok(postsParts().src.includes('unsavedRestoreMessage'));
  assert.match(postsParts().src, /import \{[^}]*unsavedRestoreMessage[^}]*\} from '..\/..\/..\/..\/shared\/edit-guard\.js'/);
});

test('[6c-1] posts: a changed post or request (409) does not redraw the editor over unsaved changes', () => {
  // (8차: 409 를 코드 목록(post_changed·request_changed)이 아니라 상태 코드로 판단하고, 그 뒤의 일을 afterConflict 한 곳에 모았다. 저장 안 한 변경이 있으면 다시 그리지 않는 것은 그대로다.)
  const { src, click } = postsParts();
  const catchBlock = slice(click, 'catch (err) {', 'finally {');
  assert.ok(/!isAccountChanged\(err\) && \(wrote \|\| isConflictError\(err\) \|\| err\.code === 'publisher_required'\)\) await afterConflict\(\)/.test(catchBlock), '409 (그리고 그 사이 게시돼 403 publisher_required 가 된 글) 뒤의 길은 afterConflict 한 곳이에요 (고침 8차-b)');
  const after = slice(src, 'const afterConflict = async () =>', '\n    };\n');
  assert.ok(after.indexOf('if (dirty)') >= 0 && after.indexOf('if (dirty)') < after.indexOf('await reopen()'), '저장 안 한 변경이 있으면 새로 그리지 않아야 해요 (삭제 확인 뒤 409 가 입력을 지우던 길)');
  assert.ok(after.slice(after.indexOf('if (dirty)'), after.indexOf('else await reopen()')).includes('onStale('), '그리지 않는 대신 잠그고 알려요');
});

test('[6c-1] posts: the only ways to redraw the editor are the three known ones (open a post, redraw after a request, redraw after a conflict), each guarded', () => {
  const { src, editor } = postsParts();
  // 편집창을 그리는 함수는 한 곳에서만 불린다: open()(글 열기 — 목록 클릭·[새 글]은 canLeave 확인, 처음 화면은 변경 없음), reopen(요청·저장 성공 뒤, 충돌 뒤)
  assert.equal(count(src, 'openEditor('), 4, '편집창을 그리는 길이 늘면 이 시험을 고치기 전에 저장 안 한 변경을 지키는지 확인해야 해요');
  assert.ok(src.includes('const reopen = () => rereadAfterWrite(() => openEditor(id), onStale)'));
  assert.ok(src.includes('await openEditor(startId)'));
  assert.ok(src.includes('await openEditor(openId)'), '처음 화면의 글 열기 (요청 잠금 안, 변경 없음)');
  // 저장 성공 뒤 다시 그리기: 요청 내내 입력칸이 잠겨 있어 고치던 내용이 있을 수 없다
  assert.ok(editor.includes('applyLock();'));
  // 요청 뒤 다시 그리기가 있는 단추: 승인 요청·바로 게시·되돌리기는 위에서 확인하고, 승인은 잠긴(승인 대기) 글에만 있다
  assert.ok(editor.includes("p.status === 'pending' && adm.can('posts.publish') ? '<button class=\"btn btn-primary btn-sm\" type=\"button\" data-approve>"));
});

// ------------------------------------------------------------------ 고침 6차-b [11][9][10] 게시글 편집창: 길을 없앤다
const postsSrc = () => read('public/assets/js/admin/pages/posts.js');

test('[6b-11] posts: a post that cannot be saved (pending / published for non-approvers) is drawn with every input already locked', () => {
  const src = postsSrc();
  const draw = slice(src, 'box.innerHTML = `<form class="card" data-post>', '</form>`;');
  const tag = (name) => { const m = draw.match(new RegExp(`<(?:select|input|textarea)[^>]*name="${name}"[^>]*>`)); assert.ok(m, `${name} 칸을 못 찾음`); return m[0]; };
  for (const name of ['title', 'body', 'coverImage']) assert.ok(tag(name).includes('${ro}'), `${name}: 잠긴 글이면 읽기 전용으로 그려야 해요`);
  for (const name of ['category', 'pinned']) assert.ok(tag(name).includes('${off}'), `${name}: 잠긴 글이면 사용 못 하게 그려야 해요`);
  assert.ok(/<button[^>]*data-pick[^>]*\$\{off\}/.test(draw), '[고르기] 버튼도 잠가야 해요');
  assert.match(src, /const ro = locked \? ' readonly data-locked' : ''/);
  assert.match(src, /const off = locked \? ' disabled data-locked' : ''/);
});

test('[6b-9] posts: while a request is pending every field and button of the editor is locked, and the fields locked from the start stay locked afterwards', () => {
  const src = postsSrc();
  const lock = slice(src, 'function applyLock()', '\n  }\n');
  for (const el of ['button', 'input', 'select', 'textarea']) assert.ok(lock.includes(`[data-post] ${el}`), `${el} 도 잠가야 해요`);
  assert.ok(lock.includes('gate.busy') && lock.includes("hasAttribute('data-locked')"));
  assert.ok(lock.includes('readOnly') && lock.includes('disabled'), '글자 칸은 읽기 전용, 나머지는 사용 못 하게');
  assert.ok(lock.includes("$('[data-new]', main)"), '[새 글] 도 잠가야 해요');
});

test('[6b-9] posts: the branches for "edited while saving" and the editor numbering are gone because no edit can happen while a request is pending', () => {
  const src = postsSrc();
  for (const gone of ['createEditCounter', 'saveOutcome', 'canDraw', 'sentEdits', 'refreshParts', 'drawnAsNew', 'edits.', 'markEdited', 'createViewTracker', 'editors.', 'openSeq', 'pageDirty']) {
    assert.ok(!src.includes(gone), `${gone} 는 닿지 않는 길이라 없어야 해요`);
  }
});

test('[6b-9] posts: [저장] swaps the base hash and post id from the response, then simply redraws the editor from the server while still holding the gate', () => {
  const src = postsSrc();
  const submit = slice(src, "form.addEventListener('submit'", "form.addEventListener('click'");
  before(submit, 'gate.tryStart()', 'await api(');
  before(submit, 'p = r.post', 'await loadList', '기준값 교체가 목록 새로고침보다 먼저여야 해요');
  before(submit, 'id = r.post.id', 'await loadList');
  before(submit, 'setDirty(false)', 'await reopen()');
  before(submit, 'await reopen()', 'finally', '다시 그리는 동안에도 잠금이 이어져야 해요');
  assert.match(submit, /finally \{[^}]*gate\.end\(\)/);
  assert.ok(!/form\.(title|body|category|coverImage|pinned)\.value\s*=(?!=)/.test(submit));
});

test('[6b-9] posts: request, approve, publish-now, restore and delete run under the one page gate, and a changed post or request redraws the editor', () => {
  const src = postsSrc();
  const click = slice(src, "form.addEventListener('click'", '\n  }\n');
  before(click, 'gate.tryStart()', 'await api(');
  assert.match(click, /finally \{[^}]*gate\.end\(\)/);
  assert.ok(click.includes('isConflictError(err)') && click.includes('await afterConflict()'), '승인 때 요청이 바뀐 409(request_changed)도 새로 그려야 해요 (저장 안 한 변경이 없을 때)');
  assert.ok(slice(src, 'const afterConflict = async () =>', '\n    };\n').includes('await reopen()'));
});

test('[6b-10] posts: the gate and the unsaved marker belong to the page (one of each), and opening a post takes the same gate', () => {
  const src = postsSrc();
  const open = slice(src, 'async function openEditor(', '\n  async function open(');
  assert.ok(!open.includes('createInFlight('), '편집창마다 잠금을 새로 만들면 안 돼요');
  const gateAt = src.indexOf('const gate = createInFlight()');
  assert.ok(gateAt >= 0 && gateAt < src.indexOf('async function openEditor('), '잠금은 화면 전체에 하나여야 해요');
  assert.match(src, /let dirty = false/);
  const opener = slice(src, 'async function open(', '\n  }\n');
  before(opener, 'gate.tryStart()', 'await openEditor(');
  before(opener, 'applyLock()', 'await openEditor(');
  assert.match(opener, /finally \{[^}]*gate\.end\(\)/);
});

test('[6b-10] posts: clicking another post or [새 글] does nothing while a request is pending, and with unsaved changes asks the same question as leaving the screen first', () => {
  const src = postsSrc();
  const handler = slice(src, "main.addEventListener('click'", '\n  });\n');
  before(handler, 'gate.busy', 'canLeave(', '요청 중인지 먼저 봐야 해요 (진행 중에는 묻지 않고 무시)');
  assert.ok(handler.includes('canLeave(dirty, ctx.confirmLeave)'));
  assert.match(handler, /if \(!canLeave\(dirty, ctx\.confirmLeave\)\) return;/, '취소하면 그대로 둬야 해요');
  before(handler, 'canLeave(', 'open(');
  assert.ok(!handler.includes('openEditor('), '잠금을 거치는 open() 으로만 열어야 해요');
  assert.ok(src.includes("from '../../../../shared/edit-guard.js'") && /import \{[^}]*canLeave[^}]*\} from '..\/..\/..\/..\/shared\/edit-guard\.js'/.test(src));
  // 첫 화면에서 주소의 글을 여는 것도 같은 잠금 안에서 (고침 7차 (다): 아래 [7-다] 시험)
  assert.ok(src.includes('await firstLoad()'));
  assert.ok(!/if \(openId\) open\(openId\)/.test(src), '잠금 밖에서 글을 여는 길이 남았어요');
});

test('[6b-10] admin main: the screen context hands over the same leave question that the menu and the back button use', () => {
  const main = read('public/assets/js/admin/main.js');
  const ctx = slice(main, 'await mod.render({', '});');
  assert.match(ctx, /\bconfirmLeave,/);
});

test('[6b-9] posts: every redraw after a request is awaited, so the fields stay locked until the editor has been drawn again', () => {
  const src = postsSrc();
  const click = slice(src, "form.addEventListener('click'", '\n  }\n');
  const all = count(click, 'reopen()');
  assert.ok(all >= 4, '승인 요청·승인·바로 게시·되돌리기 뒤에 다시 그려야 해요');
  assert.equal(count(click, 'await reopen()'), all, '다시 그리는 것을 기다려야 잠금이 그릴 때까지 이어져요');
  // 오류(409) 뒤의 다시 그리기는 afterConflict 안에 있고, 부르는 쪽이 기다린다 (8차)
  assert.ok(click.includes('await afterConflict()') && !/[^t] afterConflict\(\)/.test(click.replace(/await afterConflict\(\)/g, '')), 'afterConflict 는 기다려야 해요');
});

// ------------------------------------------------------------------ 고침 7차 (나) 바꾸기는 성공했는데 다시 읽기가 실패하면 화면을 풀지 않는다
test('[7-나] posts: a re-read that fails after a successful change locks the editor (stale lock) and says so; a successful redraw lifts the lock', () => {
  const src = postsSrc();
  const imp = slice(src, "import { createInFlight", "from '../../../../shared/edit-guard.js'");
  for (const name of ['createStaleLock', 'rereadAfterWrite', 'STALE_MESSAGE']) assert.ok(imp.includes(name), `${name} 를 가져와야 해요`);
  assert.ok(src.includes('createStaleLock()'));
  const lock = slice(src, 'function applyLock()', '\n  }\n');
  assert.ok(lock.includes('stale.stale'), '화면이 옛 내용이면 편집창의 칸·버튼을 잠가야 해요');
  // [새 글] 과 목록은 풀려 있어야 한다 (거기서 다시 열어 읽기에 성공하면 정상으로 돌아온다): [새 글] 은 요청 중일 때만 잠근다
  assert.match(lock, /fresh\.disabled = gate\.busy;/);
  // 다시 그리는 데 성공하면 푼다 (글 열기·요청 뒤 다시 그리기 모두 openEditor 를 거친다)
  const editor = slice(src, 'async function openEditor(', '\n  async function open(');
  assert.ok(editor.includes('stale.clear()'));
  const clearAt = editor.indexOf('stale.clear()');
  assert.ok(clearAt > editor.indexOf('box.innerHTML = `<form'), '풀기는 새로 그린 뒤여야 해요 (읽기에 성공한 뒤)');
  // 다시 읽기 실패 때: 잠금을 걸고 안내를 띄우고 편집창에 안내 줄을 넣는다
  const onStale = slice(src, 'function onStale(', '\n  }\n');
  assert.ok(onStale.includes('stale.mark()'), '다시 읽기 실패는 잠금을 걸어야 해요');
  assert.ok(onStale.includes('toast(message'), '안내를 띄워야 해요');
  assert.ok(onStale.includes('data-stale'), '편집창에 안내 줄이 있어야 해요');
  assert.ok(src.includes('rereadAfterWrite(() => openEditor(id), onStale)'));
});

test('[7-나] posts: after a successful change the editor is re-read even if the list refresh fails (a failing list must not skip the re-read), and the re-read cannot fail silently', () => {
  const src = postsSrc();
  const click = slice(src, "form.addEventListener('click'", '\n  }\n');
  const submit = slice(src, "form.addEventListener('submit'", "form.addEventListener('click'");
  for (const [name, part] of [['click', click], ['submit', submit]]) {
    assert.ok(!/await loadList\(\);/.test(part), `${name}: 목록 새로고침이 던지면 다시 읽기를 건너뛰어요 (.catch 를 붙이세요)`);
  }
  assert.ok(!src.includes("openEditor(id).catch((e) => toast(e.message, 'danger'))"), '다시 읽기 실패를 알림만 하고 풀어 두면 안 돼요');
  // 바로 게시처럼 요청이 둘인 길: 앞 요청이 성공한 뒤 뒤 요청이 실패해도 다시 읽는다
  assert.ok(click.includes('let wrote = false'));
  assert.ok(click.includes('wrote = true'));
  const catchBlock = slice(click, 'catch (err) {', 'finally {');
  assert.ok(catchBlock.includes('wrote ||'), '서버의 글을 이미 바꾼 뒤의 오류에도 다시 읽어야 해요');
  const selfpub = slice(click, "closest('[data-selfpub]')", 'if (pressed.revId)');
  before(selfpub, 'wrote = true', 'approve`', '앞 요청이 성공했다는 표시는 두 번째 요청을 보내기 전에 해야 해요');
  // 요청이 성공한 다섯 갈래(승인 요청·승인·바로 게시·되돌리기·삭제)가 각각 성공을 표시한다 (개수가 아니라 갈래마다 본다)
  const branches = [['승인 요청', "closest('[data-request]')) {", "closest('[data-approve]')) {"], ['승인', "closest('[data-approve]')) {", "closest('[data-selfpub]')) {"],
    ['바로 게시', "closest('[data-selfpub]')) {", 'if (pressed.revId)'], ['되돌리기', 'if (pressed.revId) {', "closest('[data-delete]')) {"], ['삭제', "closest('[data-delete]')) {", '} catch (err) {']];
  for (const [name, from, to] of branches) {
    const part = slice(click, from, to);
    assert.equal(count(part, 'wrote = true'), 1, `${name}: 성공을 표시해야 해요`);
    before(part, 'await api(', 'wrote = true', `${name}: 요청이 성공한 뒤에 표시해야 해요`);
  }
  assert.equal(count(click, 'wrote = true'), 5, '표시는 갈래마다 한 번씩만 있어야 해요');
});

test('[7-나] content: after [요청 취소] succeeded, a failed re-read keeps the screen locked and says the stale message (no server error text), and only a successful read redraws', () => {
  const src = read('public/assets/js/admin/pages/content.js');
  assert.match(src, /import \{[^}]*rereadAfterWrite[^}]*\} from '..\/..\/..\/..\/shared\/edit-guard\.js'/);
  const cancel = slice(src, "closest('[data-cancel]')", 'const up = ');
  assert.ok(cancel.includes('rereadAfterWrite('));
  // (8차: 다시 읽기를 부르는 함수 reread 를 먼저 정의하고 취소 요청 뒤에 부른다. 그래서 '정의가 아니라 부르는 곳' 이 취소 요청 뒤인지, 다시 그리기가 그 뒤인지를 본다.)
  before(cancel, "'/api/admin/content/cancel'", 'await reread()', '다시 읽기는 취소 요청 뒤에 불러야 해요');
  before(cancel, 'const reread = () => rereadAfterWrite(', "'/api/admin/content/cancel'");
  before(cancel, 'await reread()', 'redraw();', '다시 읽은 뒤에만 다시 그려야 해요');
  assert.ok(slice(cancel, 'const redraw = ', '\n        try {').includes('drawForm()'));
  assert.ok(/if \(!fresh\) return/.test(cancel), '읽기에 실패하면 다시 그리지 않고 끝내야 해요');
  assert.ok(!/adopt\(await api\('\/api\/admin\/content'\)\); toast\(/.test(cancel), '취소와 다시 읽기가 한 try 에 섞여 있어요');
});

// ------------------------------------------------------------------ 고침 7차-b [R5] 홈페이지 편집의 [요청 취소]: 요청 중 잠금, 다시 읽기 실패 뒤 계속 남는 안내와 잠금
test('[7b-R5][소스 확인] content: [요청 취소] runs under its own gate (a second press is not sent), and the lock banner is drawn from state, so a failed re-read keeps the message line and the disabled button on every redraw', () => {
  const src = read('public/assets/js/admin/pages/content.js');
  const imp = slice(src, 'import { createEditCounter', "from '../../../../shared/edit-guard.js'");
  for (const name of ['createInFlight', 'createStaleLock', 'STALE_MESSAGE', 'rereadAfterWrite']) assert.ok(imp.includes(name), `${name} 를 가져와야 해요`);
  assert.ok(src.includes('const cancelGate = createInFlight()') && src.includes('const stale = createStaleLock()'));
  const cancel = slice(src, "closest('[data-cancel]')", 'const up = ');
  assert.match(cancel, /if \(!cancelGate\.tryStart\(\)\) return/, '요청 중에 두 번째 [요청 취소] 는 보내지 않아요');
  before(cancel, 'cancelGate.tryStart()', "'/api/admin/content/cancel'");
  before(cancel, 'cancelGate.tryStart()', 'drawLock()', '잠금을 걸고 그려야 버튼이 잠겨 보여요');
  assert.match(cancel, /finally \{[^}]*cancelGate\.end\(\)[^}]*drawLock\(\)/, '끝나면(실패해도) 풀고 다시 그려요');
  assert.ok(cancel.includes('stale.mark()'), '다시 읽기가 실패하면 잠금을 걸어요');
  assert.ok(cancel.includes('stale.clear()'), '읽기에 성공하면 풀어요');
  assert.ok(!cancel.includes('cancelBtn'), '한 번 그리면 사라지는 단추에만 잠금을 걸면 다음 그리기에 풀려요');
  // 배너는 상태에서 그린다: 요청 중이면 단추가 잠기고, 옛 화면이면 '승인 대기 중' 띠 대신 안내만 남는다
  const lock = slice(src, 'function drawLock()', '\n  }\n');
  assert.ok(lock.includes('cancelGate.busy') && lock.includes('stale.stale'));
  assert.match(lock, /data-cancel[^`]*\$\{cancelGate\.busy \? ' disabled' : ''\}/, '단추의 잠금은 상태에서 와야 해요');
  // 옛 화면 갈래가 '승인 대기' 갈래보다 먼저다: 취소가 반영된 뒤에는 '승인 대기 중' 문구와 [요청 취소] 를 그리지 않는다
  before(lock, 'if (stale.stale)', 'else if (locked())', '옛 화면 갈래가 먼저여야 해요');
  const staleBranch = slice(slice(lock, 'if (stale.stale)', 'else if (locked())'), 'box.innerHTML'); // 그리는 줄만 본다 (주석 제외)
  assert.ok(staleBranch.includes('data-stale') && staleBranch.includes('STALE_MESSAGE'));
  assert.ok(!staleBranch.includes('data-cancel') && !staleBranch.includes('승인 대기 중'), '옛 띠의 문구와 단추가 남으면 안 돼요');
  assert.equal(count(lock, 'data-stale'), 1, '안내는 한 곳에서만 그려요');
});

test('[7-나][소스 확인] approvals: [바로 승인·게시] re-renders the screen when the approve step fails after the request step succeeded', () => {
  const src = read('public/assets/js/admin/pages/approvals.js');
  const self = slice(src, "closest('[data-self]')", "closest('[data-approve]')");
  assert.ok(self.includes('reload()'));
  const afterRequest = self.slice(self.indexOf("'/api/admin/content/request'"));
  assert.match(afterRequest, /catch \(err\) \{[^}]*reload\(\)/, '요청은 성공했는데 승인이 실패하면 새 상태를 다시 보여 줘야 해요');
});

// ------------------------------------------------------------------ 고침 7차 (다) 첫 불러오기 동안 입력할 수 있고 응답이 덮는다
test('[7-다] posts: the first list load and the opening of the post in the address run under the page gate, with [새 글] and the editor locked meanwhile', () => {
  const src = postsSrc();
  const first = slice(src, 'async function firstLoad()', '\n  }\n');
  before(first, 'gate.tryStart()', 'await loadList()', '요청 잠금은 목록을 읽기 전에 걸어야 해요');
  before(first, 'applyLock()', 'await loadList()', '[새 글] 은 목록을 읽기 전에 잠가야 해요');
  before(first, 'await loadList()', 'await openEditor(openId)', '주소의 글은 목록 뒤에 같은 잠금 안에서 열어요');
  assert.match(first, /finally \{[^}]*gate\.end\(\)/);
  assert.match(first, /finally \{[^}]*applyLock\(\)/);
  assert.ok(first.includes('if (openId)'));
  // 이 함수가 첫 화면의 유일한 불러오기다: 잠금 밖의 loadList()·open(openId) 가 남지 않았다
  const outside = src.slice(src.indexOf("const filter = $('[data-filter]', main);")).replace(first, '');
  assert.ok(!/\n\s*await loadList\(\);/.test(outside), '잠금 밖의 첫 loadList() 가 남았어요');
  assert.ok(!outside.includes('open(openId)') && !outside.includes('openEditor(openId)'), '잠금 밖에서 주소의 글을 여는 길이 남았어요');
  assert.match(outside, /await firstLoad\(\);\s*\}\s*$/);
  // 요청이 진행 중인 동안 [새 글]·목록 클릭은 열리지 않는다 (이미 있는 검사)
  assert.match(slice(src, "main.addEventListener('click'", '\n  });\n'), /if \(gate\.busy\) return;/);
  // 첫 목록 응답이 늦을 때 [새 글] 이 잠겨 있다 — 브라우저 없이 소스로 볼 수 있는 만큼: 잠글 단추가 첫 그림에 있고, 잠금 함수가 그 단추를 요청 중 상태(gate.busy)로 잠근다.
  // (실제로 단추가 잠기는 것은 가짜 화면 없이는 볼 수 없어서, 위의 '잠금을 목록 읽기 앞에' 와 이 두 줄을 합쳐 본다.)
  assert.ok(slice(src, 'main.innerHTML = `', 'async function loadList()').includes('data-new'), '[새 글] 단추가 첫 그림에 있어야 잠글 수 있어요');
  assert.match(slice(src, 'function applyLock()', '\n  }\n'), /\$\('\[data-new\]', main\)[\s\S]*fresh\.disabled = gate\.busy/);
  assert.ok(src.indexOf("data-new") < src.indexOf('async function firstLoad()'));
});

test('[7-다] posts: the first load keeps the old behaviour for a failed list (the screen error) and toasts a failed post open', () => {
  const src = postsSrc();
  const first = slice(src, 'async function firstLoad()', '\n  }\n');
  const listAt = first.indexOf('await loadList()');
  const tryAt = first.indexOf('try {');
  assert.ok(tryAt >= 0 && tryAt < listAt, '목록 읽기도 try/finally 안에서 해야 잠금이 풀려요');
  assert.match(first, /catch \(e\) \{ toast\(e\.message, 'danger'\); \}/);
});

test('[7-다] other admin screens: none draws an editable form first and lets a later response overwrite it (the editing screens fetch before drawing; list screens only fill a table whose rows hold no typed text, or only a dialog opened from a row)', () => {
  const dir = 'public/assets/js/admin/pages';
  // 그리기 전에 받는다: 응답을 받은 뒤 main.innerHTML 을 처음 채운다
  for (const page of ['content', 'design', 'menus', 'settings', 'approvals']) {
    const src = read(`${dir}/${page}.js`);
    const firstFetch = src.indexOf('await api(');
    const firstDraw = src.indexOf('main.innerHTML');
    assert.ok(firstFetch >= 0 && firstDraw > firstFetch, `${page}: 편집 화면은 받은 뒤에 그려야 해요`);
  }
  // 먼저 그리는 화면(목록)은 편집 폼을 처음 그림에 넣지 않는다: 편집 폼은 목록의 줄을 눌러야 열리는 대화창이라, 첫 응답이 입력 중인 폼을 덮을 수 없다
  for (const page of ['members', 'venues', 'reports', 'admins', 'codes']) {
    const src = read(`${dir}/${page}.js`);
    const shell = src.slice(src.indexOf('main.innerHTML'), src.indexOf('async function load('));
    assert.ok(shell.length > 0, `${page}: 처음 그림을 못 찾음`);
    assert.ok(!/<textarea|<form class="card"/.test(shell), `${page}: 처음 그림에 편집 폼이 있어요`);
  }
  // 미디어 보관함은 목록의 줄 안에 대체 텍스트 입력칸이 있다 (칸을 떠나야 저장). 첫 응답은 빈 격자를 채울 뿐이지만, 그 뒤의 다시 그리기가 입력 중인 칸을 덮을 수 있어
  // 아래 [7b-B] 시험이 올리기·삭제 앞의 저장과 잠금을 따로 본다.
  const media = read(`${dir}/media.js`);
  assert.ok(!media.slice(media.indexOf('main.innerHTML'), media.indexOf('const grid')).includes('data-alt'), 'media: 처음 그림에 대체 텍스트 칸이 없어야 해요 (응답이 채우는 줄 안에만 있다)');
  assert.ok(media.indexOf('data-alt=') > media.indexOf('async function load('));
});

// ------------------------------------------------------------------ 고침 7차-b [B] 목록을 다시 그리는 화면 안의 입력칸 (미디어)
test('[7b-B] media: upload and delete take the page gate, save the typed alt texts first (and stop with a message if that fails), and lock the alt fields and buttons meanwhile', () => {
  const src = read('public/assets/js/admin/pages/media.js');
  const imp = slice(src, 'import { createInFlight', "from '../../../../shared/edit-guard.js'");
  for (const name of ['createInFlight', 'changedFields', 'ALT_STOP_MESSAGE']) assert.ok(imp.includes(name), `${name} 를 가져와야 해요`);
  // 올리기·삭제는 모두 run() 을 거친다: 한 번에 하나, 먼저 저장, 끝나면(실패해도) 풀기
  const run = slice(src, 'async function run(', '\n  }\n');
  assert.match(run, /if \(!gate\.tryStart\(\)\) return;/, '이미 진행 중이면 두 번째는 시작하지 않아요');
  before(run, 'gate.tryStart()', 'applyLock()');
  before(run, 'applyLock()', 'queueSave()', '잠근 뒤에 저장해야 그동안 더 고칠 수 없어요');
  before(run, 'queueSave()', 'await task()', '대체 텍스트를 먼저 저장해야 해요');
  assert.ok(run.includes('ALT_STOP_MESSAGE'), '저장에 실패하면 안내하고 멈춰야 해요');
  assert.match(run, /finally \{[^}]*gate\.end\(\)[^}]*applyLock\(\)/);
  const upload = slice(src, 'function upload(', '\n  const drop');
  assert.ok(upload.includes('run('), '올리기는 run 을 거쳐야 해요');
  assert.ok(upload.indexOf('load()') > upload.indexOf('api('), '다시 그리기는 올린 뒤');
  // (8차: 화면의 마지막 줄이 `await load()` 에서 `await firstLoad()` 로 바뀌어 끝 표시를 firstLoad 정의로 옮겼다. 첫 읽기가 잠금 안인지는 test/admin-screens-reread.test.js 가 본다.)
  const click = slice(src, "main.addEventListener('click'", '\n  // 첫 읽기도 요청이다');
  const del = slice(click, "closest('[data-del]')", '\n  });');
  assert.ok(del.includes('run('), '삭제는 run 을 거쳐야 해요');
  before(del, 'run(', "method: 'DELETE'");
  // 잠금: 대체 텍스트 칸(읽기 전용)과 삭제 버튼과 파일 고르기를 요청 중에 잠근다
  const lock = slice(src, 'function applyLock()', '\n  }\n');
  assert.ok(lock.includes('[data-alt]') && lock.includes('[data-del]') && lock.includes('#mfile'));
  assert.ok(lock.includes('gate.busy'));
  // 다시 그린 격자에도 잠금이 걸리도록 load() 안에서도 적용한다 (그리는 도중에 풀려 보이지 않게)
  assert.ok(slice(src, 'async function load(', 'async function saveAlts').includes('applyLock()'));
});

test('[7b-B] media: the alt text is saved through one queue (the blur save and the save before upload/delete never send the same value twice), and the saved value is remembered', () => {
  const src = read('public/assets/js/admin/pages/media.js');
  const save = slice(src, 'async function saveAlts()', '\n  }\n');
  assert.ok(save.includes('changedFields('), '바뀐 칸만 저장해야 해요');
  assert.ok(save.includes('saved.set('), '저장한 값을 기억해야 해요 (다음 비교의 기준)');
  assert.ok(src.includes('saved.set(String(m.id), m.alt)') || /saved\.set\([^)]*m\.alt\)/.test(src), '불러올 때 서버의 값을 기준으로 삼아야 해요');
  assert.ok(/alts = alts\.then\(/.test(src), '저장은 줄을 세워 하나씩 해야 해요');
  const change = slice(src, "main.addEventListener('change'", '\n  });');
  assert.ok(change.includes('queueSave()'), '칸을 떠날 때의 저장도 같은 길을 써야 해요');
  assert.ok(!change.includes("method: 'PUT'"), '칸을 떠날 때 따로 PUT 을 보내면 같은 값을 두 번 보내요');
});

// ------------------------------------------------------------------ 고침 7차-b [R6] 게시판 검색·필터의 목록 읽기: 늦은 응답 버리기, 실패 안내
test('[7b-R6] posts: only the response of the last list request draws the list, and the search/filter says so when the list cannot be read', () => {
  const src = postsSrc();
  assert.match(src, /import \{[^}]*isStaleResponse[^}]*\} from '..\/..\/..\/..\/shared\/edit-guard\.js'/);
  const load = slice(src, 'async function loadList()', '\n  }\n');
  assert.ok(load.includes('const seq = ++listSeq'), '요청마다 번호를 매겨요');
  before(load, 'const seq = ++listSeq', 'await api(');
  assert.ok(count(load, 'isStaleResponse(seq, listSeq)') >= 2, '응답이 왔을 때와 오류가 났을 때 모두 번호를 봐야 해요 (늦은 오류가 안내를 띄우지 않게)');
  before(load, 'isStaleResponse(seq, listSeq)', "$('[data-list]', main).innerHTML", '번호를 본 뒤에 그려야 해요');
  const filter = slice(src, "filter.addEventListener('input'", '\n  // 첫 목록');
  assert.ok(filter.includes('loadList().catch('), '검색·필터의 목록 읽기 실패를 알려야 해요');
  assert.ok(filter.includes('toast('), '실패 안내');
  assert.ok(!filter.includes('STALE_MESSAGE'), '글을 바꾼 요청이 없는데 "바뀐 내용을 다시 읽지 못했어요" 를 띄우면 거짓이에요');
});

// ------------------------------------------------------------------ 고침 7차-b [R3] 목록의 '수정' 열은 요청·승인·반려에도 움직이는 시각이라 '변경'
test('[7b-R3] the post list and the pending-post table name the updatedAt column 변경 (it also moves on request, approve and reject)', () => {
  for (const f of ['posts', 'approvals']) {
    const src = read(`public/assets/js/admin/pages/${f}.js`);
    assert.ok(src.includes('<th>변경</th>'), `${f}: 열 이름은 변경`);
    assert.ok(!src.includes('<th>수정</th>'), `${f}: 옛 열 이름 수정 이 남았어요`);
  }
});

test('[7-나] the admin guide explains the stale-screen message the way the screens behave', () => {
  const guide = read('docs/ADMIN_GUIDE.md');
  assert.ok(guide.includes("**'바뀐 내용을 다시 읽지 못했어요. 화면을 새로 고쳐 주세요.'가 떠요.**"));
  assert.ok(guide.includes('게시판에서 글을 다시 읽지 못한 경우에는 편집창의 모든 칸과 버튼이 잠긴 채로 있어요'));
  assert.ok(guide.includes("[요청 취소] 뒤에 뜨면 '승인 대기 중' 띠가 그 안내로 바뀌어 계속 남고, 편집 칸과 [초안 저장] 은 잠긴 채로 있어요"));
  // 7차-b [C]: 요청이 409 로 거절된 뒤의 다시 읽기가 실패해도 같은 문구가 뜬다 → '반영됐다'고 단정하지 않는다
  assert.ok(guide.includes('요청이 서버에 반영됐거나 그 사이 다른 곳에서 내용이 바뀌었는데 새 내용을 불러오지 못한 거예요. 화면을 새로 고친 뒤 **상태를 확인하고** 다시 하세요'));
  assert.ok(!guide.includes('요청은 서버에 반영됐는데 새 내용을 불러오지 못한 거예요'), '반영됐다고 단정하는 옛 문장이 남았어요');
  // 코드가 정말 그렇다: 409(post_changed·request_changed)로 거절된 뒤에도 다시 읽고, 그 읽기가 실패하면 같은 문구가 뜬다
  const click = slice(postsSrc(), "form.addEventListener('click'", '\n  }\n');
  assert.ok(click.includes('isConflictError(err)') && click.includes('await afterConflict()'));
  assert.ok(slice(postsSrc(), 'const afterConflict = async () =>', '\n    };\n').includes('await reopen()'));
});

test('[7b-B] the admin guide says what media does with a typed alt text when you upload or delete', () => {
  const guide = read('docs/ADMIN_GUIDE.md');
  assert.ok(guide.includes('칸을 떠나면 저장돼요. 저장하는 동안 그 칸은 잠기고 저장이 끝나면 (실패해도) 풀려요. 다른 관리자가 그 사이 바꿔서 거절된 카드만 아래에 적은 대로 잠긴 채예요. 칸에 적고 아직 떠나지 않은 채 [삭제]나 올리기를 누르면 그 대체 텍스트를 먼저 저장하고, 저장하지 못하면 삭제·올리기를 하지 않고 안내해요 (그 이미지가 그 사이 지워져서 저장하지 못한 경우만 빼고요. 아래에 적었어요). 그동안 대체 텍스트 칸과 [삭제]는 잠겨요'));
});
