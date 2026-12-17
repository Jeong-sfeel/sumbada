// 고침 10차-c — 창(dialog)이 열려 있을 때 알림(toast)이 창의 흐린 배경 뒤에 깔리지 않게 한다.
//  - 알림 묶음(.toast-wrap)은 가장 나중에 열린 창 안에 둔다. 열린 창이 없으면 body.
//  - 창이 닫히면(이 앱의 창은 닫히면 스스로 지워진다) 묶음은 남은 창 또는 body 로 옮겨, 띄운 알림이 같이 지워지지 않게 한다.
//  - 새 창이 열리면 openDialog 가 묶음을 그 창으로 옮긴다.
//  진짜 브라우저 대신 가짜 문서(최소한의 DOM 흉내)로 실제 코드를 돌린다. 화면 파일 검사는 이름에 '[소스 확인]'.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as dom from '../public/assets/js/common/dom.js';
import { lockForAccountChange } from '../public/assets/js/common/account-lock.js';

const { toast, openDialog } = dom;
const placeToasts = (...a) => dom.placeToasts(...a);

// ---------- 가짜 DOM ----------
class El {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
    this.parentNode = null;
    this.children = [];
    this.attrs = {};
    this.listeners = [];
    this.textContent = '';
    this.dataset = {};
  }
  get className() { return this.attrs.class ?? ''; }
  set className(v) { this.attrs.class = v; }
  get open() { return 'open' in this.attrs; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  _detach() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  appendChild(c) { c._detach(); c.parentNode = this; this.children.push(c); return c; }
  append(...cs) { for (const c of cs) this.appendChild(c); }
  prepend(c) { c._detach(); c.parentNode = this; this.children.unshift(c); }
  remove() { this._detach(); }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === this.ownerDocument.root; }
  addEventListener(type, fn, opts) { this.listeners.push({ type, fn, once: !!(opts && opts.once) }); }
  removeEventListener(type, fn) { this.listeners = this.listeners.filter((l) => !(l.type === type && l.fn === fn)); }
  dispatch(type) {
    for (const l of [...this.listeners]) {
      if (l.type !== type) continue;
      if (l.once) this.listeners = this.listeners.filter((x) => x !== l);
      l.fn({ type, target: this });
    }
  }
  walk(out = []) { for (const c of this.children) { out.push(c); c.walk(out); } return out; }
  querySelectorAll(sel) {
    if (sel === 'dialog[open]') return this.walk().filter((e) => e.tagName === 'DIALOG' && e.open);
    return [];
  }
  contains(el) { return this.walk().includes(el); }
  // 창 흉내: showModal 은 open 을 켜고, close 는 open 을 끄고 close 이벤트를 낸다.
  showModal() { this.setAttribute('open', ''); }
  close() { delete this.attrs.open; this.dispatch('close'); }
}
function fakeDoc() {
  const doc = {
    root: null, body: null, documentElement: { dataset: {} },
    createElement: (tag) => new El(tag, doc),
    querySelectorAll: (sel) => doc.root.querySelectorAll(sel),
    addEventListener() {},
  };
  doc.root = new El('html', doc);
  doc.body = new El('body', doc);
  doc.root.appendChild(doc.body);
  return doc;
}
// 이 앱의 창처럼: body 에 붙이고, 닫히면 스스로 지워진다 (confirmDialog 와 같은 모양).
function addDialog(doc, { open = true } = {}) {
  const d = doc.createElement('dialog');
  d.addEventListener('close', () => d.remove());
  doc.body.appendChild(d);
  if (open) d.showModal();
  return d;
}
const wrapOf = (doc) => doc.root.walk().filter((e) => e.className === 'toast-wrap');
const texts = (w) => w.children.map((c) => c.textContent);

// ---------- 시험 ----------
test('[10c-1] toast with no open dialog: one .toast-wrap sits in body and holds the message', () => {
  const doc = fakeDoc();
  toast('저장했어요.', 'ok', 20, doc);
  const wraps = wrapOf(doc);
  assert.equal(wraps.length, 1);
  assert.equal(wraps[0].parentNode, doc.body);
  assert.deepEqual(texts(wraps[0]), ['저장했어요.']);
});

