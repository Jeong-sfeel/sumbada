// 연결 요금 — 회원 화면 (매칭 목록, 대화방의 연결 안내, 마이페이지 연결 내역).
// 화면 코드(브라우저 전용)는 소스 글자를 읽는 시험이다 (이름에 '[소스 확인]' 을 붙였다). 동작을 보증하는 시험이 아니다.
// 문장·기준값을 만드는 순수 함수는 connection-view.test.js 가 실제로 돌려 본다. 서버의 길·응답 모양은 connections-http.test.js 가 HTTP 로 본다.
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
const before = (text, first, second, msg) => {
  const a = text.indexOf(first);
  const b = text.indexOf(second);
  assert.ok(a >= 0, `못 찾음: ${first}`);
  assert.ok(b >= 0, `못 찾음: ${second}`);
  assert.ok(a < b, msg || `${first} 가 ${second} 보다 앞에 있어야 해요`);
};
const page = (n) => read(`public/assets/js/app/pages/${n}.js`);
const SHARED_IMPORT = (name) => new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from '\\.\\./\\.\\./\\.\\./\\.\\./shared/connection-view\\.js'`);

/** 자리 안의 catch (err) 를 모두 보고, 첫 줄이 계정 잠금 확인 + 돌아가기인지 (그 줄에서 다시 그리거나 알리지 않는다). catch 가 하나도 없으면 실패. */
function accountLockFirst(part, where) {
  const catches = part.split('catch (err)').slice(1);
  assert.ok(catches.length >= 1, `${where}: catch 가 있어요`);
  for (const c of catches) {
    const body = c.slice(c.indexOf('{') + 1);
    const line = body.trim().split('\n')[0];
    assert.ok(line.includes('isAccountChangedError(err)') && /return/.test(line), `${where}: catch 첫 줄이 계정 잠금 확인이에요 (${line.trim()})`);
    for (const bad of ['draw', 'innerHTML', 'toast(', 'navigate(', 'reloadRoom(', 'showConnection(', 'connectRefused(']) assert.ok(!line.includes(bad), `${where}: 잠금 가지에서 ${bad} 를 하지 않아요`);
  }
}

// ------------------------------------------------------------------ 대화방 (chat.js)
test('[소스 확인] chat.js: a locked connection draws only the guide and returns before the room start-up — no send handler, no appointment panel, no 3-second message poll', () => {
  const src = page('chat');
  for (const name of ['isLocked', 'connectBase', 'cancelBase', 'quoteText', 'remainingText', 'connectedLabel', 'changeNotice']) assert.match(src, SHARED_IMPORT(name), `${name} 를 가져와요`);
  assert.ok(src.includes('let conn = data.connection;') && src.includes('const locked = isLocked(conn);'), '읽어 온 연결 상태로 잠금을 정해요');
  // 잠긴 화면의 틀: 연결 안내 자리만 있고 대화·약속 조율 칸이 없다
  const lockedMarkup = slice(src, 'main.innerHTML = locked', '\n    : `');
  assert.ok(lockedMarkup.includes('data-guide'));
  for (const bad of ['data-send', 'data-log', 'data-plan', 'data-coord', '<input', '<textarea']) assert.ok(!lockedMarkup.includes(bad), `잠긴 틀에 ${bad} 가 없어요`);
  // 보내기 수신기는 잠기지 않았을 때만 붙인다
  assert.ok(src.includes("if (!locked) $('[data-send]', main).addEventListener('submit'"));
  // 잠긴 가지: 안내를 그리고 돌아간다. 대화방 시작(메시지 붙이기·약속 패널·3초 읽기)보다 앞에 있다
  const branch = slice(src, '\n  if (locked) {', '\n  }\n');
  assert.ok(branch.includes('drawGuide();'));
  assert.ok(branch.endsWith('ctx.setCleanup(() => clearInterval(guideTimer));\n    return;'), '가지의 끝에서 돌아가요 (아래의 대화방 시작으로 내려가지 않아요)');
  for (const bad of ['pullNew(', '/messages', '/coordinate', 'drawPlan(', 'checkFeedback(', 'applyRead(']) assert.ok(!branch.includes(bad), `잠긴 가지에서 ${bad} 를 하지 않아요`);
  before(src, '\n  if (locked) {', 'applyRead(data.messages);', '메시지를 붙이기 전에 돌아가요');
  before(src, '\n  if (locked) {', 'const timer = setInterval(', '3초 읽기를 켜기 전에 돌아가요');
  before(src, '\n  if (locked) {', '  drawPlan();\n  log.scrollTop', '약속 패널을 그리기 전에 돌아가요');
});

