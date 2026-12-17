// 고침 8차-b 2부 (화면 사전 점검 V1~V9).
//  - 순수 함수(채팅 합치기, 이동 주소 검사, 화면 번호)는 동작을 시험한다.
//  - 화면 코드(브라우저 전용)는 소스 확인 시험이다 (이름에 '[소스 확인]' 을 붙였다). 동작을 보증하는 시험이 아니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planAppend, nextLastId, restoreUnsent } from '../public/shared/chat-merge.js';
import { safeNextPath } from '../public/shared/safe-next.js';
import { createViewTracker, SAVED_BUT_STALE_MESSAGE } from '../public/shared/edit-guard.js';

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
const admin = (n) => read(`public/assets/js/admin/pages/${n}.js`);
const M = (id) => ({ id, body: `m${id}` });

// ------------------------------------------------------------------ V1 채팅 합치기 (순수 함수)
test('[8b-V1] planAppend: messages already shown are skipped, the rest go in number order, and a smaller number is never placed after a bigger one', () => {
  // 화면에 1, 2, 7(내가 보낸 것)이 있다. 그 사이 상대의 3, 5 가 들어왔다.
  const plan = planAppend([1, 2, 7], [M(5), M(3), M(7), M(8)]);
  assert.deepEqual(plan.map((p) => [p.message.id, p.beforeId]), [[3, 7], [5, 7], [8, null]]);
  assert.deepEqual(planAppend([], [M(2), M(1)]).map((p) => [p.message.id, p.beforeId]), [[1, null], [2, null]]);
  assert.deepEqual(planAppend([1, 2], [M(1), M(2)]), []);
  assert.deepEqual(planAppend([1, 2], [M(4), M(4)]).map((p) => p.message.id), [4], '같은 번호가 두 번 와도 한 번만');
  assert.deepEqual(planAppend([1, 5], [M(3), M(4)]).map((p) => [p.message.id, p.beforeId]), [[3, 5], [4, 5]]);
});

test('[8b-V1] nextLastId only goes up and only from what a read returned (a sent message\'s own number is never fed in by the caller)', () => {
  assert.equal(nextLastId(0, [M(3), M(5)]), 5);
  assert.equal(nextLastId(9, [M(3), M(5)]), 9, '내려가지 않아요');
  assert.equal(nextLastId(4, []), 4);
  assert.equal(nextLastId(4, undefined), 4);
});

test('[8b-V3] restoreUnsent puts an unsent message back only into an empty box; otherwise it goes in front of what was typed meanwhile (nothing is lost)', () => {
  assert.deepEqual(restoreUnsent('안녕', ''), { value: '안녕', merged: false });
  assert.deepEqual(restoreUnsent('안녕', '   '), { value: '안녕', merged: false });
  assert.deepEqual(restoreUnsent('안녕', '반가워요'), { value: '안녕 반가워요', merged: true });
});

// ------------------------------------------------------------------ V9 이동 주소 검사 (순수 함수)
test('[8b-V9] safeNextPath accepts only same-site paths and falls back for everything a browser could read as another site', () => {
  const origin = 'https://sumbada.example.com';
  const ok = ['/app', '/app/today', '/app/matches/3?x=1', '/board/12#top', '/admin'];
  for (const n of ok) assert.equal(safeNextPath(n, origin), n, n);
  const bad = ['//evil.example.org', '/\\evil.example.org', '/\\\\evil.example.org', '/%5Cevil.example.org', '/%5cevil.example.org', 'https://evil.example.org', 'javascript:alert(1)', 'evil.example.org', '', ' /app', '/\tevil.example.org', '/\n/evil.example.org', '/\r/evil.example.org', '/\u0000x', '/\u007fx', '/ap\\p', undefined, null, 42, {}];
  for (const n of bad) assert.equal(safeNextPath(n, origin), '/app', JSON.stringify(n));
  assert.equal(safeNextPath('//evil.example.org', origin, '/login'), '/login', '기본값을 정할 수 있어요');
});