test('[10c-2] toast with one open dialog: the .toast-wrap sits inside that dialog, not in body', () => {
  const doc = fakeDoc();
  const d = addDialog(doc);
  toast('값을 적어 주세요: 위도, 경도', 'danger', 20, doc);
  const [w] = wrapOf(doc);
  assert.equal(w.parentNode, d);
  assert.equal(doc.body.children.includes(w), false);
});

test('[10c-3] toast with two open dialogs: the .toast-wrap sits in the later one', () => {
  const doc = fakeDoc();
  const first = addDialog(doc);
  const second = addDialog(doc);
  toast('안내', 'info', 20, doc);
  assert.equal(wrapOf(doc)[0].parentNode, second);
  assert.equal(first.children.length, 0);
});

test('[10c-4] toast ignores a dialog that is not open', () => {
  const doc = fakeDoc();
  addDialog(doc, { open: false });
  toast('안내', 'info', 20, doc);
  assert.equal(wrapOf(doc)[0].parentNode, doc.body);
});

test('[10c-5] the only open dialog closes (and removes itself): the .toast-wrap moves to body and keeps its toast', () => {
  const doc = fakeDoc();
  const d = addDialog(doc);
  toast('저장했어요.', 'ok', 20, doc);
  d.close();
  const wraps = wrapOf(doc);
  assert.equal(wraps.length, 1);
  assert.equal(wraps[0].parentNode, doc.body);
  assert.equal(wraps[0].isConnected, true);
  assert.deepEqual(texts(wraps[0]), ['저장했어요.']);
});

test('[10c-6] the later of two dialogs closes: the .toast-wrap moves to the remaining open dialog with its toast', () => {
  const doc = fakeDoc();
  const first = addDialog(doc);
  const second = addDialog(doc);
  toast('저장했어요.', 'ok', 20, doc);
  second.close();
  const [w] = wrapOf(doc);
  assert.equal(w.parentNode, first);
  assert.deepEqual(texts(w), ['저장했어요.']);
  first.close();
  assert.equal(wrapOf(doc)[0].parentNode, doc.body);
  assert.deepEqual(texts(wrapOf(doc)[0]), ['저장했어요.']);
});

test('[10c-7] closing the dialog that does NOT hold the .toast-wrap leaves the wrap where it is', () => {
  const doc = fakeDoc();
  const first = addDialog(doc);
  const second = addDialog(doc);
  toast('안내', 'info', 20, doc);
  first.close();
  assert.equal(wrapOf(doc)[0].parentNode, second);
});

test('[10c-8] a dialog opened through openDialog while a toast shows takes the .toast-wrap along (toast kept)', () => {
  const doc = fakeDoc();
  toast('저장했어요.', 'ok', 20, doc);
  assert.equal(wrapOf(doc)[0].parentNode, doc.body);
  const d = doc.createElement('dialog');
  d.addEventListener('close', () => d.remove());
  doc.body.appendChild(d);
  openDialog(d);
  const wraps = wrapOf(doc);
  assert.equal(wraps.length, 1);
  assert.equal(wraps[0].parentNode, d);
  assert.deepEqual(texts(wraps[0]), ['저장했어요.']);
  d.close();
  assert.equal(wrapOf(doc)[0].parentNode, doc.body);
});

test('[10c-9] openDialog moves the .toast-wrap into the dialog it opens even when an earlier open dialog is later in the page order', () => {
  const doc = fakeDoc();
  const opened = doc.createElement('dialog');
  opened.addEventListener('close', () => opened.remove());
  const other = addDialog(doc);
  doc.body.prepend(opened); // 문서 순서로는 other 보다 앞
  toast('안내', 'info', 20, doc);
  assert.equal(wrapOf(doc)[0].parentNode, other);
  openDialog(opened);
  assert.equal(wrapOf(doc)[0].parentNode, opened);
});

test('[10c-10] placeToasts with no toast shown yet creates nothing', () => {
  const doc = fakeDoc();
  addDialog(doc);
  placeToasts(doc);
  assert.equal(wrapOf(doc).length, 0);
});

