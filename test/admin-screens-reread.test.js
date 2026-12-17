// 고침 8차 [다][마]: 관리자 화면 코드(브라우저 전용, 시험 환경 없음)의 소스 확인 시험.
//  [다] 첫 목록 읽기도 요청이다 (잠금 안), 목록 읽기는 가장 나중에 보낸 요청의 응답만 그린다.
//  [마] 쓰기가 409 로 거절되면 화면이 옛 상태로 남지 않게 한다: 입력이 없는 화면은 서버의 지금 상태를 다시 읽어 그리고, 저장 안 한 입력이 있는 화면은 입력을 지우지 않고 잠근 채 안내를 남긴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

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
const importsFromGuard = (src, name) => {
  const m = /import \{([^}]*)\} from '..\/..\/..\/..\/shared\/edit-guard\.js'/.exec(src);
  assert.ok(m, 'edit-guard 를 가져와야 해요');
  assert.ok(m[1].split(',').map((x) => x.trim()).includes(name), `${name} 를 가져와야 해요`);
};

// ------------------------------------------------------------------ [다] 미디어: 첫 읽기도 잠금 안, 늦은 응답은 그리지 않는다
test('[8-다] media: the first read of the list runs under the page gate (upload, delete and the alt fields are locked meanwhile), like the board\'s firstLoad', () => {
  const src = page('media');
  const first = slice(src, 'async function firstLoad()', '\n  }\n');
  before(first, 'gate.tryStart()', 'await load()');
  before(first, 'applyLock()', 'await load()');
  assert.match(first, /try \{[^}]*await load\(\)[^}]*\} finally \{ gate\.end\(\); applyLock\(\); \}/, '읽기가 끝나면(실패해도) 풀어야 해요');
  assert.ok(!/catch/.test(first), '목록을 읽지 못하면 화면 오류로 끝나야 해요 (게시판 첫 목록과 같다)');
  // 첫 읽기가 잠금 밖에서 도는 길이 없다: render 의 마지막 줄이 firstLoad 이고, 그 밖에서 load() 를 부르는 곳은 모두 잠금(run) 안이다
  assert.ok(src.trimEnd().endsWith('await firstLoad();\n}'), 'render 는 firstLoad 로 끝나야 해요');
  const outside = src.replace(first, '').replace(/async function load\(\) \{[\s\S]*?\n  \}\n/, '');
  const loads = [...outside.matchAll(/await load\(\)/g)].length;
  const inRun = [...slice(outside, 'function upload(', 'const drop').matchAll(/await load\(\)/g)].length + [...slice(outside, "const d = ev.target.closest('[data-del]')", '\n  });').matchAll(/await load\(\)/g)].length;
  assert.equal(loads, inRun, '잠금(run) 밖에서 load() 를 부르는 곳이 있어요');
});

test('[8-다] media: load() draws only the response of the last request (an older response, and its error, are dropped before anything is touched)', () => {
  const src = page('media');
  importsFromGuard(src, 'createLatestRead');
  assert.ok(src.includes('const readLatest = createLatestRead()'));
  const load = slice(src, 'async function load(', '\n  }\n');
  before(load, 'await readLatest(', 'if (got.stale) return false;');
  before(load, 'if (got.stale) return false;', 'saved.clear()', '옛 응답이면 저장된 값 표도 건드리지 않아요');
  before(load, 'if (got.stale) return false;', 'grid.innerHTML', '옛 응답이면 격자를 그리지 않아요');
});

// ------------------------------------------------------------------ [다] 관리자 화면 전체 훑기: 목록을 읽어 그리는 화면은 모두 가장 나중 요청의 응답만 그린다
test('[8-다] the other admin screens that re-read a list while the screen stays open (members, reports, history audit, admins, venues, codes) draw only the last request\'s response', () => {
  const cases = [['members', 'async function load()'], ['reports', 'async function load()'], ['history', 'async function loadAudit()'], ['admins', 'async function load()'], ['venues', 'async function load()'], ['codes', 'async function load()']];
  for (const [name, head] of cases) {
    const src = page(name);
    importsFromGuard(src, 'createLatestRead');
    assert.ok(src.includes('const readLatest = createLatestRead()'), name);
    const fn = slice(src, head, '\n  }\n');
    before(fn, 'await readLatest(', 'if (got.stale) return;', name);
    const draws = fn.indexOf('innerHTML');
    assert.ok(draws > fn.indexOf('if (got.stale) return;'), `${name}: 옛 응답이면 그리기 전에 끝내야 해요`);
  }
});