// ------------------------------------------------------------------ V2 회원 앱 화면 번호
test('[8b-V2] createViewTracker as the member app uses it: a left screen\'s navigate is ignored, its late cleanup runs at once, and only the showing screen is active', () => {
  const views = createViewTracker();
  let stored = null;
  const nav = [];
  const first = views.enter();
  const navigate1 = views.scoped(first, (p) => nav.push(p));
  const setCleanup1 = views.scopedCleanup(first, (fn) => { stored = fn; });
  const second = views.enter();
  const setCleanup2 = views.scopedCleanup(second, (fn) => { stored = fn; });
  navigate1('/app/today');
  assert.deepEqual(nav, []);
  let ranLate = 0;
  setCleanup1(() => { ranLate += 1; });
  assert.equal(ranLate, 1);
  assert.equal(stored, null);
  setCleanup2(() => {});
  assert.equal(typeof stored, 'function');
  assert.equal(views.isCurrent(first), false);
  assert.equal(views.isCurrent(second), true);
});

test('[8b-V2][소스 확인] app main.js: the view number is raised at the top of route(), and ctx gets navigate, setCleanup and isActive bound to it; a screen left while its module loaded is not rendered', () => {
  const src = read('public/assets/js/app/main.js');
  assert.ok(src.includes("import { createViewTracker } from '../../../shared/edit-guard.js'"));
  assert.ok(src.includes('const views = createViewTracker()'));
  const route = slice(src, 'async function route()', '\nasync function pulse()');
  before(route, 'views.enter()', 'await import(', '번호는 화면 모듈을 불러오기 전에 올려요');
  assert.match(route, /navigate: views\.scoped\(viewId, navigate\)/);
  assert.match(route, /setCleanup: views\.scopedCleanup\(viewId,/);
  assert.match(route, /isActive: \(\) => views\.isCurrent\(viewId\)/);
  assert.doesNotMatch(route, /setCleanup: \(fn\) => \{ app\.cleanup = fn; \}/);
  assert.match(route, /await import\([^\n]*\);\s*\n\s*if \(!views\.isCurrent\(viewId\)\) return;/, '불러오는 사이 떠났으면 그리지 않아요');
  // 메뉴 클릭·뒤로 가기는 번호와 상관없이 이동한다
  assert.match(src, /if \(a\.getAttribute\('href'\) !== location\.pathname\) navigate\(a\.getAttribute\('href'\)\)/);
});

test('[8b-V2][소스 확인] member screens: after an await each screen checks ctx.isActive() before it draws, starts a timer, registers a window listener or navigates', () => {
  // 표(보고서)와 같은 목록: 파일 → 그 파일이 await 뒤에 하는 일과 확인 횟수의 하한
  const table = { today: 4, interview: 5, me: 5, candidates: 2, chat: 6, matches: 0 };
  for (const [name, min] of Object.entries(table)) {
    const n = page(name).split('ctx.isActive()').length - 1;
    assert.ok(n >= min, `${name}.js: ctx.isActive() 확인이 ${n}곳이에요 (최소 ${min})`);
  }
  // 타이머·window 수신기는 화면이 살아 있을 때만 켠다 (render 가 끝나는 쪽에서)
  const chat = page('chat');
  before(chat, 'await checkFeedback();\n  if (!ctx.isActive()) return;', 'const timer = setInterval(', '대화방을 다 그린 뒤, 아직 보이는 화면일 때만 타이머를 켜요');
  const today = page('today');
  const tail = slice(today, "const onMatch", '\n}\n');
  assert.ok(today.includes('if (!ctx.isActive()) return;\n  const onMatch'), '매칭 수신기도 보이는 화면일 때만 등록해요');
  assert.ok(tail.length > 0);
  // matches.js 는 읽고 그리기만 하고 await 뒤에 타이머·수신기·이동이 없다 (해당 없음)
  assert.ok(!/setInterval|addEventListener\('sumbada|navigate\(/.test(page('matches')));
});

// ------------------------------------------------------------------ V1·V3·V9 채팅 화면
test('[8b-V1][소스 확인] chat.js: after a send the screen reads the new messages from the old lastId (placing them by number), and lastId is raised only by a read', () => {
  const src = page('chat');
  assert.ok(src.includes("from '../../../../shared/chat-merge.js'"));
  const send = slice(src, "$('[data-send]', main).addEventListener('submit'", "main.addEventListener('click'");
  assert.ok(send.includes('await pullNew()'), '보낸 뒤 바로 한 번 읽어요');
  assert.ok(!/lastId\s*=(?!=)\s*[^;]*r\.message/.test(send), '응답의 내 메시지 번호로 lastId 를 올리면 안 돼요');
  before(send, "method: 'POST', body: { body }", 'await pullNew()', '');
  // 읽기가 실패하면 응답의 내 메시지는 붙이되 lastId 는 그대로
  assert.match(send, /catch[\s\S]*appendMessages\(\[r\.message\]\)/);
  const append = slice(src, 'function appendMessages(', '\n  }\n');
  assert.ok(append.includes('planAppend('));
  assert.ok(!append.includes('lastId'), '붙이기만으로 lastId 를 올리지 않아요');
  const applyRead = slice(src, 'function applyRead(', '\n  }\n');
  assert.ok(applyRead.includes('nextLastId(lastId'));
  const lastIdAssignments = [...src.matchAll(/lastId = [^\n;]*;/g)].map((m) => m[0]);
  assert.ok(lastIdAssignments.every((a) => a.includes('nextLastId(') || a === 'lastId = 0;'), `lastId 를 올리는 곳이 읽기가 아니에요: ${lastIdAssignments.join(' | ')}`);
  const pull = slice(src, 'async function pullNew()', '\n  }\n');
  assert.ok(pull.includes('messages?after=${lastId}'));
  assert.ok(pull.includes('applyRead('));
});

test('[8b-V3][소스 확인] chat.js: a failed send puts the text back only into an empty box (restoreUnsent), a send cannot overlap itself, and the availability save locks the grid and redraws it from the response', () => {
  const src = page('chat');
  const send = slice(src, "$('[data-send]', main).addEventListener('submit'", "main.addEventListener('click'");
  assert.ok(send.includes('restoreUnsent(body, input.value)'));
  assert.ok(send.includes('sendGate.tryStart()'));
  assert.match(send, /finally \{[^}]*sendGate\.end\(\)/);
  const avail = slice(src, "t.closest('[data-save-avail]')", "t.closest('[data-coord]')");
  assert.ok(avail.includes('planGate.tryStart()'));
  assert.match(avail, /finally \{[^}]*planGate\.end\(\)/);
  assert.ok(avail.includes('pattern = r.availability'), '저장한 뒤 서버가 돌려준 값으로 화면의 값을 맞춰요');
  assert.ok(avail.includes('drawAvail()'), '응답의 값으로 격자를 다시 그려요');
  assert.ok(src.includes('function drawAvail()'));
  // 저장 중에는 칸을 눌러도 바뀌지 않는다
  const slot = slice(src, "const slot = t.closest('[data-slot]')", "if (t.closest('[data-save-avail]'))");
  assert.ok(slot.includes('planGate.busy'));
  assert.ok(slice(src, 'function lockPlan()', '\n  }\n').includes('[data-plan] button'));
});

test('[8b-V9][소스 확인] chat.js: the report form is not sent twice while a request is in flight', () => {
  const src = page('chat');
  const rep = slice(src, "dlg.querySelector('[data-rep]').addEventListener('submit'", "dlg.addEventListener('close'");
  assert.ok(rep.includes('reportGate.tryStart()'));
  assert.match(rep, /finally \{[^}]*reportGate\.end\(\)/);
});

test('[8b-V3][소스 확인] interview.js: after a failed text answer the redrawn box holds the value that was sent', () => {
  const src = page('interview');
  const ans = slice(src, 'async function answer(', '\n  function drawDraft');
  const c = slice(ans, 'catch (err)', '\n    }\n  }');
  assert.match(c, /drawInput\(\);[\s\S]*typeof value === 'string'[\s\S]*\.value = value/);
});

// ------------------------------------------------------------------ V9 저장은 됐는데 refreshMe 가 실패
test('[8b-V9] SAVED_BUT_STALE_MESSAGE says the save worked and the screen needs a refresh (not a failure)', () => {
  assert.equal(SAVED_BUT_STALE_MESSAGE, '저장했어요. 다만 화면을 새로 읽지 못했어요. 새로 고치면 반영돼요.');
});

test('[8b-V9][소스 확인] me.js and interview.js: a failed refreshMe after a successful save is reported as saved (with the refresh hint), not as a failure', () => {
  for (const name of ['me', 'interview']) {
    const src = page(name);
    assert.ok(src.includes('SAVED_BUT_STALE_MESSAGE'), name);
    assert.ok(/rereadAfterWrite\(\(\) => ctx\.refreshMe\(\)/.test(src), name);
  }
  const me = page('me');
  const profile = slice(me, "$('[data-profile]', main).addEventListener('submit'", "$('#photo-file'");
  before(profile, 'SAVED_BUT_STALE_MESSAGE', "toast('프로필을 저장했어요.'", '');
});

// ------------------------------------------------------------------ V4 후보 리스트 관심 409
test('[8b-V4][소스 확인] candidates.js: a 409 already_interested leaves the heart in the sent state (that is the server state), and interest_limit re-reads the count', () => {
  const src = page('candidates');
  const heart = slice(src, "const heart = ev.target.closest('[data-heart]')", '\n  });');
  assert.ok(heart.includes("err.code === 'already_interested'"));
  assert.match(heart, /already_interested[\s\S]*markSent\(/);
  assert.ok(src.includes('function markSent('));
  assert.ok(heart.includes('ctx.isActive()'));
  assert.ok(heart.includes('heart.disabled = true'), '요청 중에는 하트를 잠가요');
});

// ------------------------------------------------------------------ V5 게시판 403·404
test('[8b-V5][소스 확인] posts.js: publisher_required (403) goes the same way as a 409, and 404 post_not_found (9차) keeps the editor locked with the typed text, re-reads the list and says the post is gone', () => {
  const src = admin('posts');
  assert.ok(src.includes("err.code === 'publisher_required'"));
  assert.ok(src.includes("err.code === 'post_not_found'"));
  assert.ok(read('public/shared/edit-guard.js').includes('이 글은 그 사이 삭제됐어요.'));
  const gone = slice(src, 'const afterGone = async () =>', '\n    };');
  for (const part of ['loadList()', 'onStale(POST_GONE_MESSAGE)']) assert.ok(gone.includes(part), part);
  for (const part of ['setDirty(false)', 'stale.clear()', 'box.innerHTML']) assert.ok(!gone.includes(part), `9차: 편집창을 비우지 않아요 (${part})`);
  const submit = slice(src, "form.addEventListener('submit'", "form.addEventListener('click'");
  const click = slice(src, "form.addEventListener('click'", '// 글을 여는 것도 요청이다');
  for (const [name, part] of [['저장', submit], ['요청·승인·되돌리기·삭제', click]]) {
    assert.match(part, /afterGone\(\)/, name);
    assert.match(part, /isConflictError\(err\) \|\| err\.code === 'publisher_required'/, name);
  }
  assert.ok(src.includes('post_not_found'));
  assert.ok(src.indexOf('afterGone') < src.indexOf("form.addEventListener('submit'"), 'afterGone 은 두 처리기보다 먼저 정의돼요');
});

// ------------------------------------------------------------------ V6 쓰기 뒤 다시 읽기
test('[8b-V6][소스 확인] members.js, admins.js: a re-read after a successful write goes through rereadAfterWrite (STALE_MESSAGE on failure), and search/paging failures say so above the table', () => {
  for (const name of ['members', 'admins']) {
    const src = admin(name);
    assert.ok(/import \{[^}]*rereadAfterWrite[^}]*\} from '..\/..\/..\/..\/shared\/edit-guard\.js'/.test(src), `${name}: rereadAfterWrite`);
    assert.ok(src.includes('data-read-error'), `${name}: 표 위의 안내 자리`);
    assert.ok(src.includes('async function reloadAfterWrite()'), name);
    assert.ok(/rereadAfterWrite\(load,/.test(src), name);
    // 받는 쪽 없이 load() 를 부르는 줄이 없다: 부르는 곳은 await load() / reloadAfterWrite() / loadWithAlert() 뿐
    const bare = src.split('\n').filter((l) => /(?<![\w.])load\(\)/.test(l) && !/await load\(\)|async function load\(\)|rereadAfterWrite\(load|try \{ await load\(\)/.test(l));
    assert.deepEqual(bare, [], `${name}: 받는 쪽이 없는 load() 호출`);
  }
  const members = admin('members');
  assert.ok(members.includes('async function loadWithAlert()'));
  const mf = slice(members, "f.addEventListener('input'", "main.addEventListener('click'");
  assert.ok(mf.includes('loadWithAlert()'));
  assert.ok(slice(members, "main.addEventListener('click'", 'await load();\n}').includes('loadWithAlert()'));
  const dlg = slice(members, "dlg.addEventListener('click', async", "dlg.addEventListener('close'");
  assert.equal(dlg.split('await reloadAfterWrite()').length - 1, 3, '정지·해제 둘 다 + 거절됐는데 창을 이미 닫은 경우');
});

test('[8b-V6][소스 확인] admins.js: a refused role change re-reads, and if that read fails the select goes back to the value the server has', () => {
  const src = admin('admins');
  const change = slice(src, "main.addEventListener('change'", "main.addEventListener('click'");
  assert.ok(change.includes('data-saved') || change.includes('dataset.saved'));
  assert.match(change, /catch \(err\)[\s\S]*await reloadAfterWrite\(\)[\s\S]*\.value = [^;]*saved/);
  assert.ok(change.includes('r.dataset.saved = sent'), '성공하면 서버에 보낸 값을 기억해요');
  assert.ok(src.includes('data-saved="${a.role}"'));
});

test('[8b-V6][소스 확인] history.js: audit search and paging show a failed read above the table', () => {
  const src = admin('history');
  assert.ok(src.includes('data-read-error'));
  assert.ok(src.includes('async function loadAuditWithAlert()'));
  const handlers = slice(src, "const form = $('[data-filter]', main);", 'await loadAudit();');
  assert.ok(handlers.includes('loadAuditWithAlert()'));
  const bare = handlers.split('\n').filter((l) => /(?<![\w.])loadAudit\(\)/.test(l));
  assert.deepEqual(bare, [], '받는 쪽이 없는 loadAudit() 호출');
});

test('[8b-V6][소스 확인] codes.js: a failed read is not thrown away; while it fails the screen says the list cannot be read now', () => {
  const src = admin('codes');
  assert.ok(src.includes('data-read-error'));
  assert.ok(src.includes('지금 목록을 읽지 못하고 있어요'));
  assert.ok(!src.includes('load().catch(() => {})'));
  assert.match(src, /load\(\)\.catch\(\(err\) => showReadError\(/);
});

// ------------------------------------------------------------------ V8 설정 저장의 기준값
test('[8b-V8][소스 확인] settings.js: the save sends base (the values the screen read, for the keys being sent), moves the base to the response on success, and re-reads the form on 409 settings_changed', () => {
  const src = admin('settings');
  assert.ok(src.includes('base'));
  const save = slice(src, "form.addEventListener('submit'", '\n  });\n}');
  assert.ok(save.includes('base: pickKeys(base, Object.keys(changed))'), '9차: 바꾼 칸의 기준값만');
  assert.ok(save.includes('tryStart()') && /finally \{[^}]*end\(\)/.test(save));
  assert.ok(save.includes('isConflictError(err)'), '409 settings_changed');
  assert.ok(save.includes("err.code === 'base_required'"), '400 base_required 도 다시 읽기 안내로');
  assert.ok(save.includes('rereadAfterWrite('));
  assert.ok(save.includes('r.settings') || save.includes('res.settings'), '성공하면 응답의 값으로 기준을 바꿔요');
  assert.ok(src.includes('function fillForm('), '다시 읽은 값으로 칸을 다시 채워요');
});

test('[8b-V8] the admin guide says what the settings screen does on a changed setting', () => {
  const g = read('docs/ADMIN_GUIDE.md');
  assert.ok(g.includes('설정은 내가 바꾼 칸마다 화면이 읽어 온 값과 서버의 지금 값이 같을 때만 저장돼요. 다른 최고관리자가 그 사이 같은 칸을 바꿨으면'));
  assert.ok(g.includes("다른 최고관리자가 다른 칸만 바꿨으면 내 저장은 되고, 저장한 뒤 모든 칸이 서버의 지금 값으로 맞춰지면서 '다른 관리자가 바꾼 값이 반영됐어요: …' 안내가 떠요."));
  assert.ok(g.includes("'그 사이 다른 곳에서 설정이 바뀌었어요 …' 가 뜨고 아무것도 저장되지 않아요"));
  assert.ok(g.includes('칸은 서버의 지금 값으로 바뀌니'));
  // 문장이 말하는 일은 서버가 실제로 한다: 같은 문장을 서버가 돌려주고, 화면이 그때 칸을 다시 채운다
  assert.ok(read('server/services/settings.js').includes('그 사이 다른 곳에서 설정이 바뀌었어요.'));
  assert.ok(admin('settings').includes('fillForm(base)'));
});

test('[8b-docs][소스 확인] the admin guide holds the sentences for places, reports, inquiries, image addresses and member photos, and the code files hold the same sentences or markers (text and source check only; behaviour is tested elsewhere)', () => {
  const g = read('docs/ADMIN_GUIDE.md');
  const changed = '그 사이 다른 곳에서 바뀌었어요. 다시 확인해 주세요.';
  for (const file of ['venues', 'members']) assert.ok(read(`server/routes/admin/${file}.js`).includes(changed), `${file}.js 의 문장과 같아야 해요`);
  // 장소
  assert.ok(g.includes(`장소를 고칠 때 다른 관리자가 그 사이 같은 장소를 바꿨으면 '${changed}' 가 뜨고, 창은 닫히지 않고 잠긴 채 적은 내용을 읽고 복사할 수 있어요. 창을 닫으면 목록이 서버의 지금 내용으로 바뀌어요. 장소를 지울 때 같은 일이 생기면 (확인창은 이미 닫혀 있어요) 지우지 않고 같은 안내를 띄운 뒤 목록을 서버의 지금 내용으로 바로 다시 읽어요. 약속에 쓰이는 장소라 고칠 수 없다는 안내는 창이 열려 있고 칸도 풀려 있어요. 다시 읽기마저 실패하면 단추가 모두 잠기고 화면을 새로 고치라는 안내가 떠요.`));
  assert.ok(read('server/routes/admin/venues.js').includes("'venue_changed'") && admin('venues').includes('lockScreen('));
  // 신고
  assert.ok(g.includes("조치를 '이용 정지'로 바꿔 저장하면 대상 회원이 바로 정지돼요. 이미 '이용 정지'로 처리한 신고의 메모만 고쳐 저장해도 정지를 다시 걸지 않아요 (정지를 풀어 둔 회원은 풀린 채로 있어요)."));
  assert.ok(g.includes("신고를 처리하는 사이 다른 관리자가 같은 신고를 바꿨으면 '그 사이 다른 곳에서 바뀌었어요 …' 가 뜨고, 창은 닫히지 않고 잠긴 채 적은 메모를 복사할 수 있어요. 창을 닫으면 목록이 새로 바뀌어요."));
  assert.ok(!g.includes("'이용 정지'를 고르면 대상 회원이 바로 정지돼요."), '옛 정지 문장이 남았어요');
  assert.ok(read('server/routes/admin/members.js').includes("current.action !== 'suspend'"));
  // 문의
  assert.ok(g.includes('상태를 바꾸는 사이 다른 관리자가 같은 문의를 바꿨으면 같은 안내가 뜨고 목록이 새로 바뀌어요. 상태를 바꾸는 동안에는 다른 문의의 상태 칸도 잠깐 잠겨요.'));
  const inq = admin('inquiries');
  assert.ok(inq.includes('setBusy(true)') && inq.includes("[data-status]"));
  // 이미지 주소
  assert.ok(g.includes('/uploads/media/<이름>` 모양 그대로여야 해요 (뒤에 `?v=2` 나 `#x` 는 붙일 수 있어요). `/uploads/./media/…` 처럼 바꿔 적은 주소는 저장되지 않아요.'));
  assert.ok(g.includes('지난 버전을 [바로 복원 게시] 할 때 그 버전에 이런 주소가 있으면 게시하지 않고 [초안으로 불러오기]를 안내해요.'));
  assert.ok(read('server/services/cms.js').includes('[초안으로 불러오기]로 고친 뒤 승인 요청해 주세요.'));
  // 회원 사진
  assert.ok(g.includes('회원 사진은 회원 목록을 볼 수 있는 관리자(최고관리자·승인자·운영자, 첫 비밀번호를 바꾼 뒤)만 볼 수 있어요. 편집자는 볼 수 없어요.'));
  const roles = read('server/auth/roles.js');
  assert.match(roles, /'members\.view': OPM/);
  assert.match(roles, /const OPM = [^\n]*owner[^\n]*publisher[^\n]*moderator/);
  assert.ok(read('server/index.js').includes("can(admin.role, 'members.view')") && read('server/index.js').includes('!admin.must_change_pw'));
  // 관리자 역할 설명: 모든 관리자가 사진을 본다는 뜻의 문장이 없다
  assert.ok(!/모든 관리자[^.]*사진/.test(g) && !/모든 관리자[^.]*사진/.test(admin('admins')));
});

test('[8b-V8] pickKeys takes only the named keys (the request body itself is not built or checked here)', async () => {
  const { pickKeys } = await import('../public/shared/settings-form.js');
  assert.deepEqual(pickKeys({ a: 1, b: 2, c: 3 }, ['a', 'c', 'x']), { a: 1, c: 3 });
  assert.deepEqual(pickKeys(undefined, ['a']), {});
});

// ------------------------------------------------------------------ V9 login next
test('[8b-V9][소스 확인] login.js: next goes through safeNextPath; no other screen reads next into location', () => {
  const src = read('public/assets/js/auth/login.js');
  assert.ok(src.includes("import { safeNextPath } from '../../../shared/safe-next.js'"));
  assert.ok(src.includes('safeNextPath(new URLSearchParams(location.search).get(\'next\'), location.origin)'));
  assert.ok(!src.includes("n.startsWith('/') && !n.startsWith('//')"), '옛 검사가 남았어요');
  // 훑기: location 에 값을 넣는 곳 가운데 next 를 읽는 곳은 login.js 하나뿐이다
  const hits = [];
  for (const rel of ['public/assets/js/auth/signup.js', 'public/assets/js/app/main.js', 'public/assets/js/admin/main.js', 'public/assets/js/admin/login.js', 'public/assets/js/site/main.js']) {
    try { if (/get\('next'\)/.test(read(rel))) hits.push(rel); } catch { /* 파일 없음 */ }
  }
  assert.deepEqual(hits, [], 'next 를 읽는 다른 화면이 있으면 같은 검사를 거쳐야 해요');
});

// ------------------------------------------------------------------ V7 늘 통과하던 단언
test('[8b-V7] the history re-read assertion in admin-screens-reread.test.js now looks only inside the catch block and only at assignments (not ===, not the success path)', () => {
  const t = read('test/admin-screens-reread.test.js');
  assert.ok(!t.includes('/draft\\.status\\s*=/.test(src)'), '파일 전체에 거는 옛 단언이 남았어요');
  assert.ok(!t.includes('/draft\\.updatedAt\\s*=/.test(src)'));
  assert.ok(t.includes('draft\\.status\\s*=(?!=)') && t.includes('draft\\.updatedAt\\s*=(?!=)'));
  // 새 단언은 catch 조각에 건다
  const block = slice(t, "const load = slice(src, \"const l = ev.target.closest('[data-load]')\"", '\n});');
  assert.ok(/\.test\(catchBlock\)/.test(block));
  // 단언을 약하게 만들지 않았는지: 대상 줄(draft.status = ...)을 지운 소스에서는 실패해야 한다
  const re = /draft\.status\s*=(?!=)/;
  assert.equal(re.test('if (draft.status === \'pending\') x'), false, '=== 에 걸리면 안 돼요');
  assert.equal(re.test('draft.status = c.draft.status;'), true);
});