test('[10c-11] a dialog taken out of the page without a close event: the next toast puts the .toast-wrap back in body', () => {
  const doc = fakeDoc();
  const d = addDialog(doc);
  toast('하나', 'info', 20, doc);
  d.remove();
  toast('둘', 'info', 20, doc);
  const wraps = wrapOf(doc);
  assert.equal(wraps.length, 1);
  assert.equal(wraps[0].parentNode, doc.body);
  assert.deepEqual(texts(wraps[0]), ['하나', '둘']);
});

test('[10c-12] a dialog that closes and reopens (not removed) keeps working: the .toast-wrap follows it each time', () => {
  const doc = fakeDoc();
  const d = doc.createElement('dialog'); // 지워지지 않는 창
  doc.body.appendChild(d);
  d.showModal();
  toast('하나', 'info', 20, doc);
  assert.equal(wrapOf(doc)[0].parentNode, d);
  d.close();
  assert.equal(wrapOf(doc)[0].parentNode, doc.body);
  openDialog(d);
  assert.equal(wrapOf(doc)[0].parentNode, d);
  d.close();
  assert.equal(wrapOf(doc)[0].parentNode, doc.body);
  assert.equal(wrapOf(doc).length, 1);
});

test('[10c-13] the account-lock banner and the .toast-wrap share an open dialog; after it closes both are in body', () => {
  const doc = fakeDoc();
  const d = addDialog(doc);
  assert.equal(lockForAccountChange('다른 계정으로 로그인됐어요.', doc), true);
  toast('안내', 'danger', 20, doc);
  const banners = () => doc.root.walk().filter((e) => 'data-account-lock' in e.attrs);
  assert.equal(banners().length, 1);
  assert.equal(banners()[0].parentNode, d);
  assert.equal(wrapOf(doc)[0].parentNode, d);
  d.close();
  assert.equal(banners().length, 1);
  assert.equal(banners()[0].isConnected, true);
  assert.equal(banners()[0].parentNode, doc.body);
  assert.equal(wrapOf(doc)[0].parentNode, doc.body);
  assert.deepEqual(texts(wrapOf(doc)[0]), ['안내']);
});

test('[10c-14] a toast that arrives after the lock banner is drawn does not remove the banner, and the other way round', () => {
  const doc = fakeDoc();
  toast('먼저', 'info', 20, doc);
  lockForAccountChange('문장입니다.', doc);
  toast('나중', 'info', 20, doc);
  const banners = doc.root.walk().filter((e) => 'data-account-lock' in e.attrs);
  assert.equal(banners.length, 1);
  assert.equal(banners[0].isConnected, true);
  assert.deepEqual(texts(wrapOf(doc)[0]), ['먼저', '나중']);
});

// ---------- 소스 확인 ----------
function jsFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...jsFiles(p));
    else if (name.endsWith('.js')) out.push(p);
  }
  return out;
}
const SCREEN_JS = jsFiles('public/assets/js');
const read = (p) => readFileSync(p, 'utf8');