test('[소스 확인] chat.js: the guide shows the fee and remaining time from the response, the first line from guideIntro and the payment line from guideNote (real or virtual partner), the state lines, the mock-payment line, and has no input field', () => {
  const src = page('chat');
  assert.match(src, SHARED_IMPORT('guideNote'));
  const guide = slice(src, 'function guideHtml()', '\n  function drawGuide()');
  assert.ok(guide.includes('quoteText(c.quote)'), '요금은 응답의 견적으로');
  assert.ok(guide.includes('remainingText(c.deadlineAt, Date.now())'), '남은 시간은 응답의 마감으로');
  assert.ok(guide.includes("c.status === 'waiting' ?"), '남은 시간은 기다리는 동안만 (닫힌 줄에는 마감이 없어요)');
  assert.ok(guide.includes('<dt class="muted">연결 기간</dt><dd class="m-0" data-remaining>'), "남은 시간의 이름표는 '연결 기간' ('N일 N시간 남음' 과 '남은' 이 겹치지 않게)");
  assert.ok(!guide.includes('>남은 시간<'), "이름표 '남은 시간' 은 쓰지 않아요");
  assert.ok(guide.includes('${esc(guideNote(c))}<br>모의 결제 — 실제 돈은 나가지 않아요.'), '결제 문장은 guideNote 로만 (가상 상대면 다른 문장)');
  assert.match(src, SHARED_IMPORT('guideIntro'));
  assert.ok(guide.includes('<p>${esc(guideIntro(c))} 대화, 바다의 약속 조율, 만남 뒤 피드백이 모두 포함돼요.</p>'), '첫 문장은 guideIntro 로만 (가상 상대면 \'두 분 모두\' 를 빼요)');
  for (const fixed of ['상대가 누르기 전에는', '가상 프로필이라', '대화방을 열려면', '두 분 모두']) assert.ok(!src.includes(fixed), `chat.js 에 '${fixed}' 문장을 직접 쓰지 않아요 (connection-view.js 의 함수가 고른다)`);
  for (const s of [
    '님과 매칭됐어요',
    '<div class="notice-box notice-box-accent">연결을 신청했어요.</div>',
    '닫힌 매칭이에요. 요금은 나가지 않았어요.',
    '모의 결제 — 실제 돈은 나가지 않아요.',
    '>연결하기</button>', '>연결 취소</button>', '>다시 연결하기</button>',
  ]) assert.ok(guide.includes(s), `안내에 '${s}' 가 있어요`);
  for (const bad of ['<input', '<textarea', '<select', '상대가 아직', '상대를 기다리는 중이에요']) assert.ok(!guide.includes(bad), `안내에 ${bad} 가 없어요`);
  // 닫힘은 마감이 지나서일 수도, 다시 연 회차에서 신청을 취소해서일 수도 있다: 회원 화면은 닫힌 까닭을 말하지 않는다
  for (const f of ['public/assets/js/app/pages/chat.js', 'public/assets/js/app/pages/matches.js', 'public/assets/js/app/pages/me.js', 'public/shared/connection-view.js']) {
    for (const why of ['기간 안에', '기간이 지나']) assert.ok(!read(f).includes(why), `${f}: '${why}'`);
  }
  // 409 뒤의 안내는 이스케이프해서 그린다
  assert.ok(guide.includes('esc(connectNote)'));
});

