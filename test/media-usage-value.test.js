// [9차-F] 미디어 '사용 중' 판단: 옛 백업에서 되살린 주소는 저장 규칙을 거치지 않았다. 브라우저는 주소 안의 탭·줄바꿈을 빼고, %61 같은 퍼센트 표기를 풀고, \ 를 / 로 읽는다.
// (가) 문서를 글자 그대로가 아니라 '값'으로 훑는다 (탭·줄바꿈 빼기 → 퍼센트 풀기(더 풀리지 않을 때까지) → \ 를 / 로 → 소문자).
// (나) 모르는 모양은 쓰이는 것으로 본다: 이미지 주소 칸에 지금의 저장 규칙을 통과하지 못하는 값이 있으면 모든 미디어 삭제에 '사용 중일 수 있어요' 경고(공개 중이면 승인자 확인).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addMedia, mediaUsage, mediaUsageMaybe, usedOnLiveSite, deleteMedia, UNCERTAIN_NOTE } from '../server/services/media.js';
import { docAddressValues, validateDoc } from '../server/services/cms.js';
import { isAllowedImageSrc, IMAGE_SRC_MESSAGE } from '../server/lib/image-names.js';
import { SECTION_TYPES } from '../public/shared/sections.js';
import { seeded, startApp, adminLogin, FIXED_NOW } from './helpers.js';

const NAME = 'cccc3333cccc3333cccc3333cccc3333.png';
const URL_OF = (n) => `/uploads/media/${n}`;
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