test('[10c-15][소스 확인] showModal( appears only inside openDialog in common/dom.js, and openDialog places the toasts after it', () => {
  const hits = SCREEN_JS.filter((p) => /\.showModal\(|\.show\(\)/.test(read(p)));
  assert.deepEqual(hits.map((p) => p.replaceAll('\\', '/')), ['public/assets/js/common/dom.js']);
  const src = read('public/assets/js/common/dom.js');
  const fn = src.slice(src.indexOf('export function openDialog'), src.indexOf('export function confirmDialog'));
  assert.ok(fn.includes('dialog.showModal()'));
  assert.ok(fn.indexOf('showModal()') < fn.indexOf('placeToasts('), 'showModal 뒤에 묶음을 옮겨야 해요');
});

test('[10c-16][소스 확인] every file that builds a <dialog> opens it with openDialog (or confirmDialog)', () => {
  const builders = SCREEN_JS.filter((p) => read(p).includes('<dialog'));
  assert.ok(builders.length >= 8, `창을 만드는 파일을 찾지 못했어요 (${builders.length})`);
  for (const p of builders) {
    const src = read(p);
    assert.ok(/openDialog\(/.test(src), `${p} 는 openDialog 로 열어야 해요`);
    assert.ok(!/\.open\s*=\s*true|setAttribute\('open'/.test(src.replace(/it\.d\.open = true/g, '')), `${p} 는 open 을 직접 켜지 않아요`);
  }
});

test('[10c-17][소스 확인] only dom.js creates a .toast-wrap, and toast() places it with placeToasts instead of appending it to body', () => {
  const makers = SCREEN_JS.filter((p) => /toast-wrap/.test(read(p)));
  assert.deepEqual(makers.map((p) => p.replaceAll('\\', '/')), ['public/assets/js/common/dom.js']);
  const src = read('public/assets/js/common/dom.js');
  const fn = src.slice(src.indexOf('export function toast'), src.indexOf('const KST'));
  assert.ok(fn.includes('placeToasts('));
  assert.ok(!/body\.appendChild\(wrap\)/.test(fn), 'toast() 가 body 에 직접 붙이면 안 돼요');
});

test('[10c-18][소스 확인] DESIGN_SYSTEM.md §5.6 .toast-wrap line says the toast shows on top of an open dialog', () => {
  const line = read('docs/DESIGN_SYSTEM.md').split('\n').find((l) => l.startsWith('| `.toast-wrap`'));
  assert.ok(line, '.toast-wrap 줄이 없어요');
  assert.ok(/창/.test(line) && /위/.test(line), line);
});

test('[10e-1][소스 확인] base.css: neither the .toast-wrap rule nor the .toast rule accepts clicks (pointer-events: none on the wrap, no pointer-events: auto anywhere on a toast rule)', () => {
  const css = read('public/assets/css/base.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
  const wrapRule = rules.find((r) => r.sel === '.toast-wrap');
  assert.ok(wrapRule, '.toast-wrap 규칙이 없어요');
  assert.ok(/pointer-events:\s*none/.test(wrapRule.body), '.toast-wrap 은 눌림을 받지 않아요');
  const toastRules = rules.filter((r) => /(^|[\s,])\.toast(?![\w-])/.test(r.sel) || /\.toast-(ok|danger|info)/.test(r.sel));
  assert.ok(toastRules.length >= 2, '.toast 규칙을 찾지 못했어요');
  for (const r of toastRules) assert.ok(!/pointer-events:\s*(auto|all|visible)/.test(r.body), `${r.sel} 가 눌림을 받아요`);
  assert.ok(toastRules.some((r) => r.sel === '.toast'));
});

test('[10e-2][소스 확인] DESIGN_SYSTEM.md §5.6 .toast-wrap line says toasts take no clicks so the buttons below still work', () => {
  const line = read('docs/DESIGN_SYSTEM.md').split('\n').find((l) => l.startsWith('| `.toast-wrap`'));
  assert.ok(line && /눌림/.test(line) && /단추/.test(line), line);
});

// ---------- 11차 A1: 연 순서 ----------
// 규칙: openDialog 로 연 창은 연 순서(번호)를 기억한다. 알림은 늘 '아직 열려 있는 창 가운데 가장 나중에 연 창' 안에 둔다.
// openDialog 를 지나지 않고 열린 창은 번호가 없어 번호 있는 창보다 뒤로 밀리고, 그 사이에서는 문서 순서로 늦은 것이 앞선다.
function openedLater(doc, { atFront = false } = {}) {
  const d = doc.createElement('dialog');
  d.addEventListener('close', () => d.remove());
  if (atFront) doc.body.prepend(d); else doc.body.appendChild(d);
  openDialog(d);
  return d;
}

test('[11a-1] two dialogs opened through openDialog where the later-opened one is earlier in the page: a second toast stays in the later-opened dialog', () => {
  const doc = fakeDoc();
  const first = openedLater(doc); // 문서 순서로 뒤
  const second = openedLater(doc, { atFront: true }); // 나중에 열었지만 문서 순서로 앞
  toast('하나', 'info', 20, doc);
  assert.equal(wrapOf(doc)[0].parentNode, second);
  toast('둘', 'info', 20, doc);
  assert.equal(wrapOf(doc)[0].parentNode, second, '두 번째 알림도 나중에 연 창 안');
  assert.equal(first.children.includes(wrapOf(doc)[0]), false);
  assert.deepEqual(texts(wrapOf(doc)[0]), ['하나', '둘']);
});

test('[11a-2] the later-opened dialog closes: the toasts move to the dialog opened before it, and a new toast stays there', () => {
  const doc = fakeDoc();
  const first = openedLater(doc);
  const second = openedLater(doc, { atFront: true });
  toast('하나', 'info', 20, doc);
  second.close();
  assert.equal(wrapOf(doc)[0].parentNode, first);
  toast('둘', 'info', 20, doc);
  assert.equal(wrapOf(doc)[0].parentNode, first);
  assert.deepEqual(texts(wrapOf(doc)[0]), ['하나', '둘']);
});

test('[11a-3] three dialogs: after the latest-opened closes, the next latest-opened (not the last in page order) gets the toasts', () => {
  const doc = fakeDoc();
  const a = openedLater(doc); // 문서 순서 b, c 뒤 → 열린 순서 1번째
  const b = openedLater(doc, { atFront: true }); // 2번째, 문서 맨 앞
  const c = openedLater(doc, { atFront: true }); // 3번째, 문서 맨 앞 (b 보다 앞)
  toast('안내', 'info', 20, doc);
  assert.equal(wrapOf(doc)[0].parentNode, c);
  c.close();
  assert.equal(wrapOf(doc)[0].parentNode, b, '문서 순서로 마지막인 a 가 아니라 그다음으로 나중에 연 b');
  toast('또', 'info', 20, doc);
  assert.equal(wrapOf(doc)[0].parentNode, b);
  b.close();
  assert.equal(wrapOf(doc)[0].parentNode, a);
});

test('[11a-4] a dialog opened without openDialog ranks behind every dialog opened through openDialog, even when it is later in the page', () => {
  const doc = fakeDoc();
  const viaOpen = openedLater(doc);
  const plain = addDialog(doc); // showModal 만 부름 (문서 순서로 뒤)
  toast('안내', 'info', 20, doc);
  assert.equal(wrapOf(doc)[0].parentNode, viaOpen);
  viaOpen.close();
  assert.equal(wrapOf(doc)[0].parentNode, plain, 'openDialog 로 연 창이 없으면 번호 없는 창');
});

test('[11a-5] a dialog that closes and is opened again through openDialog counts as the latest-opened', () => {
  const doc = fakeDoc();
  const keep = (atFront) => { // 지워지지 않는 창
    const d = doc.createElement('dialog');
    if (atFront) doc.body.prepend(d); else doc.body.appendChild(d);
    return d;
  };
  const a = keep(false);
  const b = keep(false);
  openDialog(a);
  openDialog(b);
  toast('안내', 'info', 20, doc);
  assert.equal(wrapOf(doc)[0].parentNode, b);
  a.close();
  openDialog(a); // 다시 연다: 이제 b 보다 나중
  assert.equal(wrapOf(doc)[0].parentNode, a);
  toast('또', 'info', 20, doc);
  assert.equal(wrapOf(doc)[0].parentNode, a);
});

test('[11a-6] openDialog on a dialog that is already open does not change which dialog is the latest-opened', () => {
  const doc = fakeDoc();
  const a = openedLater(doc);
  const b = openedLater(doc, { atFront: true });
  openDialog(a); // 이미 열려 있음
  toast('안내', 'info', 20, doc);
  assert.equal(wrapOf(doc)[0].parentNode, b);
});

test('[11a-7][소스 확인] placeToasts no longer takes a "prefer" dialog; the order comes from the order openDialog opened them', () => {
  const src = read('public/assets/js/common/dom.js');
  assert.ok(/export function placeToasts\(doc = document\) \{/.test(src));
  assert.ok(!/placeToasts\([^)]*,\s*dialog\)/.test(src));
});

// ---------- 11차-b B1: 잠금 띠도 알림과 같은 창 ----------
const bannersOf = (doc) => doc.root.walk().filter((e) => 'data-account-lock' in e.attrs);

test('[11b-1] latestOpenDialog: the open dialog opened last through openDialog, whatever its page order; null when none is open', () => {
  const doc = fakeDoc();
  assert.equal(dom.latestOpenDialog(doc), null);
  const first = openedLater(doc);
  const second = openedLater(doc, { atFront: true });
  assert.equal(dom.latestOpenDialog(doc), second);
  second.close();
  assert.equal(dom.latestOpenDialog(doc), first);
  first.close();
  assert.equal(dom.latestOpenDialog(doc), null);
});

test('[11b-2] the lock banner goes into the dialog opened last even when it is earlier in the page; when that dialog closes the banner moves to the remaining dialog, then to body', () => {
  const doc = fakeDoc();
  const first = openedLater(doc); // 문서 순서로 뒤
  const second = openedLater(doc, { atFront: true }); // 나중에 열었지만 문서 순서로 앞
  assert.equal(lockForAccountChange('문장입니다.', doc), true);
  assert.equal(bannersOf(doc).length, 1);
  assert.equal(bannersOf(doc)[0].parentNode, second);
  second.close();
  assert.equal(bannersOf(doc)[0].parentNode, first);
  first.close();
  assert.equal(bannersOf(doc)[0].parentNode, doc.body);
  assert.equal(bannersOf(doc)[0].isConnected, true);
});

test('[11b-3] the lock banner and the toasts pick the same dialog (the one opened last) before and after a close', () => {
  const doc = fakeDoc();
  const first = openedLater(doc);
  const second = openedLater(doc, { atFront: true });
  lockForAccountChange('문장입니다.', doc);
  toast('안내', 'danger', 20, doc);
  assert.equal(bannersOf(doc)[0].parentNode, second);
  assert.equal(wrapOf(doc)[0].parentNode, second);
  second.close();
  assert.equal(bannersOf(doc)[0].parentNode, first);
  assert.equal(wrapOf(doc)[0].parentNode, first);
});

test('[11b-4][소스 확인] dom.js imports nothing that imports back, and account-lock.js and placeToasts both use latestOpenDialog (no own "dialog[open]" ordering)', () => {
  const domSrc = read('public/assets/js/common/dom.js');
  const lock = read('public/assets/js/common/account-lock.js');
  const imports = [...domSrc.matchAll(/(?:import|export)[^;]*?from\s+'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(imports, ['../../../shared/escape.js'], 'dom.js 는 account-lock.js 를 가져오지 않아요 (돌고 돌지 않음)');
  assert.ok(/import \{[^}]*latestOpenDialog[^}]*\} from '\.\/dom\.js'/.test(lock));
  assert.ok(lock.includes('latestOpenDialog(doc)'));
  assert.ok(!lock.includes("querySelectorAll('dialog[open]')"), 'account-lock.js 가 직접 창을 고르지 않아요');
  const fn = domSrc.slice(domSrc.indexOf('export function placeToasts'), domSrc.indexOf('export function toast'));
  assert.ok(fn.includes('latestOpenDialog(doc)') && !fn.includes("querySelectorAll('dialog[open]')"));
});

// ---------- 11차-b B2·B3: 문장 ----------
test('[11b-5][소스 확인] history.js header: "바로 복원 게시" with the note that an old version that no longer fits the rules is refused (no "바로 되돌릴 수")', () => {
  const src = read('public/assets/js/admin/pages/history.js');
  assert.ok(src.includes('초안으로 불러오거나 바로 복원 게시할 수 있어요 (지금의 입력 규칙에 맞지 않는 옛 버전은 복원 게시가 거절돼요).'));
  assert.ok(!src.includes('바로 되돌릴 수 있어요'));
});

test('[11b-6][소스 확인] backup.js: both the restore confirmation and the help text say the before-restore backup leaves out the image files when the images total over 50MB', () => {
  const src = read('public/assets/js/admin/pages/backup.js');
  const note = '(이미지 합계가 50MB 를 넘으면 그 백업에 이미지 파일은 빠져요)';
  assert.equal(src.split(`직전 상태는 자동으로 백업돼요 ${note}`).length - 1, 2, '확인창과 안내 두 곳');
  assert.ok(!/직전 상태는 자동으로 백업돼요[.]/.test(src.replace(/직전 상태는 자동으로 백업돼요 \([^)]*\)/g, '')), '괄호 없는 옛 문장이 남지 않아요');
});
