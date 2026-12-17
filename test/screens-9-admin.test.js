// 고침 9차 — 관리자 화면: 계정 표시(A), 거절된 뒤 적던 글을 지키기·요청 중 입력칸 잠그기(C), 기준값을 단추를 누른 순간에 잡기(D), 문구(E)
//  - createFormLock·isStaleRefusal·frozenNotice·freezeWithNotice 는 실제로 돌려 본다 (진짜 동작 시험).
//  - 화면 파일(브라우저 전용)은 소스 글자를 보는 시험이다 (이름에 '[소스 확인]'). 단추를 눌러 보는 시험이 아니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  createFormLock, isTypedField, isCloseControl, isStaleRefusal, isConflictError, frozenNotice,
  FROZEN_CHANGED_MESSAGE, FROZEN_GONE_MESSAGE, POST_GONE_MESSAGE,
} from '../public/shared/edit-guard.js';
import { freezeWithNotice } from '../public/assets/js/admin/dialog-guard.js';
import { describeSettings, changedSettings } from '../public/shared/settings-form.js';

const root = join(import.meta.dirname, '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const page = (name) => read(`public/assets/js/admin/pages/${name}.js`);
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

// 요소 모양만 흉내 낸 가짜 (진짜 DOM 이 없어도 잠금 규칙을 돌려 볼 수 있다)
const el = (tagName, type, extra = {}) => ({ tagName, type, readOnly: false, disabled: false, dataset: {}, ...extra });
function fakeForm(extra = []) {
  const fields = {
    text: el('INPUT', 'text'), num: el('INPUT', 'number'), area: el('TEXTAREA', 'textarea'), sel: el('SELECT', 'select-one'),
    box: el('INPUT', 'checkbox'), file: el('INPUT', 'file'), submit: el('BUTTON', 'submit'), cancel: el('BUTTON', 'button', { dataset: { x: '' } }),
    close: el('BUTTON', 'button', { dataset: { x: '' } }),
  };
  const list = [...Object.values(fields), ...extra];
  return { fields, list, querySelectorAll: () => list };
}

// ------------------------------------------------------------------ 약속 3: 요청 중·거절 뒤 잠금 (진짜 동작)
test('[9-C] createFormLock: while busy every field is locked (typed fields read-only so the text stays readable, the rest disabled) but the close and cancel buttons stay usable', () => {
  const form = fakeForm();
  const lock = createFormLock(form);
  lock.setBusy(true);
  const f = form.fields;
  for (const k of ['text', 'num', 'area']) { assert.equal(f[k].readOnly, true, k); assert.equal(f[k].disabled, false, `${k}: 읽을 수 있어야 해요`); }
  for (const k of ['sel', 'box', 'file', 'submit']) assert.equal(f[k].disabled, true, k);
  for (const k of ['cancel', 'close']) { assert.equal(f[k].disabled, false, k); assert.equal(f[k].readOnly, false, k); }
  lock.setBusy(false);
  for (const el2 of form.list) { assert.equal(el2.disabled, false); assert.equal(el2.readOnly, false); }
});

test('[9-C] createFormLock: after a freeze the fields stay locked even when the request ends (busy off does not undo a freeze), and the close buttons still work', () => {
  const form = fakeForm();
  const lock = createFormLock(form);
  lock.setBusy(true);
  lock.freeze();
  lock.setBusy(false); // finally 줄에서 늘 불리는 호출
  assert.equal(lock.frozen, true);
  assert.equal(form.fields.area.readOnly, true, '적은 글은 읽기 전용으로 남아 복사할 수 있어요');
  assert.equal(form.fields.submit.disabled, true);
  assert.equal(form.fields.sel.disabled, true);
  assert.equal(form.fields.close.disabled, false);
  assert.equal(form.fields.cancel.disabled, false);
});

test('[9-C] createFormLock: a field that was already locked before stays locked after busy ends; fields added later are locked too', () => {
  const pre = el('INPUT', 'text', { readOnly: true });
  const form = fakeForm([pre]);
  const lock = createFormLock(form);
  lock.setBusy(true);
  lock.setBusy(false);
  assert.equal(pre.readOnly, true, '처음부터 잠긴 칸은 풀지 않아요');
  const late = el('INPUT', 'text');
  form.list.push(late);
  lock.setBusy(true);
  assert.equal(late.readOnly, true, '나중에 생긴 칸도 잠가요');
});

test('[9-C] isTypedField and isCloseControl tell the field kinds apart', () => {
  assert.equal(isTypedField(el('INPUT', 'text')), true);
  assert.equal(isTypedField(el('INPUT', 'number')), true);
  assert.equal(isTypedField(el('INPUT', 'password')), true);
  assert.equal(isTypedField(el('TEXTAREA', 'textarea')), true);
  assert.equal(isTypedField(el('INPUT', 'checkbox')), false);
  assert.equal(isTypedField(el('INPUT', 'file')), false);
  assert.equal(isTypedField(el('SELECT', 'select-one')), false);
  assert.equal(isTypedField(el('BUTTON', 'submit')), false);
  assert.equal(isCloseControl(el('BUTTON', 'button', { dataset: { x: '' } })), true);
  assert.equal(isCloseControl(el('BUTTON', 'submit')), false);
});

test('[9-C] isStaleRefusal: 404 and the 409 that means "changed meanwhile" are stale; 409s the user can fix in place (name taken, place in use, last owner) and the account-changed lock are not', () => {
  const e = (status, code) => ({ status, code });
  assert.equal(isStaleRefusal(e(404, 'report_not_found')), true);
  assert.equal(isStaleRefusal(e(404, 'post_not_found')), true);
  assert.equal(isStaleRefusal(e(409, 'report_changed')), true);
  assert.equal(isStaleRefusal(e(409, 'venue_changed')), true);
  assert.equal(isStaleRefusal(e(409, 'inquiry_changed')), true);
  assert.equal(isStaleRefusal(e(409, 'settings_changed')), true);
  assert.equal(isStaleRefusal(e(409, 'venue_in_use')), false);
  assert.equal(isStaleRefusal(e(409, 'username_taken')), false);
  assert.equal(isStaleRefusal(e(409, 'last_owner')), false);
  assert.equal(isStaleRefusal(e(409, 'account_changed')), false, '화면 전체를 잠그는 길은 api.js 가 맡아요');
  assert.equal(isStaleRefusal(e(400, 'invalid')), false);
  assert.equal(isStaleRefusal(e(500, 'error')), false);
  assert.equal(isStaleRefusal(e(0, 'network')), false);
  assert.equal(isStaleRefusal(null), false);
  assert.equal(isStaleRefusal(undefined), false);
});

test('[9-C] frozenNotice: the sentence says what happened, that the typed text can be copied, and that closing re-reads the list (changed vs deleted)', () => {
  assert.equal(frozenNotice({ status: 409, code: 'report_changed' }), FROZEN_CHANGED_MESSAGE);
  assert.equal(frozenNotice({ status: 404, code: 'report_not_found' }), FROZEN_GONE_MESSAGE);
  assert.equal(FROZEN_CHANGED_MESSAGE, '그 사이 바뀌었어요. 적은 내용은 복사해 둘 수 있어요. 닫으면 목록을 다시 읽어요.');
  assert.equal(FROZEN_GONE_MESSAGE, '그 사이 삭제됐어요. 적은 내용은 복사해 둘 수 있어요. 닫으면 목록을 다시 읽어요.');
  assert.equal(POST_GONE_MESSAGE, '이 글은 그 사이 삭제됐어요. 적은 내용은 복사해 둘 수 있어요. [새 글]로 다시 만들 수 있어요.');
});

test('[9-C] freezeWithNotice locks the form and puts one notice in it (a second freeze does not stack a second notice)', () => {
  const form = fakeForm();
  const inserted = [];
  const holder = {
    querySelectorAll: form.querySelectorAll,
    querySelector: (sel) => (sel === '[data-frozen-notice]' ? (inserted.length ? {} : null) : null),
    insertAdjacentHTML: (where, html) => inserted.push({ where, html }),
  };
  const lock = createFormLock(holder);
  freezeWithNotice(holder, lock, { status: 409, code: 'report_changed' });
  freezeWithNotice(holder, lock, { status: 409, code: 'report_changed' });
  assert.equal(lock.frozen, true);
  assert.equal(inserted.length, 1);
  assert.ok(inserted[0].html.includes('data-frozen-notice') && inserted[0].html.includes(FROZEN_CHANGED_MESSAGE));
  assert.equal(form.fields.area.readOnly, true);
});

test('[9-C] describeSettings lists the values that were typed so a refused save keeps them readable', () => {
  const lines = describeSettings({ demo_mode: true, demo_accept_rate: 0.5, interest_daily_limit: 7, birth_year_min: 1990, birth_year_max: 2004, verify_mode: 'admin' });
  assert.equal(lines.length, 10); // 연결 요금 네 칸이 더해졌다 (없는 값은 '-')
  assert.ok(lines.join('\n').includes('데모 모드: 켬'));
  assert.ok(lines.join('\n').includes('0.5'));
  assert.ok(lines.join('\n').includes('관리자 확인'));
  assert.ok(describeSettings({ demo_mode: false }).join('\n').includes('데모 모드: 끔'));
});

test('[9-B] changedSettings keeps only the values that differ from what the screen read (and treats a key missing from base as changed)', () => {
  const base = { demo_mode: false, demo_accept_rate: 0.6, interest_daily_limit: 3, birth_year_min: 1990, birth_year_max: 2006, verify_mode: 'demo' };
  assert.deepEqual(changedSettings({ ...base }, base), {});
  assert.deepEqual(changedSettings({ ...base, interest_daily_limit: 5 }, base), { interest_daily_limit: 5 });
  assert.deepEqual(changedSettings({ ...base, demo_mode: true, verify_mode: 'admin' }, base), { demo_mode: true, verify_mode: 'admin' });
  assert.deepEqual(changedSettings({ a: 1 }, {}), { a: 1 });
  assert.deepEqual(changedSettings({ a: 1 }, undefined), { a: 1 });
});

test('[9-B][소스 확인] settings.js: only the changed fields are sent (each with its own base value); nothing is sent when nothing changed', () => {
  const src = page('settings');
  const save = slice(src, "form.addEventListener('submit'", '\n  });\n}');
  assert.ok(save.includes('const changed = changedSettings(values, base)'));
  assert.ok(save.includes('body: { ...changed, base: pickKeys(base, Object.keys(changed)) }'));
  assert.ok(!save.includes('body: { ...values'), '고치지 않은 칸까지 보내지 않아요');
  before(save, 'const changed = changedSettings(values, base)', 'gate.tryStart()');
  assert.ok(save.includes("Object.keys(changed).length"), '바뀐 칸이 없으면 보내지 않아요');
});

test('[9-A] isConflictError: the 409 that locks the whole screen for an account change is not treated as "the content changed meanwhile" (no banner, no re-read in any screen)', () => {
  assert.equal(isConflictError({ status: 409, code: 'account_changed' }), false);
  assert.equal(isConflictError({ status: 409, code: 'post_changed' }), true);
  assert.equal(isConflictError({ status: 409, code: 'draft_changed' }), true);
  assert.equal(isConflictError({ status: 404, code: 'x' }), false);
  assert.equal(isConflictError(null), false);
});

test('[9-B] changedSettings: -0 equals 0 (unchanged) and an empty number box (NaN) counts as changed', () => {
  assert.deepEqual(changedSettings({ a: -0 }, { a: 0 }), {});
  assert.deepEqual(Object.keys(changedSettings({ a: NaN }, { a: 3 })), ['a']);
  assert.deepEqual(Object.keys(changedSettings({ a: NaN }, { a: NaN })), ['a'], 'NaN 은 보내서 서버가 400 으로 알려 주게 해요');
});

test('[9-C][소스 확인] settings.js: the "values that were not saved" notice is removed after a later save succeeds', () => {
  const src = page('settings');
  const save = slice(src, "form.addEventListener('submit'", '\n  });\n}');
  const okPart = save.slice(save.indexOf('reconcileSaved('), save.indexOf('} catch (err)'));
  assert.ok(okPart.includes("$('[data-rejected]', main)?.remove()"));
});

// ------------------------------------------------------------------ 약속 1: 계정 표시 (관리자 쪽)
test('[9-A][소스 확인] admin/main.js: setActor is imported from common/api.js and called once with the actor the server gives (me.actor) right after /api/admin/auth/me is read (not again when start() runs after the password change)', () => {
  const src = read('public/assets/js/admin/main.js');
  assert.match(src, /import \{[^}]*\bsetActor\b[^}]*\} from '\.\.\/common\/api\.js'/);
  const start = slice(src, 'async function start()', '\ndocument.addEventListener');
  assert.ok(start.includes("setActor(me.actor)"));
  before(start, "api('/api/admin/auth/me')", "setActor(me.actor)");
  before(start, "setActor(me.actor)", 'layout()');
  before(start, "setActor(me.actor)", 'changePasswordScreen()', '비밀번호 변경 화면도 그 계정으로 열렸어요');
  assert.match(start, /if \(!actorSet\)/, '두 번째 start() 에서는 바꾸지 않아요');
  assert.equal((src.match(/setActor\(/g) || []).length, 1, '호출은 한 곳뿐이에요');
});