test('[소스 확인] chat.js: [연결하기] and [연결 취소] take the base (and, for a press, whether the partner is a virtual profile) right after tryStart and before the confirm window, the press confirm sentence comes only from confirmText, the base is sent as { base }, and the buttons are locked while the request runs', () => {
  const src = page('chat');
  const press = slice(src, "if (t.closest('[data-connect]'))", "if (t.closest('[data-cancel-connect]'))");
  before(press, 'connectGate.tryStart()', 'connectBase(conn)');
  before(press, 'connectBase(conn)', 'confirmDialog(', '기준값은 확인창을 띄우기 전에 잡아요');
  assert.match(press, /api\(`\/api\/app\/matches\/\$\{matchId\}\/connect`, \{ method: 'POST', body: \{ base \} \}\)/);
  const cancel = slice(src, "if (t.closest('[data-cancel-connect]'))", "if (t.closest('[data-report]'))");
  before(cancel, 'connectGate.tryStart()', 'cancelBase(conn)');
  before(cancel, 'cancelBase(conn)', 'confirmDialog(', '기준값은 확인창을 띄우기 전에 잡아요');
  assert.match(cancel, /api\(`\/api\/app\/matches\/\$\{matchId\}\/connect`, \{ method: 'DELETE', body: \{ base \} \}\)/);
  for (const [name, part] of [['연결하기', press], ['연결 취소', cancel]]) {
    const afterConfirm = part.slice(part.indexOf('confirmDialog('));
    for (const bad of ['connectBase(', 'cancelBase(', 'conn.status', 'conn.pressed', 'conn.quote']) assert.ok(!afterConfirm.includes(bad), `${name}: 확인창 뒤에 화면의 상태를 다시 읽지 않아요 (${bad})`);
    before(part, 'tryStart()', 'lockGuide()', `${name}: 확인창을 띄우기 전에 단추를 잠가요`);
    assert.match(part, /finally \{ connectGate\.end\(\); if \(ctx\.isActive\(\)\) lockGuide\(\); \}/, `${name}: 끝나면 (실패해도) 풀어요`);
    assert.ok(part.includes('if (!ok || !ctx.isActive()) return;'), `${name}: 확인창에서 취소하면 보내지 않아요`);
  }
  assert.ok(src.includes('const connectGate = createInFlight();'));
  const lock = slice(src, 'function lockGuide()', '\n  }\n');
  assert.ok(lock.includes('[data-connect], [data-cancel-connect]') && lock.includes('disabled = connectGate.busy'));
  // 확인창 문장은 confirmText 로만 만든다 (실제/가상 × 유료/무료 네 갈래는 connection-view.test.js 가 글자 그대로 본다).
  // 가상 상대인지는 누른 순간의 상태에서 기준값과 함께 잡는다
  assert.match(src, SHARED_IMPORT('confirmText'));
  before(press, 'connectBase(conn)', 'const trial = conn.trial === true;');
  before(press, 'const trial = conn.trial === true;', 'confirmDialog(', '가상 상대인지는 확인창 전에 잡아요');
  const dialog = slice(press, 'confirmDialog(', '});');
  assert.ok(dialog.includes('message: confirmText(base.quote, trial),'), '확인창 본문은 confirmText 하나로');
  assert.match(src, SHARED_IMPORT('confirmOkLabel'));
  assert.ok(dialog.includes('okLabel: confirmOkLabel(trial),'), '확인 단추 이름도 누른 순간의 trial 로 고른다 (가상 상대면 연결하기)');
  assert.ok(!src.includes("okLabel: '신청하기'"), "chat.js 에 단추 이름 '신청하기' 를 직접 쓰지 않아요");
  for (const fixed of ['모의 결제로', '상대도 누르면', '무료로 연결']) assert.ok(!src.includes(fixed), `chat.js 에 확인창 문장 '${fixed}' 를 직접 쓰지 않아요`);
});