// ------------------------------------------------------------------ [마] 홈페이지 편집 [요청 취소]
test('[8-마] content: a 409 on [요청 취소] re-reads the draft and redraws (a failed re-read keeps the stale notice); other errors only toast', () => {
  const src = page('content');
  importsFromGuard(src, 'isConflictError');
  importsFromGuard(src, 'cancelDoneMessage');
  const cancel = slice(src, "closest('[data-cancel]')", 'const up = ');
  const post = cancel.indexOf("'/api/admin/content/cancel'");
  const catchAt = cancel.indexOf('catch (err)', post);
  assert.ok(catchAt > post);
  const handler = slice(cancel.slice(catchAt), 'catch (err) {', '\n        }\n');
  assert.ok(handler.includes('toast(err.message'), '다른 오류도 안내는 해요');
  assert.ok(handler.includes('isConflictError(err)'), '409 만 다시 읽어요');
  assert.ok(handler.includes('await reread()'), '서버의 지금 초안을 다시 읽어요');
  assert.ok(handler.includes('ctx.isActive()'), '읽는 사이 떠난 화면은 다시 그리지 않아요');
  const readDef = slice(cancel, 'const reread = ', '\n        const redraw');
  assert.ok(readDef.includes('rereadAfterWrite(') && readDef.includes("adopt(await api('/api/admin/content'))") && readDef.includes('stale.mark()'), '다시 읽기에 실패하면 옛 화면 안내(stale)로 가야 해요');
  before(handler, 'isConflictError(err)', 'await reread()');
  assert.ok(handler.includes('redraw()'), '다시 읽으면 화면을 다시 그려요');
  const redrawDef = slice(cancel, 'const redraw = ', '\n        try {');
  assert.ok(redrawDef.includes('drawLock()') && redrawDef.includes('drawList()') && redrawDef.includes('drawForm()') && redrawDef.includes('stale.clear()'));
});

test('[8-마] content: the success notice after [요청 취소] is chosen from the draft that was read again, not fixed text', () => {
  const src = page('content');
  const cancel = slice(src, "closest('[data-cancel]')", 'const up = ');
  assert.ok(cancel.includes('cancelDoneMessage(data.draft.status)'));
  before(cancel, 'if (!fresh)', 'cancelDoneMessage(data.draft.status)');
  assert.ok(!src.includes("toast('승인 요청을 취소했어요. 다시 수정할 수 있어요.'"), '고정된 성공 문구가 남았어요');
  // 다시 잠겨 있으면 (그 사이 새 요청) 띠를 다시 그려 '승인 대기 중' 이 보인다: 안내 뒤의 그리기가 drawLock 을 부른다
  const doneAt = cancel.indexOf('cancelDoneMessage(data.draft.status)');
  assert.ok(cancel.lastIndexOf('redraw()', doneAt) > cancel.indexOf('if (!fresh)'), '안내보다 먼저 다시 그려요 (띠가 지금 상태로 바뀐 뒤)');
  // 옛 주석('취소는 서버에 반영됐으므로')이 409 길에서는 사실이 아니다
  assert.ok(!src.includes('취소는 서버에 반영됐으므로'), 'drawLock 의 주석이 409 길과 맞지 않아요');
});