// ------------------------------------------------------------------ [4] 게시판: 404 로 거절돼도 편집창을 비우지 않는다
test('[9-C][소스 확인] posts.js: a 404 (post deleted meanwhile) keeps the editor and the typed text, locks it with the "deleted meanwhile" sentence, keeps the unsaved mark, and leaves [새 글] usable', () => {
  const src = page('posts');
  const gone = slice(src, 'const afterGone = async () =>', '\n    };');
  assert.ok(gone.includes('onStale(POST_GONE_MESSAGE)'), '잠그고 안내해요');
  assert.ok(gone.includes('loadList()'), '목록은 서버에서 다시 읽어요');
  assert.ok(!gone.includes('setDirty(false)'), '떠나기로 할 때까지 미저장 표시를 끄지 않아요');
  assert.ok(!gone.includes('box.innerHTML'), '편집창을 비우지 않아요');
  assert.ok(!gone.includes('stale.clear()'), '잠금을 풀지 않아요');
  assert.match(src, /import \{[^}]*POST_GONE_MESSAGE[^}]*\} from '\.\.\/\.\.\/\.\.\/\.\.\/shared\/edit-guard\.js'/);
  // 두 길(저장, 그 밖의 요청) 모두 같은 처리
  const submit = slice(src, "form.addEventListener('submit'", "form.addEventListener('click'");
  const click = slice(src, "form.addEventListener('click'", '// 글을 여는 것도 요청이다');
  assert.match(submit, /post_not_found'\) await afterGone\(\)/);
  assert.match(click, /post_not_found'\) \{ await afterGone\(\); return; \}/);
  // [새 글] 은 거절 뒤에도 쓸 수 있다 (요청 중에만 잠긴다): 편집창이 잠긴 것과 별개
  const lock = slice(src, 'function applyLock()', 'function onStale');
  assert.ok(lock.includes('fresh.disabled = gate.busy'), '[새 글] 은 요청 중에만 잠겨요');
  // 이동하려 하면 미저장 경고 (canLeave 가 dirty 를 본다)
  assert.ok(src.includes('canLeave(dirty, ctx.confirmLeave)'));
  assert.ok(src.includes('applyLock') && /stale\.stale/.test(lock), '옛 내용 잠금이 모든 칸을 잠가요');
});

test('[9-D][소스 확인] posts.js: the post number, content hash, request hash and revision are taken when the button is pressed (before the confirm window and before any await), and the sends use those values', () => {
  const src = page('posts');
  const click = slice(src, "form.addEventListener('click'", '// 글을 여는 것도 요청이다');
  assert.match(click, /const pressed = \{ id, baseHash: p\.contentHash, requestHash: p\.requestHash, revId: [^}]*\};/);
  before(click, 'const pressed =', 'await confirmDialog(');
  before(click, 'const pressed =', 'gate.tryStart()');
  const afterPress = click.slice(click.indexOf('\n', click.indexOf('const pressed =')));
  assert.ok(!/\$\{id\}/.test(afterPress), '단추를 누른 뒤에는 변수 id 를 다시 읽지 않아요');
  assert.ok(!afterPress.includes('p.contentHash') && !afterPress.includes('p.requestHash'), '기준값은 누른 순간 한 곳에서만 읽어요');
  assert.ok(afterPress.includes('pressed.baseHash') && afterPress.includes('pressed.requestHash') && afterPress.includes('pressed.id'));
  const submit = slice(src, "form.addEventListener('submit'", "form.addEventListener('click'");
  assert.match(submit, /const sent = \{ id, baseHash: p\.contentHash \};/);
  before(submit, 'const sent =', 'await api(');
});

// ------------------------------------------------------------------ [5] 신고·장소 창: 거절돼도 닫지 않는다
for (const name of ['reports', 'venues']) {
  test(`[9-C][소스 확인] ${name}.js: the edit window is locked as a whole while saving, a 409/404 refusal freezes it with the notice instead of closing it, and closing a frozen window re-reads the list`, () => {
    const src = page(name);
    assert.match(src, /import \{[^}]*createFormLock[^}]*isStaleRefusal[^}]*\} from '\.\.\/\.\.\/\.\.\/\.\.\/shared\/edit-guard\.js'|import \{[^}]*isStaleRefusal[^}]*createFormLock[^}]*\} from '\.\.\/\.\.\/\.\.\/\.\.\/shared\/edit-guard\.js'/);
    assert.ok(src.includes("import { freezeWithNotice } from '../dialog-guard.js'"));
    const submit = slice(src, "addEventListener('submit'", "dlg.addEventListener('close'");
    assert.ok(src.includes('const lock = createFormLock('));
    before(submit, 'gate.tryStart()', 'lock.setBusy(true)');
    before(submit, 'lock.setBusy(true)', 'await api(');
    assert.ok(/finally \{[^}]*lock\.setBusy\(false\)/.test(submit), '끝나면 요청 잠금을 풀어요 (거절 뒤 잠금은 lock 이 지켜요)');
    assert.ok(!submit.includes('submit.disabled = false'), 'finally 가 거절 뒤 잠금을 풀면 안 돼요');
    assert.ok(submit.includes('isStaleRefusal(err)') && submit.includes('freezeWithNotice('), '거절되면 잠그고 안내해요');
    assert.ok(!/dlg\.close\(\);\s*await reread\(\)/.test(submit.slice(submit.indexOf('catch (err)'))), '거절돼도 창을 닫지 않아요');
    const closeHandler = slice(src, "dlg.addEventListener('close'", '\n    document.body.appendChild(dlg)');
    assert.ok(closeHandler.includes('lock.frozen') && closeHandler.includes('reread()'), '닫으면 목록을 다시 읽어요');
    assert.ok(submit.includes('!dlg.isConnected'), '요청 중에 사용자가 창을 닫았으면 거절 뒤 바로 다시 읽어요');
  });
}

test('[9-C][소스 확인] venues.js: venue_in_use (a 409 the user can fix by editing) keeps the dialog open and unlocked, and is not treated as stale', () => {
  const src = page('venues');
  const submit = slice(src, "addEventListener('submit'", "dlg.addEventListener('close'");
  assert.ok(submit.includes('isStaleRefusal(err)'), '거절을 가리는 일은 isStaleRefusal 하나가 한다 (venue_in_use 는 거기서 stale 이 아니다)');
  assert.ok(!submit.includes('isConflictError('), '409 를 통째로 stale 로 보지 않아요');
});

// ------------------------------------------------------------------ [6] 장소 삭제 + 모양 D
test('[9-D][소스 확인] venues.js: the delete takes the place number and its base value when the button is pressed, before the confirm window, and sends those', () => {
  const src = page('venues');
  const del = slice(src, "const d = ev.target.closest('[data-del]')", '\n  });');
  before(del, 'const base = venues.find(', 'await confirmDialog(', '기준값은 확인창을 띄우기 전에 잡아요');
  before(del, 'const delId =', 'await confirmDialog(');
  const afterConfirm = del.slice(del.indexOf('await confirmDialog('));
  assert.ok(!afterConfirm.includes('venues.find('), '확인창 뒤에 목록을 다시 읽지 않아요');
  assert.ok(!afterConfirm.includes('d.dataset.del'), '확인창 뒤에 단추의 번호를 다시 읽지 않아요');
  assert.ok(afterConfirm.includes('${delId}') && afterConfirm.includes('encodeURIComponent(base'));
});

test('[9-D][소스 확인] every confirm window in the admin screens is preceded by capturing the values that the request will send (history, media, content, admins, backup, posts, venues)', () => {
  // history: 불러오기·복원 게시
  const history = page('history');
  const load = slice(history, "const l = ev.target.closest('[data-load]')", "const r = ev.target.closest('[data-restore]')");
  before(load, 'const loadVersion = ', 'await confirmDialog(');
  before(load, 'const baseUpdatedAt = draft.updatedAt', 'await confirmDialog(');
  assert.ok(load.slice(load.indexOf('await confirmDialog(')).includes('baseUpdatedAt }') || load.slice(load.indexOf('await confirmDialog(')).includes('body: { baseUpdatedAt'), '잡아 둔 값을 보내요');
  assert.ok(!load.slice(load.indexOf('await confirmDialog(')).includes('draft.updatedAt }'), '확인창 뒤에 draft.updatedAt 을 다시 읽지 않아요');
  const restore = slice(history, "const r = ev.target.closest('[data-restore]')", '\n  });');
  before(restore, 'const restoreVersion = ', 'await confirmDialog(');
  assert.ok(!restore.slice(restore.indexOf('await confirmDialog(')).includes('r.dataset.restore'));
  // media: 지우기
  const media = page('media');
  const del = slice(media, "const d = ev.target.closest('[data-del]')", '\n  });');
  before(del, 'const mediaId = d.dataset.del', 'run(');
  assert.ok(!del.includes('d.dataset.del', del.indexOf('const mediaId = d.dataset.del') + 30), '잡은 뒤에는 단추를 다시 읽지 않아요');
  // content: 섹션 지우기
  const content = page('content');
  const delSec = slice(content, "if (t.closest('[data-del]'))", 'const sel = ');
  before(delSec, 'const delId = selected', 'await confirmDialog(');
  assert.ok(delSec.slice(delSec.indexOf('await confirmDialog(')).includes('x.id !== delId') && !delSec.slice(delSec.indexOf('await confirmDialog(')).includes('x.id !== selected'));
  // admins: 비밀번호 초기화
  const admins = page('admins');
  const reset = slice(admins, "const u = t.closest('[data-unlock]')", '\n  await load();');
  before(reset, 'const resetId = ', 'await confirmDialog(');
  before(reset, 'const resetName = ', 'await confirmDialog(');
  assert.ok(!reset.slice(reset.indexOf('await confirmDialog(')).includes('r.dataset') && !reset.slice(reset.indexOf('await confirmDialog(')).includes('u.dataset'), '확인창 뒤에 단추를 다시 읽지 않아요');
  // backup: 파일은 누른 순간
  const backup = page('backup');
  before(backup, 'const file = $(\'[data-file]\', main).files[0]', 'await confirmDialog(');
  assert.ok(!backup.slice(backup.indexOf('await confirmDialog(')).includes('.files[0]'), '확인창 뒤에 파일 칸을 다시 읽지 않아요');
});