test('[소스 확인] chat.js: a 409 connection_changed redraws from err.body.connection and says what changed; a null or connected body reloads the screen; 403/404 tell the server sentence and reload; it never presses again by itself; the account lock comes first in every new catch', () => {
  const api = read('public/assets/js/common/api.js');
  assert.ok(api.includes('this.body = body;'), '오류 객체는 본문을 body 로 실어요');
  const src = page('chat');
  const refused = slice(src, 'function connectRefused(', '\n  }\n');
  before(refused, "err.code === 'connection_changed'", 'toast(err.message', '409 는 일반 알림보다 먼저');
  assert.ok(refused.includes('const after = err.body?.connection ?? null;'));
  assert.ok(refused.includes('changeNotice(base, after)'));
  assert.ok(refused.includes('if (isLocked(after)) { showConnection(after, note); return; }'), '아직 잠겨 있으면 본문의 상태로 안내를 다시 그려요');
  assert.match(refused, /toast\(note, 'info'[^)]*\);\s*reloadRoom\(\);/, '연결됐거나 줄이 없으면 알리고 화면을 다시 불러와요');
  assert.ok(refused.includes('if (err.status === 403 || err.status === 404) reloadRoom();'), '정지·차단·없어짐은 서버의 지금 상태로 다시 불러와요');
  assert.ok(!refused.includes('/connect') && !refused.includes('api('), '거절된 뒤 스스로 다시 누르지 않아요');
  const show = slice(src, 'function showConnection(', '\n  }\n');
  assert.ok(show.includes('if (!isLocked(next)) { reloadRoom(); return; }'));
  assert.ok(src.includes('const reloadRoom = () => ctx.navigate(`/app/matches/${matchId}`, { replace: true });'));
  const press = slice(src, "if (t.closest('[data-connect]'))", "if (t.closest('[data-cancel-connect]'))");
  const cancel = slice(src, "if (t.closest('[data-cancel-connect]'))", "if (t.closest('[data-report]'))");
  accountLockFirst(press, '연결하기');
  accountLockFirst(cancel, '연결 취소');
  accountLockFirst(slice(src, 'const guideTimer = setInterval(', 'ctx.setCleanup(() => clearInterval(guideTimer))'), '기다리는 동안 다시 읽기');
  for (const part of [press, cancel]) assert.ok(part.includes('connectRefused(err, base)'));
  // 성공 알림을 새로 만들지 않는다 (화면이 응답의 상태로 바뀐다)
  assert.ok(!/toast\([^;\n]*'ok'/.test(press) && !/toast\([^;\n]*'ok'/.test(cancel));
});

test('[소스 확인] chat.js: the waiting re-read runs only while waiting and pressed, every 10 seconds or more, skips while a connect request or a window is open, drops a reply that started before a later connect, cancel or redraw, and stops when the screen is left', () => {
  const src = page('chat');
  const ms = Number(/const GUIDE_REREAD_MS = (\d+);/.exec(src)?.[1]);
  assert.ok(ms >= 10000, `다시 읽는 간격이 ${ms}ms 예요 (10초 이상)`);
  const branch = slice(src, '\n  if (locked) {', '\n  }\n');
  const poll = slice(branch, 'const guideTimer = setInterval(', 'ctx.setCleanup(() => clearInterval(guideTimer))');
  assert.ok(poll.includes('}, GUIDE_REREAD_MS);'));
  const guard = slice(poll, 'const guideTimer = setInterval(', 'try {');
  for (const s of ["conn.status === 'waiting' && conn.pressed", 'connectGate.busy', "document.querySelector('dialog[open]')", 'guideGate.tryStart()']) assert.ok(guard.includes(s), `읽기 전에 ${s} 를 봐요`);
  // 읽는 사이에 연결하기·취소가 시작됐거나 끝나 화면이 바뀌었으면 (번호가 움직였으면) 늦게 온 옛 응답으로 다시 그리지 않는다
  before(poll, 'const seq = connectSeq;', 'await api(`/api/app/matches/${matchId}`)', '읽기 전에 번호를 잡아요');
  before(poll, 'await api(`/api/app/matches/${matchId}`)', "if (!ctx.isActive() || seq !== connectSeq || connectGate.busy || document.querySelector('dialog[open]')) return;");
  before(poll, "if (!ctx.isActive() || seq !== connectSeq || connectGate.busy || document.querySelector('dialog[open]')) return;", 'showConnection(r.connection');
  assert.ok(slice(src, 'function showConnection(', '\n  }\n').includes('connectSeq += 1;'), '화면을 새 상태로 그릴 때마다 번호를 올려요');
  for (const from of ["if (t.closest('[data-connect]'))", "if (t.closest('[data-cancel-connect]'))"]) {
    const part = slice(src, from, 'finally {');
    before(part, 'tryStart()', 'connectSeq += 1;', `${from}: 요청을 시작할 때 번호를 올려요`);
    before(part, 'connectSeq += 1;', 'await ', `${from}: 확인창을 기다리기 전에`);
  }
  assert.match(poll, /finally \{ guideGate\.end\(\); \}/);
  assert.ok(branch.includes('ctx.setCleanup(() => clearInterval(guideTimer));'), '화면을 떠나면 멈춰요');
});

test('[소스 확인] chat.js: the head of a connected room shows connectedLabel (nothing for an open room without a line)', () => {
  const src = page('chat');
  assert.ok(src.includes('const connected = connectedLabel(conn);'));
  const head = slice(src, 'const headHtml = `', '`;\n');
  assert.ok(head.includes("${connected ? `<div class=\"conn-state mt-1\"><span class=\"badge badge-line\">${esc(connected)}</span></div>` : ''}"));
  assert.ok(head.includes('data-report') && head.includes('data-block'), '신고·차단은 잠긴 화면에서도 같은 머리에 있어요');
});

// ------------------------------------------------------------------ 세 화면 공통
test('[소스 확인] matches.js, chat.js and me.js write no amount digits (4,900 / 4900) and have no field for a card or account number', () => {
  for (const n of ['matches', 'chat', 'me']) {
    const src = page(n);
    assert.ok(!src.includes('4,900') && !src.includes('4900'), `${n}.js 에 금액 숫자가 글자로 있어요`);
    for (const bad of ['카드 번호', '카드번호', '계좌', 'card-number', 'cardNumber', 'account-number', 'accountNumber', 'autocomplete="cc-']) assert.ok(!src.includes(bad), `${n}.js: ${bad}`);
  }
  const me = page('me');
  const section = slice(me, '<h2 class="card-title">연결 내역</h2>', '</section>');
  assert.ok(!section.includes('<input') && !section.includes('<select') && !section.includes('<textarea'));
});

// ------------------------------------------------------------------ 매칭 목록 (matches.js)
test('[소스 확인] matches.js: a locked row shows only the listLabel badge in the last-message place (no greeting line); an open row keeps the last message or the greeting', () => {
  const src = page('matches');
  assert.match(src, SHARED_IMPORT('isLocked'));
  assert.match(src, SHARED_IMPORT('listLabel'));
  assert.ok(src.includes('const now = Date.now();'), '남은 시간은 그리는 순간의 시각으로');
  const lockedRow = slice(src, '${isLocked(m.connection)\n', '\n            : `<p>');
  assert.ok(lockedRow.includes('esc(listLabel(m.connection, now))'));
  assert.ok(lockedRow.includes('class="conn-state"') && lockedRow.includes('class="badge '));
  assert.ok(!lockedRow.includes('먼저 인사해 보세요') && !lockedRow.includes('lastMessage'), '연결 전 줄에는 인사 권유·마지막 메시지가 없어요');
  const openRow = slice(src, '\n            : `<p>', '</p>`}');
  assert.ok(openRow.includes("m.lastMessage ? esc(m.lastMessage.body) : '아직 대화가 없어요. 먼저 인사해 보세요!'"));
  const css = read('public/assets/css/app.css');
  assert.match(css, /\.match-row \.conn-state \{[^}]*white-space: normal;/, '좁은 폭에서 배지가 잘리지 않고 줄을 바꿔요');
  assert.match(css, /\.conn-state \.badge \{[^}]*white-space: normal;[^}]*height: auto;/);
});

