// 고침 8차-b U3·U4: 문구·미리보기·감사 로그 목록, 미디어 고르기 창, 회원 화면의 늦은 응답과 거절 뒤 화면.
//  - applyTheme 와 감사 로그 목록 비교는 실제로 돌려 본다.
//  - 화면 코드(브라우저 전용)는 소스 확인 시험이다 (이름에 '[소스 확인]' 을 붙였다). 동작을 보증하는 시험이 아니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { AUDIT_ACTIONS } from '../public/shared/audit-actions.js';
import { applyTheme } from '../public/assets/js/common/theme.js';
import { fontOf, FONT_OPTIONS } from '../public/shared/sections.js';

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
const files = (dir, ext = '.js') => readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && e.name.endsWith(ext)).map((e) => join(e.parentPath ?? e.path, e.name));

// ------------------------------------------------------------------ C-1: 미리보기 문서의 글꼴 링크
function fakeDocument({ withLink = false } = {}) {
  const made = [];
  const mk = (tag) => {
    const attrs = {};
    return { tag, id: '', rel: '', setAttribute(k, v) { attrs[k] = v; }, getAttribute(k) { return attrs[k] ?? null; }, attrs };
  };
  const links = withLink ? [Object.assign(mk('link'), { id: 'theme-font' })] : [];
  const doc = {
    getElementById: (id) => links.find((l) => l.id === id) || null,
    createElement: (tag) => { const el = mk(tag); made.push(el); return el; },
    head: { appendChild: (el) => links.push(el) },
  };
  const style = { vars: {}, setProperty(k, v) { this.vars[k] = v; } };
  return { doc, made, links, rootEl: { ownerDocument: doc, style } };
}

test('[8b-C-1] applyTheme works on the document the given root belongs to (the preview iframe), not on the admin page, and sets that font\'s CSS address', () => {
  const noto = FONT_OPTIONS.find((f) => f.family === 'Noto Sans KR');
  const f = fakeDocument();
  applyTheme({ font: { family: 'Noto Sans KR', baseSize: 16 } }, f.rootEl);
  assert.equal(f.links.length, 1, '글꼴 링크 하나를 그 문서에 만들어요');
  assert.equal(f.links[0].id, 'theme-font');
  assert.equal(f.links[0].rel, 'stylesheet');
  assert.equal(f.links[0].getAttribute('href'), noto.cssUrl);
  assert.ok(Object.keys(f.rootEl.style.vars).length > 0, 'CSS 변수도 그 문서의 루트에 들어가요');
});

test('[8b-C-1] applyTheme reuses the link that is already there (changing the font twice leaves one link, with the latest address)', () => {
  const f = fakeDocument({ withLink: true });
  applyTheme({ font: { family: 'Gowun Dodum' } }, f.rootEl);
  applyTheme({ font: { family: 'IBM Plex Sans KR' } }, f.rootEl);
  assert.equal(f.made.length, 0, '새 링크를 만들지 않아요');
  assert.equal(f.links.length, 1);
  assert.equal(f.links[0].getAttribute('href'), fontOf('IBM Plex Sans KR').cssUrl);
});

test('[8b-C-1][소스 확인] design.js: live() hands the preview document\'s root to applyTheme, only when the frame document can be read, and an error there cannot stop the contrast check', () => {
  const src = read('public/assets/js/admin/pages/design.js');
  assert.ok(src.includes("import { applyTheme } from '../../common/theme.js'"));
  const live = slice(src, 'function live()', 'frame.addEventListener');
  assert.ok(live.includes('applyTheme(s, doc2.documentElement)'));
  assert.match(live, /try \{[\s\S]*applyTheme\(s, doc2\.documentElement\)[\s\S]*\} catch/);
  assert.ok(live.includes('doc2?.documentElement') || live.includes('doc2 && doc2.documentElement'), '문서가 아직 안 읽혔을 때');
  before(live, 'applyTheme(', 'themeContrast(', '대비 표시는 미리보기 문서와 상관없이 계속 돼야 해요');
  // 글꼴을 바꿀 때 live() 가 불린다
  assert.match(src, /data-font\]'\)\) \{ s\.font\.family = ev\.target\.value; changed\(\); \}/);
});