test('[9-D][소스 확인] approvals.js: the draft time, request hash, post number and its seen hash are taken when the button is pressed, before the memo window opens', () => {
  const src = page('approvals');
  const click = slice(src, "main.addEventListener('click'", '\n  });');
  assert.match(click, /const seen = \{ updatedAt: d\.updatedAt, requestHash: d\.requestHash \};/);
  before(click, 'const seen =', 'await askText(');
  assert.match(click, /const postId = (ok|no)\.dataset\.post(Ok|No)/);
  before(click, 'const requestHash = seenHash(postId)', 'await askText(\'게시글 반려\'');
  assert.equal((click.match(/d\.requestHash/g) || []).length, 1, '초안의 확인값은 누른 순간 한 곳에서만 읽어요');
  assert.equal((click.match(/d\.updatedAt/g) || []).length, 1, '초안의 수정 시각도 한 곳에서만 읽어요');
  assert.equal((click.match(/seenHash\(/g) || []).length, 2, '대기 글의 확인값은 승인·반려 각각 누른 순간 한 번씩만 읽어요');
  const rejectPost = click.slice(click.indexOf("const postId = no.dataset.postNo"));
  assert.ok(!rejectPost.slice(rejectPost.indexOf('await askText(')).includes('seenHash('), '사유 창 뒤에 대기 글의 값을 다시 읽지 않아요');
});

// ------------------------------------------------------------------ [5] 승인·반려 사유 창: 요청을 보내는 동안 창이 열려 있고, 거절돼도 글이 남는다
test('[9-C][소스 확인] approvals.js: the memo/reason window sends the request itself and stays open while it runs; a 409/404 freezes it with the notice (the typed memo stays), and the screen re-renders when the window closes', () => {
  const src = page('approvals');
  assert.match(src, /import \{[^}]*createFormLock[^}]*\} from '\.\.\/\.\.\/\.\.\/\.\.\/shared\/edit-guard\.js'/);
  assert.ok(src.includes("import { freezeWithNotice } from '../dialog-guard.js'"));
  const ask = slice(src, 'function askText(', '\nexport async function render');
  assert.ok(ask.includes('send'), '창 안에서 요청을 보내요');
  const submit = slice(ask, "addEventListener('submit'", "dlg.addEventListener('close'");
  before(submit, 'lock.setBusy(true)', 'await send(');
  before(submit, 'await send(', 'dlg.close()', '요청이 끝난 뒤에 창을 닫아요 (닫고 나서 보내지 않아요)');
  assert.ok(submit.includes('isStaleRefusal(err)') && submit.includes('freezeWithNotice('));
  assert.ok(/finally \{[^}]*lock\.setBusy\(false\)/.test(submit));
  assert.ok(ask.includes('lock.busy') && ask.includes("'cancel'") && ask.includes("'stale'") && ask.includes("'sent'"), '결과를 부른 쪽에 알려요');
  // 사유를 적던 중 닫기·ESC 가 요청 도중에 눌려도 결과가 어긋나지 않게 요청 중에는 닫히지 않는다
  assert.ok(ask.includes("addEventListener('cancel'") && ask.includes('ev.preventDefault()'));
  // 바깥을 눌러 닫기 (openDialog 의 dialog.close()) 는 cancel 이벤트가 없다: 닫힌 뒤에도 요청이 끝나기를 기다려 결과를 알린다
  const closeHandler = slice(ask, "dlg.addEventListener('close'", 'document.body.appendChild(dlg)');
  assert.ok(closeHandler.includes('await pending'));
  before(closeHandler, 'await pending', 'resolve(out)', '요청이 끝난 뒤의 결과를 알려요');
  assert.ok(ask.includes('pending = (async () => {'));
  const click = slice(src, "main.addEventListener('click'", '\n  });');
  assert.ok(click.includes("!== 'cancel'") || click.includes("=== 'cancel'"), '창을 취소한 것과 보낸·거절된 것을 가려요');
  assert.ok(click.includes('gate.tryStart()'), '같은 요청이 두 번 나가지 않게 한 번에 하나만');
  assert.ok(/isStaleRefusal\(err\)\) reload\(\)/.test(click), '404 도 409 처럼 서버의 지금 상태로 다시 그려요');
});

test('[9-E][소스 확인] approvals.js: [요청 취소] does not promise "you can edit again" before knowing whether a new request came in meanwhile', () => {
  const src = page('approvals');
  assert.ok(!src.includes('다시 편집할 수 있어요'), '결과를 알기 전의 약속 문장');
  assert.ok(src.includes("toast('요청을 취소했어요.', 'ok')"));
});

// ------------------------------------------------------------------ 관리자 화면 전체의 대화창·폼
test('[9-C][소스 확인] every admin dialog or form that sends a request locks all of its fields while it runs (createFormLock), and none re-enables the submit button by hand in a finally', () => {
  for (const name of ['reports', 'venues', 'approvals', 'admins', 'members', 'backup', 'settings']) {
    const src = page(name);
    assert.ok(src.includes('createFormLock(') || name === 'settings', `${name}: createFormLock`);
    assert.ok(!/submit\.disabled = false/.test(src), `${name}: 제출 단추만 손으로 푸는 코드가 남았어요`);
  }
  const main = read('public/assets/js/admin/main.js');
  assert.ok(main.includes('createFormLock('), 'main.js: 비밀번호 변경 폼');
  const pw = slice(main, 'function changePasswordScreen()', '\nasync function start()');
  before(pw, 'lock.setBusy(true)', "await api('/api/admin/auth/change-password'");
  const login = read('public/assets/js/admin/login.js');
  assert.ok(login.includes('createFormLock(') && login.includes('lock.setBusy(true)'));
});

test('[9-C][소스 확인] admins.js: the add window locks while it runs and stays open on any refusal (a taken name is fixed in place); role change, unlock and reset take one gate and a refused write re-reads the table', () => {
  const src = page('admins');
  assert.match(src, /import \{[^}]*createInFlight[^}]*\} from/);
  const add = slice(src, 'function openAdd()', '\n  }\n');
  assert.ok(add.includes('createFormLock(') && add.includes('lock.setBusy(true)'));
  before(add, 'const body = {', 'lock.setBusy(true)', '값은 잠그기 전에 읽어요');
  assert.ok(!add.includes('freezeWithNotice('), '아이디가 이미 있는 것(409 username_taken)은 창을 둔 채 고치게 해요');
  const change = slice(src, "main.addEventListener('change'", "main.addEventListener('click'");
  before(change, 'gate.tryStart()', 'await api(');
  const click = slice(src, "main.addEventListener('click'", '\n  await load();');
  assert.ok(click.includes('gate.tryStart()') && click.includes('isStaleRefusal(err)'));
});

test('[9-C][소스 확인] members.js: the suspend/unsuspend window locks its reason field and buttons while it runs, a refusal that means "changed or gone" freezes it (the reason stays), and closing a frozen window re-reads the table', () => {
  const src = page('members');
  assert.ok(src.includes('createFormLock(dlg)'));
  const click = slice(src, "dlg.addEventListener('click'", "dlg.addEventListener('close'");
  before(click, "const reason = dlg.querySelector('[data-reason]')", 'lock.setBusy(true)', '사유는 잠그기 전에 읽어요');
  assert.ok(click.includes('isStaleRefusal(err)') && click.includes('freezeWithNotice('));
  const closeHandler = slice(src, "dlg.addEventListener('close'", 'document.body.appendChild(dlg)');
  assert.ok(closeHandler.includes('lock.frozen') && closeHandler.includes('reloadAfterWrite()'));
});

test('[9-C][소스 확인] backup.js: while a restore runs the file field and the button are locked, and a second restore is not sent', () => {
  const src = page('backup');
  assert.ok(src.includes('createFormLock(') && src.includes('createInFlight('));
  const restore = slice(src, "$('[data-restore]', main)?.addEventListener", '\n  });');
  before(restore, 'lock.setBusy(true)', "await api('/api/admin/backup/restore'");
  assert.ok(/finally \{[^}]*lock\.setBusy\(false\)/.test(restore));
});

test('[9-C][소스 확인] settings.js: a refused save (settings_changed / base_required) keeps what was typed readable in a notice, refills the fields from the server, and the fields are locked while the request runs', () => {
  const src = page('settings');
  assert.match(src, /import \{[^}]*describeSettings[^}]*\} from '\.\.\/\.\.\/\.\.\/\.\.\/shared\/settings-form\.js'/);
  const save = slice(src, "form.addEventListener('submit'", '\n  });\n}');
  assert.ok(save.includes('describeSettings(values)'), '거절된 값을 안내에 남겨요');
  const refused = save.slice(save.indexOf('} catch (err)'));
  before(refused, 'describeSettings(values)', 'fillForm(', '칸을 바꾸기 전에 적은 값을 잡아 둬요');
  assert.ok(src.includes('data-rejected'));
  assert.ok(src.includes('setBusy(true)') && src.includes("$$('input, select, button', form)"), '요청 중에는 칸 전부를 잠가요');
});

test('[9-C][소스 확인] media.js: an alt text that gets a 404 (the image was deleted meanwhile) stays on screen as a locked card with the notice, and later list reads do not erase it', () => {
  const src = page('media');
  assert.ok(src.includes('const gone = new Map()'));
  const save = slice(src, 'async function saveAlts()', '\n  // 저장은 줄을 세워');
  assert.ok(save.includes('error.status === 404') && save.includes('markGone('));
  const draw = slice(src, 'async function load(', '\n  // 입력한 값이');
  assert.ok(draw.includes('goneHtml(') || draw.includes('gone.forEach') || draw.includes('[...gone'), '다시 그려도 잠긴 카드를 남겨요');
  assert.ok(src.includes('그 사이 삭제됐어요. 적은 내용은 복사해 둘 수 있어요.'));
  assert.ok(src.includes('data-alt-gone') && src.includes('data-dismiss-gone'));
});

test('[9-A][소스 확인] no admin screen file keeps the old "close the window and re-read" answer to a refusal, nor sends the list value of a field the admin did not change (role change sends only role)', () => {
  for (const name of ['reports', 'venues', 'members', 'approvals', 'admins']) {
    const src = page(name);
    const lines = src.split('\n');
    lines.forEach((line, i) => {
      if (!/isConflictError\(err\)|isStaleRefusal\(err\)|err\.status === 404/.test(line)) return;
      assert.ok(!lines.slice(i, i + 3).join('\n').includes('dlg.close()'), `${name}: 거절 뒤 창을 닫는 옛 길 (${i + 1}줄)`);
    });
  }
  const admins = page('admins');
  assert.ok(!admins.includes('data-name'), 'data-name 으로 이름을 실어 보내는 길을 없애요');
  assert.ok(!admins.includes('displayName: r.dataset'), '이름을 목록의 옛 값으로 채워 보내지 않아요');
  assert.match(admins, /method: 'PUT', body: \{ role: sent, baseRole \}/);
});

test('[9-E][소스 확인] content.js: the tagline help says where the code uses it (only the home page tab title: server/routes/pages.js builds the title from the tagline only when a page has no title of its own)', () => {
  const src = page('content');
  assert.ok(src.includes('한 줄 소개 (홈페이지 첫 화면의 브라우저 탭 제목에 쓰여요)'));
  const pages = read('server/routes/pages.js');
  assert.ok(pages.includes("const title = pageTitle ? `${pageTitle} — ${name}` : `${name} — ${settings.tagline || ''}`;"));
  assert.ok(pages.includes("r.get('/', send('index.html', null, { prerender: true }));"), '첫 화면만 제목이 없다');
});

// ------------------------------------------------------------------ [13] README
test('[9-E][소스 확인] README.md: the today-pick row says the 10% exploration happens only when there are no real-member candidates and the pick comes from the virtual profiles', () => {
  const readme = read('README.md');
  const rec = read('server/services/recommend.js');
  // 코드: 탐색은 가상 프로필만 남았을 때의 갈래 안에서만 있다
  const demoBranch = slice(rec, 'const demos = withJoint.sort(order);', 'chosen = demos[0];');
  assert.ok(demoBranch.includes('EXPLORE_RATE') && demoBranch.includes("source = 'explore'"));
  const before2 = rec.slice(0, rec.indexOf('const demos = withJoint.sort(order);'));
  assert.ok(before2.includes('} else if (real.length) {'), '실제 회원 후보가 있으면 탐색 갈래에 오지 않아요');
  const row = readme.split('\n').find((l) => l.startsWith('| 오늘의 추천 |'));
  assert.ok(row, '표의 오늘의 추천 줄');
  assert.ok(!row.includes('하루 1명(10% 탐색)'), '실제 회원도 10% 탐색을 하는 것처럼 읽히는 옛 표현');
  assert.ok(row.includes('하루 1명') && row.includes('실제 회원 후보가 하나도 없어 가상 프로필 가운데 고를 때만 10% 확률로 탐색해요'));
  // 추천·탐색을 말하는 다른 줄에 '항상 10% 탐색' 같은 표현이 없다
  for (const line of readme.split('\n')) assert.ok(!/10% 탐색/.test(line) || line.includes('가상 프로필 가운데 고를 때만'), line.slice(0, 60));
});