// ------------------------------------------------------------------ [마] 저장이 409: 입력은 지우지 않고, 잠그고, 띠로 알린다
test('[8-마] content: a 409 on [초안 저장] keeps what was typed, locks the screen and keeps a banner (the banner is drawn from state, so a redraw cannot lose it)', () => {
  const src = page('content');
  importsFromGuard(src, 'SAVE_CONFLICT_MESSAGE');
  assert.ok(src.includes('const conflict = createStaleLock()'));
  const save = slice(src, 'async function save()', '\n  }\n');
  assert.ok(save.includes('if (conflict.stale) return;') || save.includes('if (saving || conflict.stale) return;'), '잠근 뒤에는 저장을 다시 보내지 않아요');
  const catchBlock = slice(save, 'catch (err) {', 'finally {');
  assert.ok(catchBlock.includes('isConflictError(err)') && catchBlock.includes('conflict.mark()'));
  assert.ok(catchBlock.includes('drawLock()') && catchBlock.includes('drawList()') && catchBlock.includes('drawForm()') || catchBlock.includes('refreshLocks()'), '잠금이 목록·입력칸에도 닿아야 해요');
  assert.ok(!/doc = structuredClone/.test(catchBlock) && !catchBlock.includes('adopt('), '고치던 내용(doc)을 서버의 것으로 바꾸면 안 돼요');
  assert.ok(!/data\.draft\.updatedAt\s*=(?!=)/.test(catchBlock), '기준값(updatedAt)만 새 값으로 바꾸면 다음 저장이 남의 변경을 덮어요');
  const lock = slice(src, 'function drawLock()', '\n  }\n');
  assert.ok(lock.includes('conflict.stale') && lock.includes('SAVE_CONFLICT_MESSAGE') && lock.includes('data-conflict'));
  before(lock, 'conflict.stale', 'stale.stale', '충돌 안내가 먼저여야 해요');
  assert.match(src, /const locked = \(\) => data\.draft\.status === 'pending' \|\| conflict\.stale/, '입력칸·목록 버튼은 locked() 로 잠겨요');
  const formLock = slice(src, 'function drawForm()', '\n  }\n');
  assert.ok(formLock.includes('conflict.stale && el.matches(') && formLock.includes('el.readOnly = true'), '저장 409 로 잠근 때 글자 칸은 읽기 전용이에요 (읽고 옮겨 적을 수 있게)');
  assert.ok(src.includes('if (!locked()) save()'), 'Ctrl+S 도 잠금을 따라요');
});

for (const name of ['menus', 'design']) {
  test(`[8-마] ${name}: a 409 on [초안 저장] keeps what was typed, locks every input and button, and says so in a banner that stays`, () => {
    const src = page(name);
    importsFromGuard(src, 'isConflictError');
    importsFromGuard(src, 'SAVE_CONFLICT_MESSAGE');
    const save = slice(src, "closest('[data-save]')", '\n  });');
    const catchBlock = slice(save, 'catch (err) {', 'finally {');
    assert.ok(catchBlock.includes('isConflictError(err)'));
    assert.ok(catchBlock.includes('ctx.isActive()'), '떠난 화면에서는 잠그지 않아요');
    assert.ok(catchBlock.includes('freezeForConflict('), '409 면 화면을 잠그고 띠를 남겨요');
    const fn = slice(src, 'function freezeForConflict()', '\n  }\n');
    assert.ok(fn.includes('SAVE_CONFLICT_MESSAGE') && fn.includes('data-conflict') && fn.includes('disabled = true'));
    assert.ok(fn.includes('el.readOnly = true') && fn.includes('textarea, input[type=text], input[type=date]'), '글자 칸은 읽고 옮겨 적을 수 있게 읽기 전용으로 둬요');
    assert.ok(!/data\.draft\.updatedAt\s*=(?!=)/.test(catchBlock), '기준값만 새 값으로 바꾸면 다음 저장이 남의 변경을 덮어요');
    before(save, 'if (saving', 'setSaving(true)');
    assert.ok(/if \(saving \|\| conflicted\) return;/.test(save), '잠근 뒤에는 저장을 다시 보내지 않아요');
  });
}

