// 고침 10차 [9]·[10]: '사용 중' 훑기의 한도와 이상한 저장값.
// [9] 퍼센트 표기는 32겹까지만 풀고, 문서 안의 값은 깊이 100 까지만 본다. 한도에 걸린 값은 건너뛰지 않고 '모르는 모양'(usageMaybe: 경고가 뜨는 쪽)으로 다룬다.
// [10] 주소 칸에 문자열로 바꿀 수 없는 값(객체 등)이 있어도 목록 읽기와 삭제가 예외 없이 지나가고, 그 값은 '모르는 모양'이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMedia, mediaUsage, mediaUsageMaybe, usedOnLiveSite, deleteMedia, normalizeForUsage, UNCERTAIN_NOTE } from '../server/services/media.js';
import { docAddressValues } from '../server/services/cms.js';
import { seeded, startApp, adminLogin, FIXED_NOW } from './helpers.js';

const NAME = 'bbbb2222bbbb2222bbbb2222bbbb2222.png';
const URL = `/uploads/media/${NAME}`;

async function setup() {
  const db = await seeded();
  db.prepare('delete from posts').run();
  addMedia(db, { filename: NAME, originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
  return db;
}
const publishedNo = (db) => Number(db.prepare("select value from site_state where key='published_version'").get().value);
function putPublishedText(db, text) { db.prepare('update content_versions set doc=? where version_no=?').run(text, publishedNo(db)); }
function putPublished(db, fn) {
  const doc = JSON.parse(db.prepare('select doc from content_versions where version_no=?').get(publishedNo(db)).doc);
  fn(doc);
  putPublishedText(db, JSON.stringify(doc));
}
/** 퍼센트 표기를 n 번 싼다: 풀려면 n 번 풀어야 원래 글이 나온다. 글에 이미 한 겹(%2e)이 있으면 전체는 n + 1 겹이다. */
const layers = (text, n) => { let t = text; for (let i = 0; i < n; i += 1) t = t.replace(/%/g, '%25'); return t; };
/** 문자열을 n 겹의 객체 속에 넣는다 (문자열의 깊이 = 1 + n, 문서 뿌리가 0). */
const nested = (leaf, n) => { let v = leaf; for (let i = 0; i < n; i += 1) v = { x: v }; return v; };
const heroOf = (doc) => doc.sections.find((s) => s.type === 'hero').data;

test('[10차-9] percent encoding: 31 layers (layers(base, 30)) are still decoded (the image counts as used), 34 layers (layers(base, 33)) stop the decoding and the value counts as a "maybe" instead of being skipped', async () => {
  const db = await setup();
  const base = `/uploads/%2e/media/${NAME.replace('.', '%2e')}`;
  assert.equal(normalizeForUsage(layers(base, 30)).includes(NAME), true);
  putPublished(db, (d) => { heroOf(d).title = layers(base, 30); });
  assert.deepEqual(mediaUsage(db, URL), ['게시된 홈페이지'], '31겹은 풀려서 쓰인다고 나온다');
  assert.deepEqual(mediaUsageMaybe(db), []);
  putPublished(db, (d) => { heroOf(d).title = layers(base, 33); });
  assert.deepEqual(mediaUsage(db, URL), [], '34겹은 풀지 못한다');
  assert.deepEqual(mediaUsageMaybe(db), ['게시된 홈페이지'], '못 푼 값은 모르는 모양이다');
  assert.equal(usedOnLiveSite(db, URL), true, '공개 중인 문서에 있으니 공개 중으로 본다');
  assert.throws(() => deleteMedia(db, '/nonexistent', db.prepare('select id from media').get().id), (e) => e.status === 409 && e.code === 'in_use' && e.usageMaybe.length === 1);
  // 한도 안의 값으로 되돌리면 경고도 사라진다
  putPublished(db, (d) => { heroOf(d).title = '안녕'; });
  assert.deepEqual(mediaUsageMaybe(db), []);
});

test('[10차-9] percent encoding limit in a post cover and body is a "maybe" too (and a public post makes the live-site check true)', async () => {
  const db = await setup();
  const deep = layers(`/uploads/media/${NAME.replace('.', '%2e')}`, 33);
  const add = (cover, body, status) => Number(db.prepare("insert into posts(category, title, body, cover_image, pinned, status, created_at, updated_at) values ('notice', '시험 글', ?, ?, 0, ?, ?, ?)").run(body, cover, status, FIXED_NOW, FIXED_NOW).lastInsertRowid);
  const id = add(null, `본문 ${deep}`, 'draft');
  assert.deepEqual(mediaUsageMaybe(db), [`게시글 #${id} 시험 글`]);
  assert.equal(usedOnLiveSite(db, URL), false);
  db.prepare("update posts set status='published' where id=?").run(id);
  assert.deepEqual(mediaUsageMaybe(db), [`게시글 #${id} 시험 글 (공개 중)`]);
  assert.equal(usedOnLiveSite(db, URL), true);
});

test('[10차-9] depth: a string at depth 99 is read (used), one at depth 101 is not skipped silently but counts as a "maybe"', async () => {
  const db = await setup();
  putPublished(db, (d) => { d.deep = nested(URL, 98); }); // 문자열의 깊이 99
  assert.deepEqual(mediaUsage(db, URL), ['게시된 홈페이지']);
  assert.deepEqual(mediaUsageMaybe(db), []);
  putPublished(db, (d) => { d.deep = nested(URL, 100); }); // 문자열의 깊이 101
  assert.deepEqual(mediaUsage(db, URL), []);
  assert.deepEqual(mediaUsageMaybe(db), ['게시된 홈페이지']);
  putPublished(db, (d) => { d.deep = nested('짧은 글', 100); }); // 깊이 101 이면 무엇이 들어 있는지 모르니 문자열이 아니어도 같다
  assert.deepEqual(mediaUsageMaybe(db), ['게시된 홈페이지']);
});

test('[10차-b] the limits exactly: 32 layers of percent encoding are decoded (used), 33 are a "maybe"; depth 100 is read (used), depth 101 is a "maybe"', async () => {
  const db = await setup();
  const base = `/uploads/%2e/media/${NAME.replace('.', '%2e')}`;
  // base 는 이미 한 겹(%2e)이라, layers(base, n) 은 n + 1 겹이다
  putPublished(db, (d) => { heroOf(d).title = layers(base, 31); });
  assert.deepEqual(mediaUsage(db, URL), ['게시된 홈페이지'], '32겹은 풀려서 쓰인다');
  assert.deepEqual(mediaUsageMaybe(db), [], '32겹은 모르는 모양이 아니다');
  putPublished(db, (d) => { heroOf(d).title = layers(base, 32); });
  assert.deepEqual(mediaUsage(db, URL), []);
  assert.deepEqual(mediaUsageMaybe(db), ['게시된 홈페이지'], '33겹은 모르는 모양이다');
  // 문자열의 깊이: 문서 뿌리 = 0, d.deep = 1. nested(URL, n) 은 객체를 n 겹 싸므로 문자열의 깊이는 n + 1.
  putPublished(db, (d) => { heroOf(d).title = '안녕'; d.deep = nested(URL, 99); }); // 깊이 100 (위의 33겹 값은 지운다)
  assert.deepEqual(mediaUsage(db, URL), ['게시된 홈페이지'], '깊이 100 은 읽힌다');
  assert.deepEqual(mediaUsageMaybe(db), []);
  putPublished(db, (d) => { d.deep = nested(URL, 100); }); // 깊이 101
  assert.deepEqual(mediaUsage(db, URL), []);
  assert.deepEqual(mediaUsageMaybe(db), ['게시된 홈페이지'], '깊이 101 은 모르는 모양이다');
});

const WEIRD = {
  '{} (빈 객체)': () => '{}',
  '{"toString":1} (문자열로 바꾸면 던지는 객체)': () => '{"toString":1}',
  '배열': () => '["a","b"]',
  '숫자': () => '5',
  'true': () => 'true',
  '중첩 객체': () => '{"a":{"b":[1,{"c":null}]}}',
};

const PLACES = {
  logo: (d, v) => { d.settings.logo = v; },
  favicon: (d, v) => { d.settings.favicon = v; },
  menuHref: (d, v) => { d.menus[0].href = v; },
  ctaHref: (d, v) => { d.header.ctaPrimary.href = v; },
  heroImage: (d, v) => { heroOf(d).image = v; },
  footerHref: (d, v) => { d.footer.links[0].href = v; },
  floatHref: (d, v) => { d.floatCta.href = v; },
};
const TARGETS = {
  '게시된 홈페이지': { read: (db) => db.prepare('select doc from content_versions where version_no=?').get(publishedNo(db)).doc, write: (db, t) => putPublishedText(db, t) },
  '초안 홈페이지': { read: (db) => db.prepare('select doc from content_draft where id=1').get().doc, write: (db, t) => db.prepare('update content_draft set doc=? where id=1').run(t) },
  '승인 대기 요청': { read: (db) => db.prepare('select doc from content_draft where id=1').get().doc, write: (db, t) => db.prepare('update content_draft set request_snapshot=? where id=1').run(t) },
};

test('[10차-10] an address field holding an object, array or number never throws: in the published document, the draft and the pending copy the value is a "maybe" and the lists are read', async () => {
  const db = await setup();
  for (const [where, target] of Object.entries(TARGETS)) {
    const clean = target.read(db);
    for (const [label, text] of Object.entries(WEIRD)) {
      for (const [place, put] of Object.entries(PLACES)) {
        const doc = JSON.parse(clean);
        put(doc, JSON.parse(text()));
        target.write(db, JSON.stringify(doc));
        assert.doesNotThrow(() => { mediaUsage(db, URL); mediaUsageMaybe(db); usedOnLiveSite(db, URL); }, `${where} ${label} ${place}`);
        assert.ok(mediaUsageMaybe(db).includes(where), `${where} ${label} ${place}: 모르는 모양이다`);
      }
    }
    target.write(db, where === '승인 대기 요청' ? null : clean);
    assert.deepEqual(mediaUsageMaybe(db), [], `${where}: 돌려놓으면 경고도 사라진다`);
  }
});

test('[10차-10] docAddressValues does not throw for any value (even one with no toString) and keeps non-strings as they are, so the caller can tell they are not addresses', () => {
  const doc = { settings: { logo: Object.create(null), favicon: { toString: 1 } }, menus: [{ href: ['x'] }, { href: 5 }], header: { ctaPrimary: { href: {} } } };
  let values;
  assert.doesNotThrow(() => { values = docAddressValues(doc); });
  assert.equal(values.length, 5);
  assert.ok(values.some((v) => typeof v !== 'string'));
  assert.doesNotThrow(() => docAddressValues(null));
  assert.doesNotThrow(() => docAddressValues('글자'));
});

test('[10차-10] over HTTP: with a weird address in the published document GET /media still answers 200 with the warning, and the delete is a 409 first and works when forced', async () => {
  const made = await startApp({ now: () => FIXED_NOW });
  try {
    const { db } = made;
    db.prepare('delete from posts').run();
    const media = addMedia(db, { filename: NAME, originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
    putPublished(db, (d) => { d.settings.favicon = { toString: 1 }; });
    const pub = made.client();
    await adminLogin(pub, 'publisher');
    const list = await pub.json('GET', '/api/admin/media');
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.items[0].usageMaybe, ['게시된 홈페이지']);
    assert.equal(list.body.usageNote, UNCERTAIN_NOTE);
    assert.equal((await pub.json('GET', `/api/admin/media/${media.id}/usage`)).status, 200);
    const plain = await pub.json('DELETE', `/api/admin/media/${media.id}`);
    assert.equal(plain.status, 409);
    assert.equal(plain.body.error, 'in_use');
    const forced = await pub.json('DELETE', `/api/admin/media/${media.id}?force=1&usageToken=${plain.body.usageToken}`);
    assert.equal(forced.status, 200);
  } finally { await made.close(); }
});

test('[11차-S3] the depth limit is checked before the kind of value: below depth 100 anything (number, boolean, null, empty object, empty array) makes it a "maybe", at depth 100 a number does not', async () => {
  const db = await setup();
  const at = (depth, leaf) => (d) => { heroOf(d).title = '안녕'; d.deep = nested(leaf, depth - 1); }; // 잎의 깊이 = depth
  for (const [label, leaf] of [['숫자', 5], ['true', true], ['null', null], ['빈 객체', {}], ['빈 배열', []]]) {
    putPublished(db, at(100, leaf));
    assert.deepEqual(mediaUsageMaybe(db), [], `깊이 100 의 ${label} 은 모르는 모양이 아니다`);
    putPublished(db, at(101, leaf));
    assert.deepEqual(mediaUsageMaybe(db), ['게시된 홈페이지'], `깊이 101 의 ${label} 은 모르는 모양이다`);
  }
  // 바로 한 칸 위(깊이 100)의 객체 안이 비어 있어도 깊이 101 에는 아무것도 없으므로 모르는 모양이 아니다
  putPublished(db, (d) => { heroOf(d).title = '안녕'; d.deep = nested({}, 99); }); // 빈 객체의 깊이 100
  assert.deepEqual(mediaUsageMaybe(db), []);
});