// ================================================================== 고침 9차-b
import { isAccountChanged, rereadAfterWrite, usageDialogText, createAltConflicts, storedAlt, changedFields, altRunVerdict } from '../public/shared/edit-guard.js';

test('[9b-4] isAccountChanged is true only for the 409 account_changed lock; rereadAfterWrite does not call the stale handler for it (the screen is locked by api.js and nothing is drawn over it)', async () => {
  assert.equal(isAccountChanged({ status: 409, code: 'account_changed' }), true);
  assert.equal(isAccountChanged({ status: 409, code: 'post_changed' }), false);
  assert.equal(isAccountChanged({ status: 500, code: 'account_changed' }), false);
  assert.equal(isAccountChanged(null), false);
  const calls = [];
  const lockedOk = await rereadAfterWrite(async () => { throw Object.assign(new Error('x'), { status: 409, code: 'account_changed' }); }, (m) => calls.push(m));
  assert.equal(lockedOk, false);
  assert.deepEqual(calls, [], '계정이 바뀌어 잠긴 화면에는 아무것도 띄우거나 그리지 않아요');
  const other = await rereadAfterWrite(async () => { throw new Error('boom'); }, (m) => calls.push(m));
  assert.equal(other, false);
  assert.equal(calls.length, 1, '그 밖의 읽기 실패는 지금처럼 알려요');
});

test('[9b-3] isStaleRefusal: the new member 409s (already suspended / already active) mean the screen is old, so the typed reason stays in a frozen window', () => {
  assert.equal(isStaleRefusal({ status: 409, code: 'already_suspended' }), true);
  assert.equal(isStaleRefusal({ status: 409, code: 'already_active' }), true);
});

test('[9b-1] usageDialogText: the confirm window shows the server sentence even when usage is empty (maybe-only), plus the note once', () => {
  const sure = usageDialogText({ error: 'in_use', message: '사용 중인 이미지예요: 홈페이지 문서', usage: ['홈페이지 문서'], usageMaybe: [], note: null });
  assert.equal(sure.title, '사용 중인 이미지예요');
  assert.ok(sure.message.includes('사용 중인 이미지예요: 홈페이지 문서'));
  assert.ok(sure.message.includes('그래도 지울까요?'));
  const note = '규칙에 맞지 않는 옛 이미지 주소가 있어 어떤 이미지를 쓰는지 확인할 수 없어요';
  const maybe = usageDialogText({ message: `사용 중일 수 있어요: ${note} (옛 글)`, usage: [], usageMaybe: ['옛 글'], note });
  assert.equal(maybe.title, '사용 중일 수 있는 이미지예요');
  assert.ok(maybe.message.includes('사용 중일 수 있어요'));
  assert.equal(maybe.message.split(note).length - 1, 1, '서버 문장에 이미 든 안내는 두 번 쓰지 않아요');
  const viaAlias = usageDialogText({ usage: [], usageMaybe: ['옛 글'], usageNote: '확인할 수 없어요' });
  assert.ok(viaAlias.message.includes('확인할 수 없어요') && viaAlias.message.includes('옛 글'), '서버 문장이 없어도 목록과 안내로 글을 만들어요');
  const nothing = usageDialogText({});
  assert.ok(nothing.message.trim().length > 10 && nothing.title.length > 0, '본문이 빈 글자가 되지 않아요');
  assert.ok(usageDialogText(undefined).message.length > 10);
});

test('[9b-1·2][소스 확인] media.js: the confirm window shows usageDialogText, the forced delete sends the usageToken captured when that window was raised, and usage_changed raises a new window with the new content', () => {
  const src = page('media');
  assert.ok(!src.includes('err.body?.usage?.join'), '목록만 읽어 빈 글자가 되는 옛 본문');
  assert.match(src, /import \{[^}]*usageDialogText[^}]*\} from '\.\.\/\.\.\/\.\.\/\.\.\/shared\/edit-guard\.js'/);
  const del = slice(src, "const d = ev.target.closest('[data-del]')", '\n  });');
  assert.ok(del.includes('usageDialogText(info, lead)'));
  assert.match(del, /const usageToken = info\?\.usageToken;/);
  before(del, 'const usageToken = info?.usageToken', 'await confirmDialog(', '확인창을 띄우기 전에 값을 잡아요');
  assert.ok(del.includes('?force=1&usageToken=${encodeURIComponent(usageToken ?? \'\')}'), '강제 삭제는 늘 usageToken 을 보내요');
  assert.ok(del.includes("forceErr.code === 'usage_changed'") && del.includes('info = forceErr.body'), '쓰임이 바뀌었으면 새 내용으로 다시 물어요');
  assert.ok(/for \(;;\)|while \(true\)/.test(del), '다시 묻는 반복');
  assert.ok(!del.slice(del.indexOf('await confirmDialog(')).includes('info?.usageToken'), '확인창 뒤에 값을 다시 읽지 않아요');
});

test('[9b-1][소스 확인] media.js: the list shows the server note about addresses it cannot check (usageNote) above the grid', () => {
  const src = page('media');
  assert.ok(src.includes('data-usage-note') && src.includes('usageNote'));
});

test('[9b-4][소스 확인] admin screens: a read failure caused by account_changed draws nothing (main.js error boxes, reports tab, notes, pickMedia, dashboard, posts list toast)', () => {
  const guarded = (rel, needle) => {
    const src = read(rel);
    assert.ok(src.includes(needle), `${rel}: ${needle}`);
    assert.match(src, /import \{[^}]*isAccountChanged[^}]*\} from '[./]*\/shared\/edit-guard\.js'|import \{[^}]*isAccountChanged[^}]*\} from '[./]+shared\/edit-guard\.js'/, `${rel}: isAccountChanged 를 가져와요`);
    return src;
  };
  const main = guarded('public/assets/js/admin/main.js', 'if (isAccountChanged(err)) return;');
  assert.equal((main.match(/isAccountChanged\(err\)/g) || []).length, 2, 'route() 의 오류 상자와 showOpenError');
  guarded('public/assets/js/admin/pages/reports.js', 'if (isAccountChanged(err)) return;');
  guarded('public/assets/js/admin/pages/members.js', 'if (isAccountChanged(err)) return;');
  guarded('public/assets/js/admin/pages/history.js', 'if (isAccountChanged(err)) return;');
  guarded('public/assets/js/admin/pages/codes.js', 'if (isAccountChanged(err)) return;');
  guarded('public/assets/js/admin/pages/dashboard.js', 'if (isAccountChanged(err)) return;');
  guarded('public/assets/js/admin/form-builder.js', 'if (isAccountChanged(err)) return;');
  const posts = guarded('public/assets/js/admin/pages/posts.js', '!isAccountChanged(err)');
  assert.ok(posts.includes('const listFailed = (err) =>'));
});

test('[9b-4][소스 확인] approvals.js and posts.js: account_changed does not trigger the redraw after a failed second step or a list read failure', () => {
  assert.ok(page('approvals').includes('if (!isAccountChanged(err)) reload(); return;'));
  const posts = page('posts');
  assert.ok(posts.includes('!isAccountChanged(err) && (wrote || isConflictError(err)'));
  assert.ok(posts.includes('const listFailed = (err) => { if (!isAccountChanged(err))'));
});

test('[9b-4][소스 확인] the nine screens that re-read after a write call rereadAfterWrite (the one place that skips the account lock)', () => {
  for (const name of ['admins', 'members', 'reports', 'venues', 'inquiries', 'history', 'content', 'settings', 'posts']) {
    assert.ok(page(name).includes('rereadAfterWrite('), `${name}.js 는 쓰기 뒤 다시 읽기를 rereadAfterWrite 로 해요`);
  }
});

test('[9b-3] frozenNotice says the screen is old for already_suspended / already_active (409 stale), not a generic failure', () => {
  for (const code of ['already_suspended', 'already_active']) {
    const msg = frozenNotice({ status: 409, code });
    assert.equal(msg, FROZEN_CHANGED_MESSAGE);
  }
});

test('[9b-3][소스 확인] members.js: the suspend/unsuspend refusal freezes the window with its typed reason through isStaleRefusal, and the report-handling window (reports.js) does the same', () => {
  const m = page('members');
  assert.ok(m.includes('if (isStaleRefusal(err)) { freezeWithNotice(dlg.querySelector(\'.modal-inner\'), lock, err);'));
  assert.ok(page('reports').includes('if (isStaleRefusal(err)) { freezeWithNotice(f, lock, err);'));
});

test('[9b-2] usageDialogText with a lead line (usage_changed): the "changed meanwhile" sentence comes first and the new places are listed from the lists', () => {
  const t = usageDialogText({ message: '그 사이 이 이미지를 쓰는 곳이 바뀌었어요. 다시 확인해 주세요.', usage: ['공지 글'], usageMaybe: [], usageToken: 'abc' }, '그 사이 이 이미지를 쓰는 곳이 바뀌었어요. 다시 확인해 주세요.');
  assert.ok(t.message.startsWith('그 사이 이 이미지를 쓰는 곳이 바뀌었어요.'));
  assert.ok(t.message.includes('사용 중인 이미지예요: 공지 글'));
  assert.equal(t.message.split('그 사이 이 이미지를 쓰는 곳이 바뀌었어요').length - 1, 1, '같은 문장을 두 번 쓰지 않아요');
  assert.equal(t.title, '사용 중인 이미지예요');
});

test('[9b-2][소스 확인] media.js: usage_changed re-asks with the server sentence as lead and the NEW usageToken (taken again at the top of the loop)', () => {
  const del = slice(page('media'), "const d = ev.target.closest('[data-del]')", '\n  });');
  assert.ok(del.includes('lead = forceErr.message') && del.includes('usageDialogText(info, lead)'));
  assert.ok(del.indexOf('const usageToken = info?.usageToken') > del.indexOf('for (;;)'), '반복마다 새 usageToken 을 잡아요');
});

test('[9b-1][소스 확인] media.js: a card whose usage is unknown (usageMaybe only) does not say "사용하지 않음" (that would promise something the server cannot check)', () => {
  const src = page('media');
  assert.ok(src.includes("m.usageMaybe?.length ? '사용 여부를 확인할 수 없어요' : '사용하지 않음'"));
});

// ================================================================== 고침 9차-c
import { reconcileSaved } from '../public/shared/settings-form.js';

test('[9c-1] reconcileSaved: two super admins — the screen of A (limit 3) saves only the rate, B had changed the limit to 5 meanwhile; the base becomes the server values, and the limit is reported as changed by someone else', () => {
  const baseOfA = { demo_mode: true, demo_accept_rate: 0.5, interest_daily_limit: 3, birth_year_min: 1990, birth_year_max: 2006, verify_mode: 'demo' };
  const sentByA = { demo_accept_rate: 0.7 };
  const serverAfter = { ...baseOfA, demo_accept_rate: 0.7, interest_daily_limit: 5 };
  const out = reconcileSaved(baseOfA, Object.keys(sentByA), serverAfter);
  assert.deepEqual(out.base, serverAfter);
  assert.deepEqual(out.changedByOthers, ['interest_daily_limit']);
  assert.deepEqual(out.labels, ['하루 관심 표시 한도']);
  // 저장 뒤의 기준값은 서버의 지금 값과 같다: 칸을 서버 값(5)으로 채우면 (화면이 fillForm 으로 하는 일) 다음 저장에서 바뀐 칸이 없다.
  assert.deepEqual(changedSettings(serverAfter, out.base), {}, '서버 값으로 채운 칸은 바뀐 칸이 아니에요');
  assert.equal(out.base.interest_daily_limit, 5);
  const staleBoxes = { ...serverAfter, interest_daily_limit: 3 };
  assert.deepEqual(changedSettings(staleBoxes, out.base), { interest_daily_limit: 3 }, '칸을 안 채우면 옛 3 이 바뀐 칸으로 잡힌다 (이번에 고친 모양)');
});