// ------------------------------------------------------------------ [마] 게시 승인: 입력이 없는 화면은 409 면 항상 다시 읽어 그린다
test('[8-마] approvals: any 409 re-renders the screen from the server (not only the three codes the buttons were thought to meet)', () => {
  const src = page('approvals');
  importsFromGuard(src, 'isStaleRefusal'); // (9차) 409 와 404 (글이 그 사이 없어졌다) 모두
  const catchBlock = slice(src, '} catch (err) {\n      reportError(err)', '\n  });');
  assert.ok(catchBlock.includes('isStaleRefusal(err)') && catchBlock.includes('reload()'));
  assert.ok(!catchBlock.includes("['request_changed'"), '코드 목록으로 고르면 not_pending·already_pending·snapshot_mismatch 같은 409 가 옛 카드를 남겨요');
});

// ------------------------------------------------------------------ [마] 변경 이력: 초안으로 불러오기가 409 면 지금 초안 상태로 단추를 다시 맞춘다
test('[8-마] history: a 409 on [초안으로 불러오기] re-reads the draft state and re-sets the buttons (a failed re-read locks them and says the stale message)', () => {
  const src = page('history');
  importsFromGuard(src, 'isConflictError');
  importsFromGuard(src, 'rereadAfterWrite');
  assert.ok(src.includes('function applyDraftState()'));
  const fn = slice(src, 'function applyDraftState()', '\n  }\n');
  assert.ok(fn.includes("draft.status === 'pending'") && fn.includes('[data-load]'));
  const load = slice(src, "const l = ev.target.closest('[data-load]')", "const r = ev.target.closest('[data-restore]')");
  const catchBlock = slice(load, 'catch (err) {', '\n      }\n');
  assert.ok(catchBlock.includes('isConflictError(err)') && catchBlock.includes('rereadAfterWrite('));
  assert.ok(catchBlock.includes('applyDraftState()'));
  // 대입만 잡는다 (=(?!=): === 에 걸리지 않게) 그리고 catch 조각 안에서만 본다 (성공 길의 draft.updatedAt = r.updatedAt 에 걸리지 않게).
  assert.ok(/draft\.status\s*=(?!=)/.test(catchBlock) && /draft\.updatedAt\s*=(?!=)/.test(catchBlock), '다시 읽은 초안의 상태와 수정 시각으로 기준을 바꿔요 (이 화면에는 고치던 입력이 없다)');
});

// ------------------------------------------------------------------ [마] 미디어: 지우기가 거절되면 목록을 다시 읽어 사용 위치를 맞춘다
test('[8-마] media: a delete refused as in use re-reads the list before asking (so cancelling the question leaves the right usage), and a refused forced delete re-reads too', () => {
  const src = page('media');
  const del = slice(src, "const d = ev.target.closest('[data-del]')", '\n  });');
  const inUse = slice(del, "if (err.code !== 'in_use')", 'confirmDialog(');
  assert.ok(inUse.includes('await load()'), '확인창을 띄우기 전에 사용 위치를 다시 읽어요');
  const forced = slice(del, '?force=1', "toast('지웠어요.'");
  assert.ok(forced.includes('isConflictError(err)') || forced.includes('publisher_required'), '그래도 지우기가 거절돼도 다시 읽어요');
  assert.ok(forced.includes('await load()'));
});

// ------------------------------------------------------------------ [마] 게시판: 409 는 지금 있는 길(저장 안 한 변경이 없으면 다시 읽기)로, 저장 안 한 변경이 있으면 잠그고 안내
test('[8-마] posts: any 409 re-reads the editor when nothing is unsaved; with unsaved changes it keeps them, locks the editor and keeps a banner (save and the other requests alike)', () => {
  const src = page('posts');
  importsFromGuard(src, 'isConflictError');
  importsFromGuard(src, 'POST_CONFLICT_MESSAGE');
  assert.ok(src.includes('async function afterConflict()') || src.includes('const afterConflict = async () =>'));
  const fn = slice(src, 'const afterConflict = async () =>', '\n    };\n');
  assert.ok(fn.includes('if (dirty)') && fn.includes('POST_CONFLICT_MESSAGE') && fn.includes('await reopen()'));
  before(fn, 'if (dirty)', 'await reopen()');
  const submit = slice(src, "form.addEventListener('submit'", "form.addEventListener('click'");
  assert.ok(/catch \(err\) \{[^}]*isConflictError\(err\)[^}]*afterConflict\(\)/s.test(submit), '저장이 409 여도 화면이 옛 상태로 남지 않아요');
  const click = slice(src, "form.addEventListener('click'", '\n  }\n');
  const catchBlock = slice(click, 'catch (err) {', 'finally {');
  assert.ok(catchBlock.includes('isConflictError(err)') && catchBlock.includes('afterConflict()'));
  assert.ok(!catchBlock.includes("['post_changed', 'request_changed']"), '코드 목록 대신 409 로 판단해요');
});