async function setup() {
  const db = await seeded();
  db.prepare('delete from posts').run();
  addMedia(db, { filename: NAME, originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
  return db;
}
const publishedNo = (db) => Number(db.prepare("select value from site_state where key='published_version'").get().value);
/** 문서의 한 자리에 값을 직접 넣는다 (저장 규칙을 거치지 않은 옛 백업의 값을 흉내 낸다). */
function putPublished(db, fn) {
  const v = publishedNo(db);
  const doc = JSON.parse(db.prepare('select doc from content_versions where version_no=?').get(v).doc);
  fn(doc);
  db.prepare('update content_versions set doc=? where version_no=?').run(JSON.stringify(doc), v);
}
function putDraft(db, fn) {
  const doc = JSON.parse(db.prepare('select doc from content_draft where id=1').get().doc);
  fn(doc);
  db.prepare('update content_draft set doc=? where id=1').run(JSON.stringify(doc));
}
function putSnapshot(db, fn) {
  const doc = JSON.parse(db.prepare('select doc from content_draft where id=1').get().doc);
  fn(doc);
  db.prepare('update content_draft set request_snapshot=? where id=1').run(JSON.stringify(doc));
}
const addPost = (db, { cover = null, body = '본문', status = 'published' } = {}) => Number(db.prepare(
  "insert into posts(category, title, body, cover_image, pinned, status, created_at, updated_at) values ('notice', '시험 글', ?, ?, 0, ?, ?, ?)",
).run(body, cover, status, FIXED_NOW, FIXED_NOW).lastInsertRowid);

const withChar = (n, i, c) => `${n.slice(0, i)}${c}${n.slice(i)}`;
const hex = (ch) => `%${ch.charCodeAt(0).toString(16)}`;
// 브라우저가 같은 주소로 읽는 표기들 (모두 NAME 을 가리킨다)
const VARIANTS = {
  '이름 중간의 탭': URL_OF(withChar(NAME, 10, '\t')),
  '이름 중간의 줄바꿈': URL_OF(withChar(NAME, 12, '\n')),
  '이름 중간의 \\r': URL_OF(withChar(NAME, 5, '\r')),
  '점을 %2e': URL_OF(NAME.replace('.', '%2e')),
  '점을 %2E': URL_OF(NAME.replace('.', '%2E')),
  '이름 글자 하나를 %xx': URL_OF(`${hex(NAME[0])}${NAME.slice(1)}`),
  '두 번 싼 퍼센트(%252e)': URL_OF(NAME.replace('.', '%252e')),
  '세 번 싼 퍼센트(%25252e)': URL_OF(NAME.replace('.', '%25252e')),
  '두 번 싼 글자(%2563)': URL_OF(`%25${hex(NAME[0]).slice(1)}${NAME.slice(1)}`),
  '역슬래시': `/uploads\\media\\${NAME}`,
  '대문자': URL_OF(NAME.toUpperCase()),
  '잘못된 퍼센트가 앞에 있음': `/uploads/%zz/../media/${NAME.replace('.', '%2e')}`,
  '탭과 퍼센트를 함께': URL_OF(withChar(NAME.replace('.', '%2e'), 3, '\t')),
};

test('[9차-F] the document is read by value: every spelling a browser resolves to the image counts, in the published, draft and pending-request documents', async () => {
  const db = await setup();
  for (const [what, value] of Object.entries(VARIANTS)) {
    putPublished(db, (d) => { d.settings.logo = value; });
    assert.ok(mediaUsage(db, URL_OF(NAME)).includes('게시된 홈페이지'), `게시본 ${what}`);
    assert.equal(usedOnLiveSite(db, URL_OF(NAME)), true, `공개 중 ${what}`);
    putPublished(db, (d) => { d.settings.logo = '/assets/brand/logo-128.png'; });
    putDraft(db, (d) => { d.settings.favicon = value; });
    assert.ok(mediaUsage(db, URL_OF(NAME)).includes('초안 홈페이지'), `초안 ${what}`);
    assert.equal(usedOnLiveSite(db, URL_OF(NAME)), false, `초안은 공개 중이 아님 ${what}`);
    putDraft(db, (d) => { d.settings.favicon = ''; });
    putSnapshot(db, (d) => { d.settings.logo = value; });
    assert.ok(mediaUsage(db, URL_OF(NAME)).includes('승인 대기 요청'), `보관본 ${what}`);
    assert.equal(usedOnLiveSite(db, URL_OF(NAME)), false);
    db.prepare('update content_draft set request_snapshot=null where id=1').run();
  }
});

test('[9차-F] the same spellings in a post cover and a post body count (published = on the live site, draft = not)', async () => {
  const db = await setup();
  for (const [what, value] of Object.entries(VARIANTS)) {
    db.prepare('delete from posts').run();
    const cover = addPost(db, { cover: value, status: 'published' });
    assert.ok(mediaUsage(db, URL_OF(NAME)).some((u) => u.startsWith(`게시글 #${cover}`)), `대표 이미지 ${what}`);
    assert.equal(usedOnLiveSite(db, URL_OF(NAME)), true, `공개 ${what}`);
    db.prepare('delete from posts').run();
    const body = addPost(db, { body: `앞 글 ${value} 뒤 글`, status: 'draft' });
    assert.ok(mediaUsage(db, URL_OF(NAME)).some((u) => u.startsWith(`게시글 #${body}`)), `본문 ${what}`);
    assert.equal(usedOnLiveSite(db, URL_OF(NAME)), false, `초안 글 ${what}`);
  }
});

test('[9차-F] values inside lists and every string of the document are read (not only the places that are address fields), and a different name never matches', async () => {
  const db = await setup();
  putPublished(db, (d) => {
    const s = d.sections.find((x) => x.type === 'hero');
    s.data.title = `제목 ${VARIANTS['이름 중간의 탭']} 끝`; // 주소 칸이 아닌 글자 칸
  });
  assert.ok(mediaUsage(db, URL_OF(NAME)).includes('게시된 홈페이지'));
  putPublished(db, (d) => { d.sections.find((x) => x.type === 'hero').data.title = '제목'; });
  assert.deepEqual(mediaUsage(db, URL_OF(NAME)), []);
  // 다른 이름, 그리고 _ 는 와일드카드가 아니다
  putPublished(db, (d) => { d.settings.logo = URL_OF('dddd4444dddd4444dddd4444dddd4444.png'); });
  assert.deepEqual(mediaUsage(db, URL_OF(NAME)), []);
  addMedia(db, { filename: 'a_b.png', originalName: 'x', mime: 'image/png', size: 1 }, FIXED_NOW);
  putPublished(db, (d) => { d.settings.logo = '/uploads/media/aXb.png'; });
  assert.deepEqual(mediaUsage(db, URL_OF('a_b.png')), []);
});

test('[9차-F] reading does not throw for these odd stored documents (sections not an array, null menu items, not JSON, a JSON array, odd section types): the list still answers (limits and non-string address values: media-usage-limits.test.js)', async () => {
  const db = await setup();
  putDraft(db, (d) => { d.sections = 5; d.menus = [null, 3, 'x']; d.footer = null; d.header = []; });
  db.prepare('update content_draft set request_snapshot=? where id=1').run('이건 JSON 이 아니에요 ' + VARIANTS['역슬래시']);
  assert.ok(mediaUsage(db, URL_OF(NAME)).includes('승인 대기 요청'), 'JSON 이 아니면 글자 전체를 한 값으로 본다');
  db.prepare('update content_draft set request_snapshot=null where id=1').run();
  db.prepare('update content_draft set doc=? where id=1').run('{깨진');
  assert.doesNotThrow(() => mediaUsage(db, URL_OF(NAME)));
  assert.doesNotThrow(() => mediaUsageMaybe(db));
  assert.doesNotThrow(() => usedOnLiveSite(db, URL_OF(NAME)));
  db.prepare('update content_draft set doc=? where id=1').run('[1,2,{"sections":{"a":1}}]');
  assert.doesNotThrow(() => mediaUsageMaybe(db));
  putPublished(db, (d) => { d.sections = [null, { type: '__proto__', data: 3 }, { type: 'constructor' }, { type: 'hero', data: null }]; d.menus = 'x'; });
  assert.doesNotThrow(() => mediaUsageMaybe(db));
  const made = await startApp({ now: () => FIXED_NOW });
  try {
    const c = made.client();
    await adminLogin(c, 'editor');
    made.db.prepare('update content_draft set doc=? where id=1').run('{깨진');
    assert.equal((await c.json('GET', '/api/admin/media')).status, 200);
  } finally { await made.close(); }
});

// ----------------------------------------------------------------------------- (나) 모르는 모양은 쓰이는 것으로 본다

test('[9차-F] the seed has no address that breaks the saving rule (so no image is reported as "maybe in use" on a fresh database)', async () => {
  const db = await seeded();
  assert.deepEqual(mediaUsageMaybe(db), []);
  addMedia(db, { filename: NAME, originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
  db.prepare('delete from posts').run();
  assert.deepEqual(mediaUsage(db, URL_OF(NAME)), []);
  assert.doesNotThrow(() => deleteMedia(db, '/nonexistent', db.prepare('select id from media').get().id));
});

test('[9차-F] an address that the saving rule would refuse, in the published document, makes every deletion "maybe in use" (409 in_use, usage empty, usageMaybe says where, the sentence says it cannot be checked), and the live site needs the approver', async () => {
  const db = await setup();
  putPublished(db, (d) => { d.settings.logo = '/uploads/./media/zzzz9999zzzz9999zzzz9999zzzz9999.png'; }); // 다른 이미지의 옛 표기: 어떤 이미지인지 이름으로는 알 수 없다고 본다
  assert.deepEqual(mediaUsage(db, URL_OF(NAME)), [], '확실히 쓰이는 곳은 없다');
  assert.deepEqual(mediaUsageMaybe(db), ['게시된 홈페이지']);
  assert.equal(usedOnLiveSite(db, URL_OF(NAME)), true, '공개 중일 수 있으면 공개 중으로 본다 (승인자 확인)');
  const id = db.prepare('select id from media').get().id;
  assert.throws(() => deleteMedia(db, '/nonexistent', id), (e) => {
    assert.equal(e.status, 409);
    assert.equal(e.code, 'in_use');
    assert.deepEqual(e.usage, []);
    assert.deepEqual(e.usageMaybe, ['게시된 홈페이지']);
    assert.ok(e.message.startsWith('사용 중일 수 있어요'), e.message);
    assert.ok(e.message.includes('규칙에 맞지 않는 옛 이미지 주소가 있어 어떤 이미지를 쓰는지 확인할 수 없어요'), e.message);
    assert.ok(!e.message.includes('사용 중인 이미지예요'), '모르는 것을 단정하지 않는다');
    return true;
  });
  assert.equal(db.prepare('select count(*) c from media').get().c, 1, '지워지지 않았다');
  assert.doesNotThrow(() => deleteMedia(db, '/nonexistent', id, true), '그래도 지우기');
  assert.ok(UNCERTAIN_NOTE.includes('확인할 수 없어요'));
});

test('[9차-F] the other places count the same way: draft document and pending request (not live), a post cover (published = live, draft = not), and the list names every place', async () => {
  const db = await setup();
  const BAD = '/uploads/media/%2e/zzzz.png';
  assert.equal(isAllowedImageSrc(BAD), false);
  putDraft(db, (d) => { d.header.ctaPrimary.href = BAD; });
  assert.deepEqual(mediaUsageMaybe(db), ['초안 홈페이지']);
  assert.equal(usedOnLiveSite(db, URL_OF(NAME)), false);
  putDraft(db, (d) => { d.header.ctaPrimary.href = '/join'; });
  putSnapshot(db, (d) => { d.floatCta.href = BAD; });
  assert.deepEqual(mediaUsageMaybe(db), ['승인 대기 요청']);
  assert.equal(usedOnLiveSite(db, URL_OF(NAME)), false);
  db.prepare('update content_draft set request_snapshot=null where id=1').run();
  const draftPost = addPost(db, { cover: BAD, status: 'draft' });
  assert.deepEqual(mediaUsageMaybe(db), [`게시글 #${draftPost} 시험 글`]);
  assert.equal(usedOnLiveSite(db, URL_OF(NAME)), false);
  const livePost = addPost(db, { cover: BAD, status: 'published' });
  assert.deepEqual(mediaUsageMaybe(db), [`게시글 #${draftPost} 시험 글`, `게시글 #${livePost} 시험 글 (공개 중)`]);
  assert.equal(usedOnLiveSite(db, URL_OF(NAME)), true);
  // 규칙을 통과하는 값(다른 사이트 주소, 앞서 있는 표준 모양)은 모르는 모양이 아니다
  db.prepare('delete from posts').run();
  addPost(db, { cover: 'https://example.com/x.png' });
  addPost(db, { cover: '/uploads/media/aaaa1111aaaa1111aaaa1111aaaa1111.png?v=2' });
  assert.deepEqual(mediaUsageMaybe(db), []);
});

test('[9차-F] over HTTP: GET /media gives every item usageMaybe and a note, the delete 409 carries usageMaybe, and a live-site "maybe" needs the approver (editor 403 publisher_required, publisher can)', async () => {
  const made = await startApp({ now: () => FIXED_NOW });
  try {
    const { db } = made;
    db.prepare('delete from posts').run();
    const media = addMedia(db, { filename: NAME, originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
    putPublished(db, (d) => { d.settings.favicon = '/uploads//media/zzzz.png'; });
    const ed = made.client();
    await adminLogin(ed, 'editor');
    const list = (await ed.json('GET', '/api/admin/media')).body;
    assert.deepEqual(list.items[0].usage, []);
    assert.deepEqual(list.items[0].usageMaybe, ['게시된 홈페이지']);
    assert.equal(list.usageNote, UNCERTAIN_NOTE);
    const one = (await ed.json('GET', `/api/admin/media/${media.id}/usage`)).body;
    assert.deepEqual(one.usageMaybe, ['게시된 홈페이지']);
    const del = await ed.json('DELETE', `/api/admin/media/${media.id}`);
    assert.equal(del.status, 409);
    assert.equal(del.body.error, 'in_use');
    assert.deepEqual(del.body.usage, []);
    assert.deepEqual(del.body.usageMaybe, ['게시된 홈페이지']);
    assert.equal(del.body.note, UNCERTAIN_NOTE);
    assert.ok(del.body.message.startsWith('사용 중일 수 있어요'));
    assert.equal((await ed.json('DELETE', `/api/admin/media/${media.id}?force=1&usageToken=${del.body.usageToken}`)).status, 403, '편집자는 공개 중일 수 있는 이미지를 강제로 못 지운다');
    const pub = made.client();
    await adminLogin(pub, 'publisher');
    assert.equal((await pub.json('DELETE', `/api/admin/media/${media.id}?force=1&usageToken=${del.body.usageToken}`)).status, 200);
    // 모르는 모양이 없으면 안내도 없다
    putPublished(db, (d) => { d.settings.favicon = ''; });
    assert.equal((await ed.json('GET', '/api/admin/media')).body.usageNote, null);
  } finally { await made.close(); }
});

test('[9차-F] docAddressValues lists exactly the fields that validateDoc checks as addresses (so a new address field cannot slip past the "maybe" check)', async () => {
  const db = await seeded();
  const base = JSON.parse(db.prepare('select doc from content_draft where id=1').get().doc);
  const VARIANT = '/uploads/./media/probe0000probe0000probe0000probe0000.png';
  const isAddressField = (doc) => { try { validateDoc(doc); return false; } catch (e) { return e.code === 'invalid_doc' && e.message.includes(IMAGE_SRC_MESSAGE); } };
  // (1) 시드 문서의 모든 글자 자리에 하나씩 넣어 본다
  const leaves = [];
  const walk = (v, path) => { if (typeof v === 'string') leaves.push(path); else if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], [...path, k]); };
  walk(base, []);
  assert.ok(leaves.length > 50);
  let addressLeaves = 0;
  for (const path of leaves) {
    const doc = structuredClone(base);
    let o = doc;
    for (const k of path.slice(0, -1)) o = o[k];
    o[path.at(-1)] = VARIANT;
    const should = isAddressField(doc);
    const found = docAddressValues(doc).includes(VARIANT);
    assert.equal(found, should, `${path.join('.')}: validateDoc 는 주소 칸 ${should}, docAddressValues 는 ${found}`);
    if (should) addressLeaves += 1;
  }
  assert.ok(addressLeaves >= 8, `주소 칸을 ${addressLeaves}곳만 찾았어요`);
  // (2) 섹션 종류마다: 주소 칸(목록 안의 칸 포함)마다 하나씩
  for (const [type, def] of Object.entries(SECTION_TYPES)) {
    const fillField = (f, mark) => {
      if (f.kind === 'image' || f.kind === 'link') return mark ?? '';
      if (f.kind === 'list') return [Object.fromEntries(f.itemFields.map((sub) => [sub.key, fillField(sub, mark)]))];
      return undefined;
    };
    const addressKeys = [];
    const collect = (fields, prefix) => { for (const f of fields) { if (f.kind === 'image' || f.kind === 'link') addressKeys.push([...prefix, f.key]); if (f.kind === 'list') collect(f.itemFields, [...prefix, f.key, 0]); } };
    collect(def.fields, []);
    for (const keyPath of addressKeys) {
      const doc = structuredClone(base);
      const data = Object.fromEntries(def.fields.map((f) => [f.key, fillField(f, '')]).filter(([, v]) => v !== undefined));
      let o = data;
      for (const k of keyPath.slice(0, -1)) o = o[k];
      o[keyPath.at(-1)] = VARIANT;
      doc.sections = [{ id: 'probe', type, visible: true, data }];
      assert.equal(docAddressValues(doc).includes(VARIANT), true, `${type}.${keyPath.join('.')}`);
    }
  }
});

test('[9차-F][소스 확인] the screens print text through escapeHtml / esc, so an HTML character reference (&#x2e;) is not decoded into a dot when drawn: the check does not decode it', () => {
  const render = read('public/assets/js/site/render.js');
  assert.ok(/const url = \(u\) => e\(safeUrl\(u\)\)/.test(render), '홈페이지 문서의 모든 주소는 escapeHtml(safeUrl(…)) 로 속성에 들어간다');
  const board = read('public/assets/js/site/board.js');
  assert.ok(/function bodyHtml\(text\) \{\s*return esc\(text\)/.test(board), '글 본문은 esc() 를 먼저 거친다');
  assert.ok(board.includes('esc(safeUrl(post.coverImage))'), '대표 이미지 주소도 esc()');
  // 그리는 자리를 모두 훑었다 (로고·파비콘·대표 이미지·메뉴·버튼·본문): 서버가 첫 화면에 넣는 <link rel=icon>, 렌더러의 링크 속성, 사이트 화면의 모든 src/href 끼워 넣기
  assert.ok(read('server/routes/pages.js').includes('escapeHtml(safeUrl(settings.favicon'), '서버가 넣는 파비콘 주소');
  assert.ok(/function linkAttrs\(href, newTab\) \{\s*return `href="\$\{url\(href\)\}"/.test(render), '메뉴·버튼 링크 속성');
  for (const f of ['render', 'board', 'main']) {
    const src = read(`public/assets/js/site/${f}.js`);
    const raw = src.split('\n').filter((l) => /(?:src|href)="\$\{/.test(l) && !/(?:src|href)="\$\{(?:esc|e|url)\(/.test(l));
    assert.deepEqual(raw, [], `${f}.js: 이스케이프 없이 주소를 속성에 끼워 넣는 줄`);
  }
  const media = read('server/services/media.js');
  assert.ok(!/&#x|&#\d|fromCodePoint/.test(media.replace(/\/\/.*$/gm, '')), '문자 참조를 푸는 코드가 없다 (그려질 때 풀리지 않으므로 풀 이유가 없다 — 그리는 쪽이 바뀌면 여기를 같이 본다)');
});