test('[9c-1] reconcileSaved: nothing changed by others -> empty list; the keys I sent are never reported; a missing base counts every other key as changed', () => {
  const base = { demo_mode: false, demo_accept_rate: 0.5 };
  assert.deepEqual(reconcileSaved(base, ['demo_mode'], { demo_mode: true, demo_accept_rate: 0.5 }).changedByOthers, []);
  assert.deepEqual(reconcileSaved(undefined, ['demo_mode'], { demo_mode: true, demo_accept_rate: 0.5 }).changedByOthers, ['demo_accept_rate']);
});

test('[9c-1][소스 확인] settings.js: after a successful save the base and the boxes both take the server values, and a value someone else changed is announced', () => {
  const src = page('settings');
  assert.match(src, /import \{[^}]*reconcileSaved[^}]*\} from '\.\.\/\.\.\/\.\.\/\.\.\/shared\/settings-form\.js'/);
  const ok = slice(src, "const r = await api('/api/admin/settings'", '} catch (err) {');
  assert.ok(ok.includes('reconcileSaved(base, Object.keys(changed), r.settings)'));
  assert.ok(ok.includes('fillForm(base)'), '칸도 서버 값으로 채운다');
  before(ok, 'reconcileSaved(', 'fillForm(base)');
  assert.ok(ok.includes('다른 관리자가 바꾼 값이 반영됐어요'));
  assert.ok(!ok.includes('base = { ...base, ...r.settings }'), '기준값만 바꾸고 칸은 그대로 두던 옛 모양');
});

test('[9c-1][소스 확인] sweep: the only screen that replaced its base by a server answer while leaving the boxes alone was settings; the other save paths redraw from the server or take only their own new stamp', () => {
  // 글: 저장 응답으로 p = r.post 를 받은 뒤 편집창을 서버 글로 다시 그린다 (reopen)
  const posts = page('posts');
  assert.ok(slice(posts, 'p = r.post;', 'finally').includes('await reopen()'));
  // 홈페이지 편집·메뉴·디자인: 서버가 돌려주는 것은 새 updatedAt 하나뿐이고, 같은 draft 를 통째로 보낸 것이라 칸과 어긋나지 않는다
  for (const name of ['content', 'menus', 'design']) assert.ok(page(name).includes('data.draft.updatedAt = r.updatedAt;'), name);
  // 문의: 바꾼 칸(상태)만 보내고 새 updatedAt 하나만 받는다
  assert.ok(page('inquiries').includes('s.dataset.base = String(res.updatedAt)'));
  // 장소·신고: 저장하면 창을 닫고 서버 목록을 다시 읽는다
  for (const name of ['venues', 'reports']) assert.ok(/dlg\.close\(\);\n\s+await reread\(\)/.test(page(name)), name);
  // 미디어: 보낸 칸의 값만 saved 에 넣는다 (서버가 다른 값을 돌려주는 칸이 없다)
  assert.ok(page('media').includes('saved.set(f.id, stored)'));
});

test('[9c-2][소스 확인] admin/main.js: once the screen is locked for an account change, route() draws nothing (the back button does not blank the body nor put a spinner over the typed text)', () => {
  const src = read('public/assets/js/admin/main.js');
  assert.match(src, /import \{[^}]*\bisAccountLocked\b[^}]*\} from '\.\.\/common\/api\.js'/);
  const route = slice(src, 'async function route()', 'let key =');
  before(route, 'if (isAccountLocked()) return;', 'views.enter()', '잠기면 화면 번호를 올리기 전에 돌아가요');
  before(src, 'async function route()', "main.innerHTML = '<div class=\"app-loading\">");
});

test('[9c-2] account-lock: drop, dragover and paste are blocked at the capture phase outside the banner too (the file-upload ways in)', async () => {
  const { lockForAccountChange } = await import('../public/assets/js/common/account-lock.js');
  const listeners = [];
  const node = (tag) => ({ tagName: tag, attrs: {}, children: [], style: {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener() {}, append(...c) { this.children.push(...c); }, prepend(c) { this.children.unshift(c); } });
  const doc = { createElement: node, querySelectorAll: () => [], body: node('body'), documentElement: { dataset: {} }, addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }) };
  assert.equal(lockForAccountChange('문장입니다.', doc), true);
  for (const type of ['drop', 'dragover', 'paste']) {
    const mine = listeners.filter((l) => l.type === type && l.capture === true);
    assert.ok(mine.length >= 1, `${type} 를 캡처 단계에서 막아요`);
    const ev = { target: { closest: () => null }, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() {} };
    mine.forEach((l) => l.fn(ev));
    assert.equal(ev.prevented && ev.stopped, true, `${type}: 안내 밖은 막아요`);
  }
});

test('[9c-3] actorQuery / withActor: the address of a download carries the account the screen was opened with, set once, and nothing before it is known', async () => {
  const { actorQuery, withActor, setActor } = await import('../public/assets/js/common/api.js?case=actor');
  assert.equal(actorQuery(), '');
  assert.equal(withActor('/api/admin/backup'), '/api/admin/backup');
  setActor('a7');
  setActor('a9'); // 첫 값만 받는다
  assert.equal(actorQuery(), '_actor=a7');
  assert.equal(withActor('/api/admin/backup'), '/api/admin/backup?_actor=a7');
  assert.equal(withActor('/api/admin/backup?members=1'), '/api/admin/backup?members=1&_actor=a7');
  assert.equal(withActor('/api/admin/backup/files/' + encodeURIComponent('a b.json')), '/api/admin/backup/files/a%20b.json?_actor=a7');
});