// ------------------------------------------------------------------ [마] 문의: 상태 바꾸기가 실패하면 칸을 서버의 값으로 되돌린다
test('[8-마] inquiries: when changing a status fails, the select goes back to the value the server has', () => {
  const src = page('inquiries');
  const change = slice(src, "main.addEventListener('change'", '\n  });');
  assert.ok(src.includes('data-prev="${esc(q.status)}"') && change.includes('dataset.prev'), '바꾸기 전의 값을 기억해요');
  const tryBlock = change.slice(0, change.indexOf('catch (err)'));
  const catchBlock = change.slice(change.indexOf('catch (err) {'));
  assert.ok(/s\.value = s\.dataset\.prev/.test(catchBlock), '실패하면 칸을 옛 값으로 되돌려요');
  // 요청 중에는 칸이 잠기고(겹친 변경 없음), 보낸 값은 기다리기 전에 잡아 둔다: 기다리는 사이 칸 값이 바뀌어도 서버에 있는 값과 기준이 어긋나지 않는다.
  assert.ok(change.includes('gate.tryStart()'), '요청은 한 번에 하나');
  assert.ok(/finally \{[^}]*gate\.end\(\)/.test(change), '끝나면 풀어요');
  before(change, 'gate.tryStart()', 'const sent = s.value', '잠근 뒤에 보낸 값을 잡아요');
  before(change, 'const sent = s.value', 'await api(', '보낸 값은 기다리기 전에 잡아요');
  before(change, 'setBusy(true)', 'await api(', '요청 전에 모든 상태 칸을 잠가요');
  assert.ok(/status: sent\b/.test(tryBlock), '서버에는 잡아 둔 값을 보내요 (기다린 뒤의 칸 값이 아니라)');
  assert.ok(/s\.dataset\.prev = sent\b/.test(tryBlock), '성공하면 기준을 보낸 값으로 바꿔요 (서버에 있는 값)');
  assert.ok(!/s\.dataset\.prev = s\.value/.test(change), '기다린 뒤의 칸 값으로 기준을 바꾸면 겹친 변경에서 서버와 어긋나요');
  assert.ok(/s\.dataset\.base = String\(res\.updatedAt\)/.test(tryBlock), '이어서 바꿀 때의 기준 시각도 응답으로 바꿔요');
  assert.ok(!/dataset\.prev = sent/.test(catchBlock), '실패했을 때는 기준을 바꾸지 않아요');
});

// ------------------------------------------------------------------ 안내서
test('[8-마] the admin guide describes the 409 behaviour the screens now have', () => {
  const guide = read('docs/ADMIN_GUIDE.md');
  assert.ok(guide.includes('요청 취소가 이미 처리됐다는 이유로 거절되면 화면을 서버의 지금 상태로 다시 그려요'));
  assert.ok(guide.includes('취소하는 사이 다시 승인 요청이 올라왔으면 \'요청은 취소했지만 그 사이 다시 승인 요청이 올라왔어요\' 라고 알려요'));
  assert.ok(guide.includes("'저장하지 못했어요. 그 사이 …' 띠가 떠요"));
  assert.ok(guide.includes('고치던 내용은 지우지 않고 화면만 잠가 둬요'));
});