// ------------------------------------------------------------------ 마이페이지 (me.js)
test('[소스 확인] me.js: 연결 내역 reads /api/app/me/payments after the page is drawn, lists date, nickname and paymentText, says so when empty, and on a failed read puts the error only in that box (account lock first)', () => {
  const src = page('me');
  assert.match(src, SHARED_IMPORT('paymentText'));
  const section = slice(src, '<h2 class="card-title">연결 내역</h2>', '</section>');
  assert.ok(section.includes('모의 결제 — 실제 돈은 나가지 않아요.'));
  assert.ok(section.includes('data-payments'));
  const load = slice(src, 'async function loadPayments()', '\n  }\n');
  assert.ok(load.includes("await api('/api/app/me/payments')"));
  before(load, "await api('/api/app/me/payments')", 'if (!ctx.isActive()) return;');
  assert.ok(load.includes('fmtDate(p.createdAt)') && load.includes('esc(p.partnerNickname)') && load.includes('esc(paymentText(p))'));
  assert.ok(load.includes("'<p class=\"muted small\">아직 연결 내역이 없어요.</p>'"));
  accountLockFirst(load, '연결 내역');
  const c = load.slice(load.indexOf('catch (err)'));
  assert.ok(c.includes('box.innerHTML = `<p class="error-text">연결 내역을 불러오지 못했어요. (${esc(err.message)})</p>`'), '실패하면 이 묶음에만 오류 안내');
  assert.ok(!c.includes('navigate(') && !c.includes('main.innerHTML'), '다른 묶음은 그대로 둬요');
  // 화면을 다 그린 뒤 따로 읽는다 (읽지 못해도 마이페이지의 다른 묶음은 그려진다)
  before(src, 'main.innerHTML = `', 'loadPayments();');
  assert.ok(!/await loadPayments\(\)/.test(src), '내역 읽기를 기다리지 않고 다른 일을 이어 가요');
  assert.ok(!/toast\([^;\n]*'ok'/.test(load));
});

// ------------------------------------------------------------------ 매칭 순간의 문장 (요금이 켜져 있어도 꺼져 있어도 참)
test('[소스 확인] member app: the sentences shown at the moment of a match (new-match toast, today\'s result card, match list head, empty appointments) no longer say the member can greet or talk right away; the greeting inside an already open room stays', () => {
  const main = read('public/assets/js/app/main.js');
  assert.ok(main.includes("toast('새로운 매칭이 생겼어요! [매칭·대화]에서 확인해 보세요 💌', 'ok', 5000);"));
  const today = page('today');
  const card = slice(today, 'function resultHtml(', '\n  }\n');
  assert.ok(card.includes('<h3>매칭됐어요!</h3><p class="muted">서로 마음이 통했어요. [매칭·대화]에서 확인해 보세요.</p><a class="btn btn-primary btn-sm" href="/app/matches/${matchId}">매칭 보러 가기</a>'));
  assert.ok(page('matches').includes('<p>서로 마음이 통한 분들이에요. 대화와 약속 조율은 대화방에서 해요.</p>'));
  assert.ok(page('me').includes("'<p class=\"muted small\">아직 약속이 없어요. 약속은 대화방에서 바다에게 부탁해요.</p>'"));
  for (const [name, src] of [['main.js', main], ['today.js', today], ['matches.js', page('matches')], ['me.js', page('me')], ['candidates.js', page('candidates')]]) {
    for (const bad of ['인사를 건네', '대화하러 가기', '대화하고 바다에게', '대화방에서 바다에게 약속을 부탁해 보세요']) assert.ok(!src.includes(bad), `${name}: '${bad}'`);
  }
  // 이미 열린 대화방 안에서만 보이는 첫 인사 안내는 그대로 (대화방이 열려 있어야 그려진다)
  const chat = page('chat');
  assert.ok(chat.includes('님과 매칭됐어요! 바다의 추천 이유에 나온 공통 관심사로 인사를 건네 보세요.'));
  before(chat, '\n  if (locked) {', '공통 관심사로 인사를 건네 보세요.', '잠긴 화면은 그 앞에서 돌아가요');
});

test('[소스 확인] docs/DESIGN_SYSTEM.md lists the four member-app classes added for the connection fee', () => {
  const doc = read('docs/DESIGN_SYSTEM.md');
  for (const cls of ['.connect-card', '.connect-body', '.conn-state', '.pay-row']) assert.ok(doc.includes(`\`${cls}\``), `${cls} 가 문서에 없어요`);
  const css = read('public/assets/css/app.css');
  for (const cls of ['.connect-card', '.connect-body', '.conn-state', '.pay-row']) assert.ok(css.includes(cls), `${cls} 가 app.css 에 있어요`);
});