test('[9c-3][소스 확인] every address that goes to /api without api() (links, forms, window.open, location) carries the account: backup.js builds its three download links with withActor; no other raw /api address exists in public/', () => {
  const backup = page('backup');
  assert.match(backup, /import \{[^}]*\bwithActor\b[^}]*\} from '\.\.\/\.\.\/common\/api\.js'/);
  assert.ok(backup.includes('href="${withActor(\'/api/admin/backup\')}"'));
  assert.ok(backup.includes('href="${withActor(\'/api/admin/backup/db\')}"'));
  assert.ok(backup.includes('href="${withActor(`/api/admin/backup/files/${encodeURIComponent(f.name)}`)}"'));
  assert.ok(backup.includes("withActor(ev.target.checked ? '/api/admin/backup?members=1' : '/api/admin/backup')"));
  const offenders = [];
  const walk = (dir) => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (/\.(js|html)$/.test(e.name)) {
        read(rel).split('\n').forEach((line, i) => {
          if (/(href|action|src)=["'`]\/api\//.test(line) || /(window\.open|location\.(href|assign|replace))\s*(\(|=)\s*['"`]\/api\//.test(line)) offenders.push(`${rel}:${i + 1}`);
        });
      }
    }
  };
  walk('public');
  assert.deepEqual(offenders, [], 'api() 를 지나지 않는 /api 주소는 withActor 로 감싸요');
});

test('[9c-4][소스 확인] admins.js: a role change sends the role together with the role the screen drew (baseRole), taken before waiting; a refusal re-reads the list and says so', () => {
  const src = page('admins');
  const h = slice(src, "const r = ev.target.closest('[data-role]')", 'finally { gate.end(); setBusy(false); }');
  assert.ok(h.includes('const baseRole = r.dataset.saved;'));
  before(h, 'const baseRole = r.dataset.saved;', 'gate.tryStart()');
  assert.ok(h.includes('body: { role: sent, baseRole }'));
  assert.ok(h.includes("err.code === 'admin_changed'"), 'admin_changed 는 따로 알려요');
  before(h, "err.code === 'admin_changed'", 'reloadAfterWrite()');
});

test('[9c-4][소스 확인] media.js: a saved alt text sends the text the card was drawn with (baseAlt); a 409 media_changed keeps the typed text, locks that card with a notice and is skipped by later saves', () => {
  const src = page('media');
  const save = slice(src, 'async function saveAlts()', 'let alts = Promise.resolve()');
  assert.ok(save.includes('body: { alt: f.value, baseAlt: f.saved }'));
  assert.ok(save.includes("error.code === 'media_changed'") && save.includes('markConflict(f.id, f.value)'));
  assert.ok(save.includes('held.sendable('), '잠긴 카드는 다시 보내지 않아요');
  assert.ok(src.includes('const held = createAltConflicts()'));
  assert.ok(src.includes('data-conflict-note') && src.includes('data-reread-alt'));
  assert.ok(src.includes('readOnly = on || held.locked('), '요청이 끝나도 잠근 카드는 풀리지 않아요');
  const ld = slice(src, 'async function load(', '// 입력한 값이 저장된 값과');
  assert.ok(ld.includes('freezeCard('), '목록을 다시 그려도 잠근 카드와 적은 글이 남아요');
});

test('[9c-4][소스 확인] history.js: [바로 복원 게시] sends the published version shown when the button was pressed (basePublishedVersion, taken before the confirm window); a 409 published_changed says so and re-reads the version list without redrawing the audit search', () => {
  const src = page('history');
  const h = slice(src, "const r = ev.target.closest('[data-restore]')", "if (!adm.can('audit.view')) return;");
  assert.ok(h.includes('const basePublishedVersion = publishedVersion;'));
  before(h, 'const basePublishedVersion = publishedVersion;', 'await confirmDialog(');
  assert.ok(h.includes('body: { basePublishedVersion }'));
  assert.ok(!h.slice(h.indexOf('await confirmDialog(')).includes('publishedVersion'), '확인창 뒤에는 읽지 않아요');
  assert.ok(h.includes("err.code === 'published_changed'") && h.includes('reloadVersions'));
  assert.ok(src.includes('async function reloadVersions()') && src.includes('data-versions'));
});

test('[9c-5][소스 확인] admin screens: the sentences the screens write themselves say only what the code does (closing the window re-reads; a failed re-read says so), and no screen text claims a re-read before it happened', () => {
  const eg = read('public/shared/edit-guard.js');
  assert.ok(eg.includes("FROZEN_CHANGED_MESSAGE = '그 사이 바뀌었어요. 적은 내용은 복사해 둘 수 있어요. 닫으면 목록을 다시 읽어요.'"));
  // 닫으면 읽는다고 말하는 창은 모두 닫을 때 다시 읽는다
  for (const name of ['venues', 'reports', 'members']) assert.match(page(name), /addEventListener\('close', \(\) => \{ dlg\.remove\(\); if \(lock\.frozen\) (reread|reloadAfterWrite)\(\); \}\)/, name);
  assert.ok(page('approvals').includes('if (pending) await pending; resolve(out);'));
  // 화면이 직접 쓰는 문장 가운데 '이미 읽었다' 고 말하는 문장이 없다 (서버 문장의 '목록을 새로 읽었으니' 는 서버가 바꾼다)
  for (const name of ['venues', 'reports', 'members', 'admins', 'inquiries', 'approvals']) {
    const lines = page(name).split('\n').filter((l) => !/^\s*\/\//.test(l) && /(toast|textContent|innerHTML)[^\n]*(다시 읽었|새로 읽었)/.test(l));
    assert.deepEqual(lines, [], `${name}.js`);
  }
});

test('[9c] every admin screen module and dialog-guard loads without a syntax error (the source-text tests above cannot see a broken template string)', async () => {
  for (const name of readdirSync(join(root, 'public/assets/js/admin/pages')).filter((n) => n.endsWith('.js'))) {
    await import(`../public/assets/js/admin/pages/${name}`);
  }
  await import('../public/assets/js/admin/dialog-guard.js');
  await import('../public/assets/js/admin/form-builder.js');
});

// ================================================================== 고침 9차-d
test('[9d][소스 확인] account-lock.js: the banner and its button take their look from classes (no inline color or font size), and the classes live in base.css which every screen that can show the banner loads', () => {
  const src = read('public/assets/js/common/account-lock.js');
  assert.ok(!/cssText|BANNER_STYLE/.test(src), '인라인 style 문자열이 없어요');
  assert.ok(!/#[0-9a-fA-F]{3,6}\b|font-size|rgba?\(/.test(src.replace(/\/\/.*$/gm, '')), '색·글자 크기를 코드에 쓰지 않아요');
  assert.ok(src.includes("banner.setAttribute('class', 'account-lock')"));
  assert.ok(src.includes("button.setAttribute('class', 'btn btn-ghost btn-sm')"));
  const css = read('public/assets/css/base.css');
  const rule = slice(css, '.account-lock {', '}');
  for (const needle of ['position: fixed', 'top: 0', 'left: 0', 'right: 0', 'background: var(--warn-soft)', 'color: var(--warn-ink)', 'font-size: var(--fs-md)', 'flex-wrap: wrap']) assert.ok(rule.includes(needle), needle);
  assert.ok(/border-bottom: 2px solid var\(--warn\)/.test(rule));
  // 띠를 띄울 수 있는 화면 (회원 앱·관리자·로그인·가입. 공개 홈·게시판도 api.js 를 쓰지만 계정 표시가 없어 띠가 뜨지 않는다) 은 모두 base.css 를 불러온다
  for (const html of ['public/app/index.html', 'public/admin/index.html', 'public/admin/login.html', 'public/login.html', 'public/signup.html']) {
    assert.ok(read(html).includes('href="/assets/css/base.css"'), html);
  }
});

test('[9d] contrast of the lock banner: --warn-ink on --warn-soft is at least 4.5:1 (values read from tokens.css)', () => {
  const tokens = read('public/assets/css/tokens.css');
  const hex = (name) => tokens.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))[1];
  const lum = (h) => {
    const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const [a, b] = [lum(hex('--warn-ink')), lum(hex('--warn-soft'))];
  const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  assert.ok(ratio >= 4.5, `대비 ${ratio.toFixed(2)}`);
});

// ================================================================== 고침 9차-e
test('[9e-1] createAltConflicts (a): [다시 읽기] right after the conflict sends nothing, then shows the server text and keeps my text readable', () => {
  const held = createAltConflicts();
  held.mark('7', '내가 적은 글');
  // 칸에 내 글이 남아 있고 화면이 아는 서버 글(saved)은 옛 글이다: 저장 줄세우기는 이 칸을 보내지 않는다
  const fields = [{ id: '7', value: '내가 적은 글', saved: '옛 글' }, { id: '8', value: '다른 카드 새 글', saved: '다른 카드 옛 글' }];
  assert.deepEqual(held.sendable(fields).map((x) => x.id), ['8'], '잠긴 카드는 다시 보내지 않아요');
  const r = held.release('7', '다른 관리자가 적은 글');
  assert.deepEqual(r, { value: '다른 관리자가 적은 글', saved: '다른 관리자가 적은 글', mine: '내가 적은 글' });
  assert.equal(held.has('7'), false);
  assert.deepEqual(changedFields([{ id: '7', value: r.value, saved: r.saved }]), [], '풀린 뒤의 칸은 저장할 것이 없어요');
});

test('[9e-1] createAltConflicts (b): [다시 읽기] after the list was already re-read (saved is already the server text) still sends nothing and does not overwrite the other admin', () => {
  const held = createAltConflicts();
  held.mark(7, '내가 적은 글');
  // 목록을 다시 읽어 saved 가 서버 글이 됐지만 칸에는 내 글이 그대로: 그냥 두면 '바뀐 칸' 이라 바로 덮어쓰던 모양
  const fields = [{ id: '7', value: '내가 적은 글', saved: '다른 관리자가 적은 글' }];
  assert.equal(changedFields(fields).length, 1, '잠그지 않았다면 이 칸은 바뀐 칸으로 잡혀 보내진다 (옛 오류)');
  assert.deepEqual(held.sendable(fields), [], '잠겨 있으니 보내지 않는다');
  const r = held.release('7', '다른 관리자가 적은 글');
  assert.equal(r.value, '다른 관리자가 적은 글');
  assert.equal(r.mine, '내가 적은 글');
  assert.deepEqual(held.sendable(fields.map((x) => ({ ...x, value: r.value }))), fields.map((x) => ({ ...x, value: r.value })));
});

test('[9e-1] createAltConflicts: when the typed text equals the server text nothing is kept; releasing an id that is not held, or with no server text (the image is gone), is harmless (the typed text comes back)', () => {
  const held = createAltConflicts();
  held.mark('1', '같은 글');
  assert.equal(held.release('1', '같은 글').mine, '');
  assert.deepEqual(held.release('9', '글'), { value: '글', saved: '글', mine: '' });
  held.mark('2', '적은 글');
  assert.deepEqual(held.release('2', undefined), { gone: true, mine: '적은 글' }, '서버에 그 이미지가 없으면 적은 글을 돌려준다');
  assert.deepEqual(held.ids(), []);
});

test('[9e-1][소스 확인] media.js: [다시 읽기] does not send the text of the held card before it reads (the held card stays out of the save queue until the list is drawn; unsaved texts of other cards are still saved first), reads the list, shows the server text, and keeps my text readable below the box; a failed read keeps the lock', () => {
  const src = page('media');
  assert.ok(src.includes('const held = createAltConflicts()'));
  const click = slice(src, "const reread = ev.target.closest('[data-reread-alt]')", 'const dismiss');
  assert.ok(click.includes('run(() => rereadAlt('), '다시 읽기도 run 을 지난다: run 이 먼저 저장 줄을 돌려 다른 카드의 바뀐 글을 저장한다');
  const saveFn = slice(src, 'async function saveAlts()', 'let alts = Promise.resolve()');
  assert.ok(saveFn.includes('held.sendable('), '저장 줄은 잠긴 카드를 뺀 칸만 보낸다');
  assert.ok(!click.includes('held.release'), '누르자마자 잠금을 풀지 않아요 (풀면 저장 줄이 내 글을 보낸다)');
  const fn = slice(src, 'async function rereadAlt(', '\n  }\n');
  assert.ok(fn.includes('load([id])'), '다시 읽을 때 이 카드만 푼다');
  const ld = slice(src, 'async function load(', '// 입력한 값이 저장된 값과');
  assert.ok(ld.includes('held.release('));
  assert.ok(ld.includes('data-mine-note') && ld.includes('내가 적었던 글'));
  before(ld, 'saved.set(String(m.id), m.alt)', 'held.release(');
  assert.ok(src.includes('data-mine-note'));
});

test('[9f] altRunVerdict: while any card is locked by a conflict, [삭제] and upload do not run; [다시 읽기] does (it only reads); a save failure that is not a conflict stops everything', () => {
  // ① 이번 증상 그대로: 앞선 저장(칸을 떠날 때)이 카드를 잠갔고, 이번 저장은 보낼 칸이 없어 ok 다
  assert.equal(altRunVerdict({ saveResult: { ok: true, count: 0 }, heldCount: 1, isReread: false }), 'held');
  // ② 이번 저장이 충돌을 만났다
  assert.equal(altRunVerdict({ saveResult: { ok: false, conflict: true, count: 0 }, heldCount: 1, isReread: false }), 'held');
  assert.equal(altRunVerdict({ saveResult: { ok: false, conflict: true, count: 0 }, heldCount: 0, isReread: false }), 'held', '잠금 수를 못 읽었어도 충돌이면 멈춘다');
  // ③ 잠긴 카드가 있어도, 방금 새로 충돌했어도 [다시 읽기] 는 간다
  assert.equal(altRunVerdict({ saveResult: { ok: true, count: 0 }, heldCount: 2, isReread: true }), 'go');
  assert.equal(altRunVerdict({ saveResult: { ok: false, conflict: true, count: 0 }, heldCount: 2, isReread: true }), 'go');
  // ④ 충돌이 아닌 저장 실패는 [다시 읽기] 도 멈춘다 (다시 그리면 그 칸의 글이 사라진다)
  const failed = { ok: false, count: 0, error: new Error('x') };
  assert.equal(altRunVerdict({ saveResult: failed, heldCount: 0, isReread: true }), 'failed');
  assert.equal(altRunVerdict({ saveResult: failed, heldCount: 0, isReread: false }), 'failed');
  assert.equal(altRunVerdict({ saveResult: failed, heldCount: 3, isReread: false }), 'failed');
  // ⑤ 잠긴 카드 0, 저장 ok -> 간다
  assert.equal(altRunVerdict({ saveResult: { ok: true, count: 1 }, heldCount: 0, isReread: false }), 'go');
  assert.equal(altRunVerdict({ saveResult: { ok: true, count: 0 }, heldCount: 0, isReread: true }), 'go');
});

test('[9f] altRunVerdict with createAltConflicts: the card is locked by a save that finished before the press; the next press finds nothing to send, yet the verdict is still "held" until the card is released', () => {
  const held = createAltConflicts();
  held.mark('7', '내가 적은 글');
  const toSend = held.sendable([{ id: '7', value: '내가 적은 글', saved: '옛 글' }]);
  assert.deepEqual(toSend, [], '보낼 칸이 없다 → 저장 결과는 ok');
  assert.equal(altRunVerdict({ saveResult: { ok: true, count: 0 }, heldCount: held.ids().length, isReread: false }), 'held');
  held.release('7', '서버 글');
  assert.equal(altRunVerdict({ saveResult: { ok: true, count: 0 }, heldCount: held.ids().length, isReread: false }), 'go', '풀린 뒤에는 다시 된다');
});

test('[9f][소스 확인] media.js: run() decides after the save queue has finished, from the state of the held cards (not only the result of one save); only [다시 읽기] passes while a card is held; the message tells what to do', () => {
  const src = page('media');
  assert.match(src, /import \{[^}]*\baltRunVerdict\b[^}]*\} from '\.\.\/\.\.\/\.\.\/\.\.\/shared\/edit-guard\.js'/);
  const run = slice(src, 'async function run(task', '\n  }\n');
  assert.ok(run.includes('altRunVerdict({ saveResult: first, heldCount: held.ids().length, isReread: reread })'));
  before(run, 'await queueSave()', 'altRunVerdict(', '저장 줄을 기다린 뒤에 잠긴 카드를 본다 (방금 끝난 저장이 만든 잠금도 잡는다)');
  before(run, "verdict === 'held'", 'await task()', '멈춤 판정이면 하려던 일 앞에서 돌아간다');
  assert.ok(run.includes('다른 관리자가 바꾼 대체 텍스트 카드가 잠겨 있어서 하려던 일은 하지 않았어요. 그 카드의 [다시 읽기]를 누른 뒤 다시 해 주세요.'));
  assert.ok(run.includes("verdict === 'failed'") && run.includes('ALT_STOP_MESSAGE'));
  assert.ok(src.includes('run(() => rereadAlt(reread.dataset.rereadAlt), { reread: true })'), '[다시 읽기] 만 reread 로 부른다');
  assert.equal((src.match(/\{ reread: true \}/g) || []).length, 1);
  const save = slice(src, 'async function saveAlts()', 'let alts = Promise.resolve()');
  assert.ok(save.includes('conflict = true') && save.includes('conflict, count }'));
  assert.ok(save.indexOf('error.status === 404') > save.indexOf("error.code === 'media_changed'"), '404 는 이어 간다');
  const change = slice(src, "main.addEventListener('change'", "main.addEventListener('click'");
  assert.ok(change.includes('r.conflict'), '칸을 떠날 때의 저장도 충돌을 오류 객체 없이 다룬다');
});

test('[9e-3] storedAlt trims like the server does, so the next baseAlt equals the stored text (no false 409 for a text with spaces around)', () => {
  assert.equal(storedAlt('  고양이 사진  '), '고양이 사진');
  assert.equal(storedAlt(''), '');
  assert.equal(storedAlt(undefined), '');
  // 앞뒤 빈칸이 있는 글을 저장한 뒤 그 글을 baseAlt 로 다시 보내면 서버의 trim 한 글과 달라 거짓 409 가 났다
  const typed = ' 고양이 ';
  const serverStores = typed.trim();
  assert.notEqual(typed, serverStores);
  assert.equal(storedAlt(typed), serverStores);
});

test('[9e-3][소스 확인] media.js: after a successful save, saved and the box take the stored (trimmed) text; the box is only rewritten if the admin did not type more meanwhile', () => {
  const src = page('media');
  const save = slice(src, 'async function saveAlts()', 'let alts = Promise.resolve()');
  assert.ok(save.includes("const stored = typeof res?.alt === 'string' ? res.alt : storedAlt(f.value)"), '서버가 돌려준 alt 가 먼저, 없으면 화면이 같은 규칙으로 뗀다');
  assert.ok(save.includes('saved.set(f.id, stored)'));
  assert.ok(!save.includes('saved.set(f.id, f.value)'));
  assert.ok(save.includes('el.value === f.value'), '그 사이 더 적은 글을 덮지 않아요');
});

test('[9e-4][소스 확인] admin/main.js: on a locked screen the back button neither asks the leave question nor clears the unsaved mark; it only puts the address back', () => {
  const src = read('public/assets/js/admin/main.js');
  const pop = slice(src, "window.addEventListener('popstate'", '\n});');
  assert.ok(pop.includes('isAccountLocked()'));
  before(pop, 'isAccountLocked()', 'canLeave(', '잠겼으면 확인창보다 먼저 돌아가요');
  before(pop, 'isAccountLocked()', 'adm.dirty = false', '변경 표시를 지우지 않아요');
  assert.ok(pop.includes("history.pushState({}, '', currentUrl)"));
});


// ================================================================== 고침 10차 (관리자 화면)
import { readNumberBox, readSettingsForm } from '../public/shared/settings-form.js';
import { logoutVerdict, LOGOUT_FAILED_MESSAGE, LOGOUT_REFUSED_MESSAGE } from '../public/shared/edit-guard.js';

const ACCOUNT_COPY_NOTE = '적던 글이 있으면 새로 고치기 전에 복사해 두세요.';
let apiCase10 = 0;

test('[10-1] api(): a 409 data_restored locks the screen like account_changed (same lock, the error keeps the server code and sentence), and later calls are refused without any request', async () => {
  const realFetch = globalThis.fetch;
  const realDoc = globalThis.document;
  try {
    globalThis.document = undefined; // 띠 그리기는 따로 시험한다. 여기서는 잠금 판단만 본다
    const calls = [];
    globalThis.fetch = async (path, init) => {
      calls.push({ path, init });
      return { ok: false, status: 409, text: async () => JSON.stringify({ error: 'data_restored', message: '이 화면을 연 뒤 데이터가 백업으로 되돌려졌어요. 화면을 새로 고쳐 주세요.' }) };
    };
    const { api, setActor, isAccountLocked } = await import(`../public/assets/js/common/api.js?case10=${++apiCase10}`);
    setActor('a1.abcdef123456');
    assert.equal(isAccountLocked(), false);
    await assert.rejects(() => api('/api/admin/media'), (e) => e.status === 409 && e.code === 'data_restored' && e.message.includes('백업으로 되돌려졌어요'));
    assert.equal(isAccountLocked(), true);
    await assert.rejects(() => api('/api/admin/media'), (e) => e.code === 'data_restored');
    assert.equal(calls.length, 1, '잠긴 뒤에는 요청이 나가지 않아요');
    assert.equal(calls[0].init.headers['X-Sumbada-Actor'], 'a1.abcdef123456', '서버가 준 계정 표시를 그대로 보낸다');
  } finally { globalThis.fetch = realFetch; globalThis.document = realDoc; }
});

test('[10-1] api(): a 409 account_changed still locks, and a 409 with any other code does not', async () => {
  const realFetch = globalThis.fetch;
  const realDoc = globalThis.document;
  try {
    globalThis.document = undefined;
    let code = 'post_changed';
    globalThis.fetch = async () => ({ ok: false, status: 409, text: async () => JSON.stringify({ error: code, message: '문장' }) });
    const { api, isAccountLocked } = await import(`../public/assets/js/common/api.js?case10=${++apiCase10}`);
    await assert.rejects(() => api('/api/admin/x'), (e) => e.code === 'post_changed');
    assert.equal(isAccountLocked(), false);
    code = 'account_changed';
    await assert.rejects(() => api('/api/admin/x'), (e) => e.code === 'account_changed');
    assert.equal(isAccountLocked(), true);
  } finally { globalThis.fetch = realFetch; globalThis.document = realDoc; }
});

test('[10-1] the lock banner says the server sentence and then asks to copy what was being typed (both codes)', async () => {
  const { lockForAccountChange } = await import('../public/assets/js/common/account-lock.js?case10=banner');
  const node = (tag) => ({ tagName: tag, attrs: {}, children: [], style: {}, textContent: '', setAttribute(k, v) { this.attrs[k] = v; }, addEventListener() {}, append(...c) { this.children.push(...c); }, prepend(c) { this.children.unshift(c); } });
  for (const sentence of ['이 화면을 연 뒤 다른 계정으로 로그인됐어요. 화면을 새로 고쳐 주세요.', '이 화면을 연 뒤 데이터가 백업으로 되돌려졌어요. 화면을 새로 고쳐 주세요.']) {
    const doc = { createElement: node, querySelectorAll: () => [], body: node('body'), documentElement: { dataset: {} }, addEventListener() {} };
    assert.equal(lockForAccountChange(sentence, doc), true);
    const text = doc.body.children[0].children[0].textContent;
    assert.equal(text, `${sentence} ${ACCOUNT_COPY_NOTE}`);
  }
});

test('[10-1] isAccountChanged is true for account_changed and data_restored (409 only); the guards built on it treat data_restored like the account lock', () => {
  assert.equal(isAccountChanged({ status: 409, code: 'data_restored' }), true);
  assert.equal(isAccountChanged({ status: 409, code: 'account_changed' }), true);
  assert.equal(isAccountChanged({ status: 400, code: 'data_restored' }), false);
  assert.equal(isAccountChanged({ status: 409, code: 'post_changed' }), false);
  assert.equal(isConflictError({ status: 409, code: 'data_restored' }), false);
  assert.equal(isStaleRefusal({ status: 409, code: 'data_restored' }), false);
});

test('[10-1] rereadAfterWrite: a data_restored refusal draws nothing, like account_changed', async () => {
  const calls = [];
  const ok = await rereadAfterWrite(async () => { throw Object.assign(new Error('x'), { status: 409, code: 'data_restored' }); }, (m) => calls.push(m));
  assert.equal(ok, false);
  assert.deepEqual(calls, []);
});

test('[10-1][소스 확인] admin/main.js: the account tag is the one the server gives in /me (actor), never built from the number; no other screen builds a tag', () => {
  const src = read('public/assets/js/admin/main.js');
  assert.ok(src.includes('setActor(me.actor)'));
  assert.ok(!/setActor\('a'/.test(src) && !src.includes("'a' + me.admin.id"));
  for (const rel of ['public/assets/js/admin/login.js', 'public/assets/js/admin/dialog-guard.js']) assert.ok(!read(rel).includes('setActor('), rel);
  const grep = [];
  const walk = (dir) => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith('.js') && /setActor\(\s*['"`]a/.test(read(rel))) grep.push(rel);
    }
  };
  walk('public/assets/js/admin');
  assert.deepEqual(grep, []);
});