test('[8b-C-1][소스 확인] common/theme.js: applyTheme uses root.ownerDocument for every document call (none left on the global document)', () => {
  const src = read('public/assets/js/common/theme.js');
  const body = slice(src, 'export function applyTheme', '\n}\n');
  assert.ok(body.includes('root.ownerDocument'));
  assert.ok(!/\bdocument\.(getElementById|createElement|head)/.test(body), 'document. 를 바로 쓰는 곳이 남았어요');
});

test('[8b-C-1] the admin guide and the comments say what the preview really shows: colors, font and size at once; logo after saving; the favicon only after approval and publishing', () => {
  const g = read('docs/ADMIN_GUIDE.md');
  assert.ok(g.includes('색·글꼴·기본 글자 크기는 바꾸는 즉시 오른쪽 미리보기에 반영돼요. 로고는 [초안 저장]을 누른 뒤 미리보기에 반영돼요. 파비콘은 승인·게시 뒤 브라우저 탭에 보여요 (미리보기에는 나오지 않아요).'));
  assert.ok(!g.includes('로고·파비콘은 [초안 저장]을 누른 뒤 미리보기에 반영돼요'));
  const design = read('public/assets/js/admin/pages/design.js').split('\n')[0];
  assert.ok(design.includes('파비콘') && /게시/.test(design), `design.js 첫 줄: ${design}`);
  assert.ok(!design.includes('로고·파비콘. 미리보기에 바로 반영'), design);
  const theme = read('public/assets/js/common/theme.js').split('\n')[0];
  assert.ok(!theme.includes('디자인 설정을 화면에 바로 반영'), theme);
  assert.ok(theme.includes('색') && theme.includes('글꼴'), theme);
  // 사실 확인: 서버의 <link rel="icon"> 은 게시본 설정으로 만든다 (초안 파비콘을 미리보기에 넣는 코드는 없다)
  const pages = read('server/routes/pages.js');
  assert.ok(pages.includes('const { doc } = getPublished(db)'));
});