test('[10-1][소스 확인] backup.js: after a successful restore the result stays on screen with "되돌렸어요. 화면을 새로 고쳐 주세요." and a [새로 고침] button, no request is sent afterwards (no ctx.navigate, no refreshStatus), the form stays frozen and menu moves load the page anew', () => {
  const src = page('backup');
  const ok = slice(src, "const r = await api('/api/admin/backup/restore'", '} catch (err)');
  assert.ok(ok.includes('되돌렸어요. 화면을 새로 고쳐 주세요.'));
  assert.ok(ok.includes('r.restoredTables.length') && ok.includes('r.preRestoreFile'), '되돌린 표 수와 직전 백업 파일 이름을 남긴다');
  assert.ok(ok.includes('data-reload') && ok.includes('lock.freeze()'));
  assert.ok(ok.includes('adm.reloadNeeded = true'));
  assert.ok(!ok.includes('ctx.navigate') && !ok.includes('refreshStatus'), '성공 뒤 새 요청을 보내지 않는다');
  assert.ok(src.includes('location.reload()'));
  const main = read('public/assets/js/admin/main.js');
  const nav = slice(main, 'export function navigate(', '\nasync function route()');
  assert.ok(nav.includes('adm.reloadNeeded') && nav.includes('location.assign('), '메뉴 이동은 화면을 새로 읽는다');
  const route = slice(main, 'async function route()', 'let key =');
  assert.ok(route.includes('adm.reloadNeeded') && route.includes('location.reload()'));
});

test('[10-2] logoutVerdict: success and 401 leave; the two screen locks stay; no answer or a 5xx (a connection problem or a server error) is retry; any other 4xx the server refused (e.g. 403 csrf of an old tab) says to refresh (refresh)', () => {
  assert.equal(logoutVerdict(null), 'leave');
  assert.equal(logoutVerdict({ status: 401, code: 'admin_login_required' }), 'leave');
  assert.equal(logoutVerdict({ status: 409, code: 'account_changed' }), 'stay');
  assert.equal(logoutVerdict({ status: 409, code: 'data_restored' }), 'stay');
  assert.equal(logoutVerdict({ status: 0, code: 'network' }), 'retry');
  assert.equal(logoutVerdict(new Error('응답 없음')), 'retry', '상태가 없는 오류');
  assert.equal(logoutVerdict({ status: 500, code: 'error' }), 'retry');
  assert.equal(logoutVerdict({ status: 503, code: 'error' }), 'retry');
  assert.equal(logoutVerdict({ status: 403, code: 'csrf' }), 'refresh');
  assert.equal(logoutVerdict({ status: 400, code: 'x' }), 'refresh');
  assert.equal(logoutVerdict({ status: 409, code: 'other' }), 'refresh');
  assert.equal(LOGOUT_FAILED_MESSAGE, '로그아웃하지 못했어요. 연결을 확인하고 다시 눌러 주세요.');
  assert.equal(LOGOUT_REFUSED_MESSAGE, '로그아웃하지 못했어요. 화면을 새로 고친 뒤 다시 눌러 주세요.');
});

test('[10-2][소스 확인] admin/main.js [로그아웃]: only the leave branch goes to the login page (the one place); retry and refresh each toast their own sentence and free the button; stay does nothing', () => {
  assert.match(read('server/routes/admin/auth.js'), /r\.post\('\/logout', requireAdmin\(\)/, '로그아웃도 계정 확인을 지난다');
  const src = read('public/assets/js/admin/main.js');
  const out = slice(src, "$('[data-logout]', root)", "\n  $('[data-menu]'");
  assert.ok(out.includes('logoutVerdict('));
  assert.ok(!out.includes('finally'));
  // 갈래는 한 줄씩이다: 줄 앞 공백을 뺀 첫 글자가 `if (verdict === '<갈래>')` 인 줄이 그 갈래다.
  const branch = (v) => {
    const lines = out.split('\n').filter((l) => l.trim().startsWith(`if (verdict === '${v}')`));
    assert.equal(lines.length, 1, `'${v}' 갈래가 한 줄이어야 해요`);
    return lines[0];
  };
  const count = (text, piece) => text.split(piece).length - 1;
  // leave: 이동은 이 갈래 안에서 한 번뿐이다 (조각 전체에 이동하는 글이 하나, 그것이 leave 줄 안).
  const leave = branch('leave');
  assert.equal(count(out, "location.href = '/admin/login'"), 1, '이동하는 곳은 한 곳');
  assert.ok(leave.includes("location.href = '/admin/login'") && leave.includes('return'));
  assert.ok(!/location\.(assign|replace|reload)/.test(out), '다른 이동 방법도 없다');
  assert.ok(!leave.includes('toast(') && !leave.includes('.disabled'), 'leave 는 알리지도 단추를 풀지도 않는다');
  // retry: 자기 문장(연결 확인)으로 알리고 단추를 푼다.
  const retry = branch('retry');
  assert.ok(retry.includes('toast(LOGOUT_FAILED_MESSAGE') && retry.includes('.disabled = false'));
  assert.ok(!retry.includes('LOGOUT_REFUSED_MESSAGE') && !retry.includes('location.'));
  // refresh: 자기 문장(새로 고침 안내)으로 알리고 단추를 푼다.
  const refresh = branch('refresh');
  assert.ok(refresh.includes('toast(LOGOUT_REFUSED_MESSAGE') && refresh.includes('.disabled = false'));
  assert.ok(!refresh.includes('LOGOUT_FAILED_MESSAGE') && !refresh.includes('location.'));
  // stay (화면 잠금): 갈래가 없다. 단추를 푸는 곳과 알리는 곳은 retry·refresh 의 두 줄뿐이라, stay 에서는 아무것도 하지 않는다.
  assert.ok(!out.includes("'stay'"), 'stay 갈래를 두지 않는다');
  assert.equal(count(out, '.disabled = false'), 2, '단추를 푸는 곳은 retry·refresh 두 곳뿐');
  assert.equal(count(out, 'toast('), 2, '알리는 곳은 retry·refresh 두 곳뿐');
});

test('[10-3][소스 확인] history.js: the "게시 중" mark and basePublishedVersion come only from the publishedVersion of the one versions answer; the draft state is read from /content without using its published number', () => {
  const src = page('history');
  assert.ok(src.includes('publishedVersion'));
  assert.ok(!/published\.version|published = c\.published|\{ published,/.test(src), '/content 의 게시 번호를 쓰지 않는다');
  assert.ok(src.includes('const basePublishedVersion = publishedVersion;'));
  before(src.slice(src.indexOf("data-restore]')")), 'const basePublishedVersion = publishedVersion;', 'await confirmDialog(', '확인창 앞에서 잡는다');
  const re = slice(src, 'async function reloadVersions()', '\n  }\n');
  assert.ok(re.includes('publishedVersion = v.publishedVersion'));
  assert.ok(!re.includes('c.published'));
  const first = slice(src, "let { items, publishedVersion } = await api('/api/admin/content/versions')", 'const canPublish');
  assert.ok(first.includes('publishedVersion'));
});

test('[10-4] createAltConflicts: locked(id) is true from startSaving until finishSaving of that card, and a card locked by a conflict stays locked after its request ends', () => {
  const held = createAltConflicts();
  const batch = [{ id: '5', value: '보낸 글', saved: '옛 글' }, { id: '6', value: '다른 글', saved: '옛' }];
  assert.equal(held.locked('5'), false);
  held.startSaving(batch);
  assert.equal(held.locked('5'), true);
  assert.equal(held.locked(6), true);
  assert.equal(held.locked('7'), false);
  held.finishSaving('5');
  assert.equal(held.locked('5'), false, '성공하면 풀린다');
  assert.equal(held.locked('6'), true, '다른 칸의 요청은 아직 가 있다');
  held.mark('6', '다른 글');
  held.finishSaving('6');
  assert.equal(held.locked('6'), true, '충돌로 잠긴 칸은 요청이 끝나도 잠긴 채다');
  assert.equal(held.has('6'), true);
  assert.deepEqual(held.sendable(batch).map((f) => f.id), ['5'], '저장 중이라는 것이 보내기 목록을 바꾸지는 않는다');
});

test('[10-4][소스 확인] media.js: the fields of a batch are locked before the first request and freed one by one when each answer is in (success frees it, 409 and 404 turn it into the locked or the deleted card with the text that was sent)', () => {
  const src = page('media');
  const save = slice(src, 'async function saveAlts()', 'let alts = Promise.resolve()');
  assert.ok(save.includes('held.startSaving('));
  before(save, 'held.startSaving(', 'await api(', '요청을 보내기 전에 잠근다');
  assert.ok(save.includes('held.finishSaving(f.id)'));
  assert.ok(save.includes('applyLock()'));
  assert.ok(src.includes('held.locked(el.dataset.alt)'), '칸 잠금은 저장 중인 칸도 포함한다');
  assert.ok(!src.includes('readOnly = on || held.has('));
});

test('[10-5] createAltConflicts.release: when the server list no longer has the image the card is not dropped — the typed text comes back so the screen can keep it in a "deleted meanwhile" card', () => {
  const held = createAltConflicts();
  held.mark('3', '적은 글');
  assert.deepEqual(held.release('3', undefined), { gone: true, mine: '적은 글' });
  assert.equal(held.has('3'), false);
  assert.deepEqual(held.release('4', undefined), { gone: true, mine: '' }, '잠기지 않은 번호는 글이 없다');
});

test('[10-5][소스 확인] media.js: a held card whose image is gone becomes a "deleted meanwhile" card with the typed text (from [다시 읽기] of that card or of another one); the server-text toast shows only when server text was shown', () => {
  const src = page('media');
  const ld = slice(src, 'async function load(', '// 입력한 값이 저장된 값과');
  assert.ok(!ld.includes('held.release(id, undefined); //'), '글을 버리던 옛 길');
  assert.equal((ld.match(/retireToGone\(/g) || []).length, 2, '[다시 읽기] 의 카드와 다른 잠긴 카드 둘 다');
  assert.ok(src.includes('function retireToGone('));
  const fn = slice(src, 'function retireToGone(', '\n  }\n');
  assert.ok(fn.includes('gone.set(') && fn.includes('goneCardHtml(') && fn.includes('r.mine'));
  assert.ok(fn.includes('그 사이 삭제됐어요') || fn.includes('그 사이 삭제됐어'));
  const re = slice(src, 'async function rereadAlt(', '\n  }\n');
  assert.ok(re.includes('gone.has(String(id))'));
  before(re, 'gone.has(String(id))', "'서버의 지금 글을 보여 드려요.'");
});

test('[10-6] usageDialogText prints the usage strings the server gave as they are (nothing shortened or left out), also after a usage_changed', () => {
  const usage = ['게시글 #3 공지 (공개 중)', '게시글 #9 임시 (비공개)', '홈페이지 초안', '홈페이지 승인 대기 보관본'];
  const body = { error: 'in_use', message: `사용 중인 이미지예요: ${usage.join(', ')}`, usage, usageMaybe: [] };
  const a = usageDialogText(body);
  for (const u of usage) assert.ok(a.message.includes(u), u);
  const b = usageDialogText({ usage, usageMaybe: [], message: '그 사이 이 이미지를 쓰는 곳이 바뀌었어요. 다시 확인해 주세요.' }, '그 사이 이 이미지를 쓰는 곳이 바뀌었어요. 다시 확인해 주세요.');
  for (const u of usage) assert.ok(b.message.includes(u), `lead: ${u}`);
  const c = usageDialogText({ usage, usageMaybe: [] });
  for (const u of usage) assert.ok(c.message.includes(u), `no message: ${u}`);
});

test('[10-7] readNumberBox: an empty or blank box is "no value" (null), not 0; a number is read as a number; text that is not a number is null', () => {
  assert.equal(readNumberBox(''), null);
  assert.equal(readNumberBox('   '), null);
  assert.equal(readNumberBox(undefined), null);
  assert.equal(readNumberBox('0'), 0);
  assert.equal(readNumberBox(' 0.5 '), 0.5);
  assert.equal(readNumberBox('1995'), 1995);
  assert.equal(readNumberBox('abc'), null);
  assert.equal(readNumberBox('Infinity'), null);
});

test('[10-7] readSettingsForm: an empty box is reported by its label and nothing is read as 0; a filled form gives the values', () => {
  const filled = { demo_mode: false, demo_accept_rate: '0.4', interest_daily_limit: '0', birth_year_min: '1990', birth_year_max: '2006', verify_mode: 'admin', connection_fee_enabled: false, connection_fee_amount: '4900', connection_free_count: '1', connection_wait_days: '3' };
  const ok = readSettingsForm(filled);
  assert.deepEqual(ok.missing, []);
  assert.deepEqual(ok.values, { demo_mode: false, demo_accept_rate: 0.4, interest_daily_limit: 0, birth_year_min: 1990, birth_year_max: 2006, verify_mode: 'admin', connection_fee_enabled: false, connection_fee_amount: 4900, connection_free_count: 1, connection_wait_days: 3 }, '0 은 적은 값이다');
  const empty = readSettingsForm({ ...filled, interest_daily_limit: '', demo_accept_rate: '  ' });
  assert.deepEqual(empty.missing, ['데모 상대 최소 수락률', '하루 관심 표시 한도']);
  assert.equal(empty.values.interest_daily_limit, null);
  assert.equal(empty.values.demo_accept_rate, null);
  const all = readSettingsForm({ demo_mode: true, demo_accept_rate: '', interest_daily_limit: '', birth_year_min: '', birth_year_max: '', verify_mode: 'demo', connection_fee_enabled: true, connection_fee_amount: '', connection_free_count: '', connection_wait_days: '' });
  assert.equal(all.missing.length, 7);
});

test('[10-7][소스 확인] settings.js reads every number box through readSettingsForm and tells which box is empty before anything is sent; venues.js reads latitude and longitude the same way; no admin screen file turns an input value into a number with a bare Number(...value) except the font-size select', () => {
  const set = page('settings');
  assert.ok(set.includes('readSettingsForm('));
  assert.ok(!/Number\(f\.\w+\.value\)/.test(set));
  const submit = slice(set, "form.addEventListener('submit'", 'const changed = changedSettings(');
  assert.ok(submit.includes('missing.length') && submit.includes('값을 적어 주세요'));
  before(set.slice(set.indexOf("form.addEventListener('submit'")), 'missing.length', 'gate.tryStart()', '비었으면 요청을 시작하기 전에 돌아간다');
  const ven = page('venues');
  assert.ok(ven.includes('readNumberBox(f.lat.value)') && ven.includes('readNumberBox(f.lng.value)'));
  assert.ok(!/Number\(f\.(lat|lng)\.value\)/.test(ven));
  before(ven.slice(ven.indexOf("form.addEventListener('submit'")), 'readNumberBox(f.lat.value)', 'gate.tryStart()', '읽고 확인한 뒤에 요청을 시작한다');
  const offenders = [];
  const walk = (dir) => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith('.js')) read(rel).split('\n').forEach((line, i) => { if (/Number\([\w.]*\.value\)/.test(line)) offenders.push(`${rel}:${i + 1}`); });
    }
  };
  walk('public/assets/js/admin');
  // 남는 한 곳은 글자 크기 목록 (고정된 15·16·17 중 고르는 select) 이라 빈 값이 될 수 없다
  assert.deepEqual(offenders, ['public/assets/js/admin/pages/design.js:75']);
});

test('[10][소스 확인] media.js: the alt text box carries maxlength equal to the server limit read from server/services/media.js; the read-only box of a deleted image has none (a locked text must not be cut)', () => {
  const server = read('server/services/media.js');
  const m = server.match(/str\(alt, \{ max: (\d+), field: 'alt'/);
  assert.ok(m, '서버의 한도 줄을 읽을 수 있어야 해요');
  const limit = m[1];
  const src = page('media');
  assert.ok(src.includes(`data-alt="\${m.id}" maxlength="${limit}"`), `대체 텍스트 칸에 maxlength="${limit}"`);
  const gone = slice(src, 'const goneCardHtml', '\n    <div class="lock-banner');
  assert.ok(!gone.includes('maxlength'));
});

test('[11-A2][소스 확인] history.js: the restore confirmation does not promise "언제든" (the server refuses an old version that no longer fits the rules); it says the new version number is recorded and the version now live stays in the history', () => {
  const src = page('history');
  const confirm = slice(src, 'await confirmDialog({ title: `v${restoreVersion}', 'okLabel');
  assert.ok(!/언제든|항상|반드시/.test(confirm), '코드가 지키지 못하는 약속이 없어야 해요');
  assert.ok(confirm.includes('(새 버전 번호로 기록되고, 지금 게시 중인 버전도 이력에 남아요)'));
});