// ------------------------------------------------------------------ C-r2: 감사 로그 '동작' 필터
function serverActionNames() {
  const names = new Set();
  const nonLiteral = [];
  for (const f of files('server')) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\baudit\(req,\s*(['"])([a-z_.]+)\1/g)) names.add(m[2]);
    for (const m of src.matchAll(/(?<!function )\baudit\(req,\s*[^\s'"]/g)) nonLiteral.push(f);
    for (const m of src.matchAll(/\baction:\s*(['"])([a-z_.]+)\1/g)) names.add(m[2]);
  }
  return { names, nonLiteral };
}

test('[8b-C-r2][소스 확인] the audit-log action filter lists exactly the actions the server writes (a new or renamed action fails here until the list is updated)', () => {
  const { names, nonLiteral } = serverActionNames();
  assert.deepEqual(nonLiteral, [], '동작 이름을 글자로 적지 않은 audit() 호출이 있으면 이 시험이 못 봐요');
  // 서버 코드가 SQL 로 직접 넣는 동작: 초기 데이터 생성 (server/seed/index.js)
  assert.ok(read('server/seed/index.js').includes("values ('system', 'seed', ?, ?)"), 'seed 동작을 넣는 줄이 바뀌었어요');
  names.add('seed');
  assert.ok(names.size >= 30, `서버 동작 이름을 못 모았어요 (${names.size}개)`);
  const listed = new Set(AUDIT_ACTIONS);
  assert.equal(listed.size, AUDIT_ACTIONS.length, '목록에 같은 이름이 두 번 있어요');
  const missing = [...names].filter((n) => !listed.has(n)).sort();
  const extra = [...listed].filter((n) => !names.has(n)).sort();
  assert.deepEqual(missing, [], `서버가 남기지만 필터 목록에 없는 동작: ${missing.join(', ')}`);
  assert.deepEqual(extra, [], `필터 목록에 있지만 서버가 남기지 않는 동작: ${extra.join(', ')}`);
});

test('[8b-C-r2] the six actions the pre-check named are in the list, and every name looks like group.action', () => {
  for (const a of ['post.request', 'post.restore_revision', 'media.update', 'admin.unlock', 'venue.hide', 'venue.delete']) assert.ok(AUDIT_ACTIONS.includes(a), a);
  for (const a of AUDIT_ACTIONS) assert.match(a, /^[a-z_]+(\.[a-z_]+)?$/);
});

test('[8b-C-r2][소스 확인] history.js takes its action list from the shared module and has no list of its own', () => {
  const src = read('public/assets/js/admin/pages/history.js');
  assert.ok(src.includes("import { AUDIT_ACTIONS } from '../../../../shared/audit-actions.js'"));
  assert.ok(src.includes('AUDIT_ACTIONS.map('));
  assert.ok(!/const ACTIONS\s*=/.test(src));
});

// ------------------------------------------------------------------ C-r3: 설정 도움말
test('[8b-C-r3] the settings help says what the code does: demo mode off hides the code even when the mode is demo (see [인증 코드 조회]); SMS refuses the request (503) and signup is blocked', () => {
  const s = read('public/assets/js/admin/pages/settings.js');
  const g = read('docs/ADMIN_GUIDE.md');
  assert.ok(s.includes("끄면 인증 방식이 '데모'여도 인증번호는 화면에 나가지 않고 '관리자 확인'처럼 [인증 코드 조회]에서만 보여요."));
  assert.ok(!s.includes('끄면 인증번호는 화면에 나가지 않고, 인증 방식이'));
  assert.ok(s.includes('고르면 인증번호 요청이 거절돼 가입이 막혀요.'));
  assert.ok(!s.includes('코드가 어디에도 보이지 않아'));
  // 안내서와 같은 뜻
  assert.ok(g.includes("끄면 인증 방식이 '데모'여도 인증번호가 화면에 나가지 않고"));
  assert.ok(g.includes('고르면 인증번호 요청이 거절돼 가입이 막혀요'));
  // 코드 사실
  const v = read('server/services/verification.js');
  assert.ok(v.includes("mode === 'demo' && !getSetting(db, 'demo_mode') ? 'admin' : mode"));
  assert.ok(v.includes("HttpError(503, 'verify_unavailable'"));
});

// ------------------------------------------------------------------ C-r4: 패스 이유 창
test('[8b-C-r4][소스 확인] today.js: the pass-reason window does not call the reason optional, and decide(\'pass\') is only called inside an `if (reason && …)` (source text only)', () => {
  const t = read('public/assets/js/app/pages/today.js');
  const dlg = slice(t, 'function askPassReason()', '\nexport async function render');
  assert.ok(!dlg.includes('(선택)'));
  assert.ok(dlg.includes('패스하려면 이유를 하나 골라 주세요.'));
  assert.ok(dlg.includes('고르지 않고 닫으면 패스하지 않아요.'));
  // 사실: 이유가 없으면 decide 를 부르지 않는다
  assert.match(t, /if \(reason && ctx\.isActive\(\)\) decide\('pass', reason\)/);
});

// ------------------------------------------------------------------ U4: 미디어 고르기 창
test('[8b-U4][소스 확인] pickMedia: only the last list read draws (an older read cannot cover a just-uploaded image), an upload and a second press are not sent twice, and nothing is drawn after the window closed', () => {
  const src = read('public/assets/js/admin/form-builder.js');
  assert.match(src, /import \{[^}]*createLatestRead[^}]*createInFlight[^}]*\} from '..\/..\/..\/shared\/edit-guard\.js'|import \{[^}]*createInFlight[^}]*createLatestRead[^}]*\} from '..\/..\/..\/shared\/edit-guard\.js'/);
  const pick = slice(src, 'export function pickMedia()', '\nfunction counter(');
  assert.ok(pick.includes('const readLatest = createLatestRead()'));
  assert.ok(pick.includes('const gate = createInFlight()'));
  const load = slice(pick, 'const load = async () =>', 'const upload');
  before(load, 'await readLatest(', 'if (got.stale', '늦은 목록은 버려요');
  before(load, 'if (got.stale', 'grid.innerHTML', '옛 응답이면 격자를 그리지 않아요');
  assert.ok(load.includes('dlg.isConnected'), '닫은 뒤 온 응답은 그리지 않아요');
  const up = slice(pick, 'const upload', 'dlg.addEventListener(\'click\'');
  before(up, 'gate.tryStart()', "api('/api/admin/media'", '올리는 동안 같은 요청이 겹치지 않아요');
  assert.match(up, /finally \{[^}]*gate\.end\(\)/);
  assert.ok(up.includes('await load()'), '올린 뒤 목록을 다시 읽고 기다려요');
  assert.ok(/await load\(\)[\s\S]*catch \(err\) \{ toast\(`이미지는 올렸지만/.test(up) && up.includes('toast(err.message'), '올린 뒤 목록 읽기가 실패해도 오류 안내가 나가요');
  // 여는 순간의 첫 읽기도 같은 길
  assert.match(pick, /load\(\)\.catch\(/);
});

// ------------------------------------------------------------------ U4: 회원 화면
test('[8b-U4][소스 확인] candidates.js: only the response of the last filter request is drawn, and a failed read does not leave the spinner', () => {
  const src = read('public/assets/js/app/pages/candidates.js');
  assert.match(src, /import \{[^}]*createLatestRead[^}]*\} from '..\/..\/..\/..\/shared\/edit-guard\.js'/);
  assert.ok(src.includes('const readLatest = createLatestRead()'));
  const load = slice(src, 'async function load()', '\n  function detail');
  before(load, 'await readLatest(', 'if (got.stale', '');
  before(load, 'if (got.stale', 'items = r.items', '옛 응답이면 목록을 바꾸지 않아요');
  before(load, 'if (got.stale', 'grid.innerHTML = items.length', '옛 응답이면 격자를 그리지 않아요');
  assert.ok(load.includes('ctx.isActive()'));
  assert.match(load, /catch \(err\)[\s\S]*throw err/);
  assert.match(src, /addEventListener\('reset', \(\) => setTimeout\(\(\) => load\(\)\.catch\(/, '초기화 뒤 읽기 오류가 잡히지 않은 채 남지 않아요');
});

test('[8b-U4][소스 확인] today.js: a 409 on the decision (already_decided, not_today_pick, no_pick, anything else) shows the server sentence and re-reads today from the server; the old buttons do not stay', () => {
  const src = read('public/assets/js/app/pages/today.js');
  assert.ok(/import \{[^}]*isConflictError[^}]*\} from '..\/..\/..\/..\/shared\/edit-guard\.js'/.test(src));
  const decide = slice(src, 'async function decide(', '\n  main.addEventListener');
  const c = slice(decide, 'catch (err)', 'finally');
  before(c, 'ctx.isActive()', 'toast(', '떠난 화면은 안내도 하지 않아요');
  assert.ok(c.includes("err.code === 'not_today_pick' || err.code === 'no_pick'"));
  assert.match(c, /isConflictError\(err\)[\s\S]*ctx\.navigate\('\/app\/today', \{ replace: true \}\)/);
  // '추천이 바뀌었어요' 문장은 추천이 바뀐 두 코드에만 쓴다 (이미 결정한 경우에는 서버 문장)
  const changed = c.indexOf('추천이 바뀌었어요');
  const gate = c.indexOf("err.code === 'not_today_pick'");
  assert.ok(changed > gate && changed - gate < 200, '바뀐 추천 문장은 그 두 코드 조건 안에서만 써요');
  assert.ok(c.includes(': err.message'));
});

test('[8b-U4][소스 확인] today.js: decide and [하루 넘기기] cannot be sent twice, the pass window cannot be opened twice, and a response after leaving the screen does not navigate', () => {
  const src = read('public/assets/js/app/pages/today.js');
  assert.ok(src.includes('createInFlight'));
  const decide = slice(src, 'async function decide(', '\n  main.addEventListener');
  before(decide, 'tryStart()', "api('/api/app/today/decide'", '');
  assert.match(decide, /finally \{[^}]*end\(\)/);
  const click = slice(src, "main.addEventListener('click'", "const onMatch");
  assert.ok(click.includes('asking.tryStart()') && /finally \{[^}]*asking\.end\(\)/.test(click));
  const adv = slice(click, "'[data-advance]'", '\n  });');
  before(adv, 'tryStart()', "api('/api/app/demo/advance-day'", '');
  before(adv, "api('/api/app/demo/advance-day'", 'ctx.isActive()', '');
  before(adv, 'ctx.isActive()', "ctx.navigate('/app/today'", '');
  assert.match(adv, /finally \{[^}]*end\(\)/);
});

test('[8b-U4][소스 확인] interview.js: a 409 on an answer (interview_finished, data_changed, ...) shows the server sentence and re-reads the interview from the server; a failed re-read locks the input', () => {
  const src = read('public/assets/js/app/pages/interview.js');
  assert.ok(/import \{[^}]*isConflictError[^}]*\} from '..\/..\/..\/..\/shared\/edit-guard\.js'/.test(src));
  assert.ok(src.includes('rereadAfterWrite'));
  const resync = slice(src, 'async function resync()', '\n  async function answer');
  assert.ok(resync.includes("api('/api/app/interview')"));
  for (const part of ['state = ', 'log.innerHTML', 'setProgress()', 'drawDraft()', 'drawInput()']) assert.ok(resync.includes(part), part);
  assert.ok(resync.includes('state.done'), '끝난 인터뷰면 끝났다는 안내를 보여요');
  const ans = slice(src, 'async function answer(', '\n  function drawDraft');
  const c = slice(ans, 'catch (err)', '\n    }\n  }');
  before(c, 'ctx.isActive()', 'toast(', '');
  assert.match(c, /isConflictError\(err\)[\s\S]*syncOrLock\(\)/);
  assert.ok(c.includes('toast(err.message'));
  // 다시 읽기에 실패하면 입력을 풀지 않는다
  assert.match(src, /syncOrLock = \(\) => rereadAfterWrite\(resync, \(msg\) =>[\s\S]*disabled = true/);
});

test('[8b-U4][소스 확인] interview.js: saving the draft runs under a lock, a 409 there keeps the typed draft (9차), and nothing navigates after the screen was left', () => {
  const src = read('public/assets/js/app/pages/interview.js');
  const accept = slice(src, "form.addEventListener('submit'", "box.scrollIntoView");
  before(accept, 'tryStart()', "api('/api/app/interview/accept'", '');
  assert.match(accept, /finally \{[^}]*end\(\)/);
  before(accept, "api('/api/app/interview/accept'", 'ctx.isActive()', '');
  before(accept, 'ctx.isActive()', "ctx.navigate('/app/today')", '');
  // 고침 9차: 초안 저장이 409·404 로 거절돼도 다시 읽어 초안을 덮어쓰지 않고, 폼을 잠가 두고 안내를 남긴다 (사용자가 단추를 눌러야 다시 읽는다). 자세한 것은 screens-9-member.test.js
  assert.ok(accept.includes('keepsEntry(err)') && !accept.includes('syncOrLock()'));
});

test('[8b-U4][소스 확인] chat.js: a 409 on [이 약속 확정하기] or [만났어요] reads the appointment again at once instead of waiting for the 3-second poll (feedback: see 9-C, it keeps the typed line)', () => {
  const src = read('public/assets/js/app/pages/chat.js');
  assert.ok(/import \{[^}]*isConflictError[^}]*\} from '..\/..\/..\/..\/shared\/edit-guard\.js'/.test(src));
  const refresh = slice(src, 'async function refreshAppointment()', '\n  // ---------------- 이벤트');
  assert.ok(refresh.includes('await pullNew()'));
  assert.ok(refresh.includes('drawPlan()'));
  assert.ok(refresh.includes('ctx.isActive()'));
  for (const [from, to] of [["t.closest('[data-confirm]')", "if (t.closest('[data-met]'))"], ["t.closest('[data-met]')", 'const star = ']]) {
    const part = slice(src, from, to);
    assert.match(part, /isConflictError\(err\)[\s\S]*refreshOrLock\(\)/, from);
    assert.ok(part.includes('toast(err.message'), from);
    assert.ok(part.includes('tryStart()'), `${from} 두 번 누르기`);
  }
  const fb = slice(src, "main.addEventListener('submit'", 'function report()');
  // 고침 9차: 피드백은 다시 그리면 적던 한 줄이 사라지므로 409·404 에서 다시 읽어 그리지 않고 그 폼을 잠가 둔다 (screens-9-member.test.js 가 본다)
  assert.ok(fb.includes('keepsEntry(err)') && !fb.includes('refreshOrLock()'));
  assert.ok(fb.includes('tryStart()'));
});

test('[8b-U4][소스 확인] chat.js: the poll does not overlap itself, and a late poll response after leaving the screen draws nothing', () => {
  const src = read('public/assets/js/app/pages/chat.js');
  const poll = slice(src, 'const timer = setInterval(', 'ctx.setCleanup(() => clearInterval(timer))');
  assert.ok(poll.includes('pollGate.tryStart()'));
  assert.match(poll, /finally \{[^}]*pollGate\.end\(\)/);
  assert.ok(poll.includes('await pullNew()'));
  const pull = slice(src, 'async function pullNew()', '\n  }\n');
  before(pull, 'await api(', 'ctx.isActive()', '읽은 뒤 화면이 아직 열려 있는지 봐요');
});

test('[8b-U4][소스 확인] signup.js: after a successful signup the button stays locked until the page moves on (no second signup that would answer phone_taken)', () => {
  const src = read('public/assets/js/auth/signup.js');
  const pw = slice(src, 'function stepPassword()', 'function render()');
  assert.ok(/let signedUp = false/.test(pw));
  assert.match(pw, /finally \{ if \(!signedUp\) setBusy\(form, false\); \}/);
  const after = slice(pw, "location.href = '/app/interview'", 'catch (err)');
  assert.ok(!after.includes('disabled = false'));
  assert.match(pw, /finally \{ if \(!(done|signedUp)\) setBusy\(form, false\); \}/);
});

test('[8b-U4][소스 확인] login.js: the submit is not sent twice while a login request is in flight', () => {
  const src = read('public/assets/js/auth/login.js');
  assert.ok(src.includes('createInFlight'));
  before(src, 'tryStart()', "api('/api/auth/login'", '');
  assert.match(src, /catch \(e\) \{[^}]*gate\.end\(\)/, '실패하면 다시 보낼 수 있게 풀어요 (성공하면 이동하는 동안 잠긴 채 둬요)');
});

test('[8b-U4] the member and sign-in screen files are exactly the nine this round reviewed (a new file fails here until it is reviewed against the same rules and added to this list)', () => {
  const found = [...files('public/assets/js/app/pages'), ...files('public/assets/js/auth')].map((f) => f.split(/[\\/]/).pop()).sort();
  assert.deepEqual(found, ['candidates.js', 'chat.js', 'districts.js', 'interview.js', 'login.js', 'matches.js', 'me.js', 'signup.js', 'today.js']);
});
