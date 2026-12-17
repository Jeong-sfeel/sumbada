// 고침 8차 [라]: 이미지가 '사용 중' 인지는 주소 전체가 같은가가 아니라 그 이미지의 경로가 들어 있는가 로 본다 (글의 대표 이미지도 본문·홈페이지 문서와 같다).
// 비교는 글자 그대로의 부분 문자열(instr)이다: LIKE 의 _ 와 % 는 와일드카드가 아니다. 대소문자는 구분하지 않는다 (서버가 내주는 주소의 앞부분은 대소문자를 가리지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addMedia, mediaUsage, usedOnLiveSite } from '../server/services/media.js';
import { seeded, startApp, adminLogin, FIXED_NOW } from './helpers.js';

const NAME = 'aaaa1111aaaa1111aaaa1111aaaa1111.png';
const URL_OF = (n) => `/uploads/media/${n}`;
const addPost = (db, { cover = null, body = '본문', status = 'published' } = {}) => Number(db.prepare(
  "insert into posts(category, title, body, cover_image, pinned, status, created_at, updated_at) values ('notice', '시험 글', ?, ?, 0, ?, ?, ?)",
).run(body, cover, status, FIXED_NOW, FIXED_NOW).lastInsertRowid);
const clearSeedPosts = (db) => db.prepare('delete from posts').run();

test('[8-라] a post whose cover image has ?v=2 or #x after the address counts as using the image (published and draft)', async () => {
  const db = await seeded();
  clearSeedPosts(db);
  addMedia(db, { filename: NAME, originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
  for (const tail of ['?v=2', '#x', '?v=2#x']) {
    for (const status of ['published', 'draft']) {
      clearSeedPosts(db);
      const id = addPost(db, { cover: `${URL_OF(NAME)}${tail}`, status });
      const usage = mediaUsage(db, URL_OF(NAME));
      assert.ok(usage.some((u) => u.startsWith(`게시글 #${id}`)), `${tail} ${status}: 사용 중으로 나와야 해요: ${usage}`);
      assert.equal(usedOnLiveSite(db, URL_OF(NAME)), status === 'published', `${tail} ${status}: 공개 중 여부`);
    }
  }
});

test('[8-라] the cover is compared as a plain substring: the exact cover and a cover with an address in front still match, an unrelated cover does not', async () => {
  const db = await seeded();
  clearSeedPosts(db);
  addPost(db, { cover: URL_OF(NAME) });
  assert.equal(mediaUsage(db, URL_OF(NAME)).length, 1);
  clearSeedPosts(db);
  addPost(db, { cover: `https://example.com${URL_OF(NAME)}` });
  assert.equal(mediaUsage(db, URL_OF(NAME)).length, 1);
  clearSeedPosts(db);
  addPost(db, { cover: URL_OF('bbbb2222bbbb2222bbbb2222bbbb2222.png') });
  assert.deepEqual(mediaUsage(db, URL_OF(NAME)), []);
  clearSeedPosts(db);
  addPost(db, { cover: null });
  assert.deepEqual(mediaUsage(db, URL_OF(NAME)), []);
});

test('[8-라] _ and % in an image name are plain characters: another image is never reported as used by a post that only fits the wildcard reading', async () => {
  const db = await seeded();
  clearSeedPosts(db);
  const withUnderscore = 'a_b.png';
  addMedia(db, { filename: withUnderscore, originalName: 'x', mime: 'image/png', size: 1 }, FIXED_NOW);
  // _ 를 '아무 글자 하나' 로 읽으면 aXb.png 가 a_b.png 와 맞는다
  addPost(db, { body: `![](${URL_OF('aXb.png')})`, cover: URL_OF('aXb.png') });
  assert.deepEqual(mediaUsage(db, URL_OF(withUnderscore)), [], '_ 가 와일드카드로 읽혔어요 (본문·대표 이미지)');
  assert.equal(usedOnLiveSite(db, URL_OF(withUnderscore)), false);
  // 정확히 그 이름이 있으면 잡는다
  clearSeedPosts(db);
  addPost(db, { body: `![](${URL_OF(withUnderscore)})` });
  assert.equal(mediaUsage(db, URL_OF(withUnderscore)).length, 1);
  // 같은 이름 규칙이 % 를 받지 않는다는 사실과 별개로, 주소에 % 가 든 경우도 글자 그대로다
  clearSeedPosts(db);
  addPost(db, { body: '/uploads/media/zzz.png' });
  assert.deepEqual(mediaUsage(db, '/uploads/media/%.png'), []);
});

test('[8-라] the address is found whatever the letter case around it (the served prefix ignores case, so the check is wide on purpose)', async () => {
  const db = await seeded();
  clearSeedPosts(db);
  addPost(db, { cover: `/UPLOADS/MEDIA/${NAME}?v=1` });
  assert.equal(mediaUsage(db, URL_OF(NAME)).length, 1);
  clearSeedPosts(db);
  addPost(db, { body: `/Uploads/Media/${NAME.toUpperCase()}` });
  assert.equal(mediaUsage(db, URL_OF(NAME)).length, 1);
});

test('[8-라] the server really serves the image under another letter case of the folder part of the address (the reason the check ignores case)', async () => {
  const { client, close, db, app } = await startApp();
  try {
    const dir = join(app.locals.ctx.uploadsDir, 'media');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, NAME), 'x');
    addMedia(db, { filename: NAME, originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
    const c = client();
    const exact = await c.raw('GET', `/uploads/media/${NAME}`);
    const folderCase = await c.raw('GET', `/UPLOADS/MEDIA/${NAME}`);
    assert.equal(exact.status, 200);
    assert.equal(folderCase.status, 200, '앞부분의 대소문자가 달라도 내주는지 — 내주면 사용 검사도 대소문자를 가리면 안 돼요');
  } finally { await close(); }
});

test('[8-라] a cover with ?v=2 on a published post: a delete without force is 409 in_use, and an editor cannot force it (403); on a draft post an editor can', async () => {
  const { client, close, db, app } = await startApp();
  try {
    const dir = join(app.locals.ctx.uploadsDir, 'media');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, NAME), 'x');
    const media = addMedia(db, { filename: NAME, originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
    clearSeedPosts(db);
    const published = addPost(db, { cover: `${URL_OF(NAME)}?v=2`, status: 'published' });
    const ed = await adminLogin(client(), 'editor');
    const list = await ed.json('GET', '/api/admin/media');
    assert.ok(list.body.items.find((m) => m.id === media.id).usage.some((u) => u.startsWith(`게시글 #${published}`)), '목록에 사용 중으로 나와야 해요');
    const plain = await ed.json('DELETE', `/api/admin/media/${media.id}`);
    assert.equal(plain.status, 409);
    assert.equal(plain.body.error, 'in_use');
    const forced = await ed.json('DELETE', `/api/admin/media/${media.id}?force=1&usageToken=${plain.body.usageToken}`);
    assert.equal(forced.status, 403);
    assert.equal(forced.body.error, 'publisher_required');
    assert.equal(db.prepare('select count(*) c from media where id=?').get(media.id).c, 1, '지워지면 안 돼요');
    // 초안 글의 대표 이미지: 경고는 나오지만 (409) 편집자도 그래도 지울 수 있다 (공개 중인 화면이 아니다)
    db.prepare("update posts set status='draft' where id=?").run(published);
    const draftPlain = await ed.json('DELETE', `/api/admin/media/${media.id}`);
    assert.equal(draftPlain.status, 409);
    assert.equal((await ed.json('DELETE', `/api/admin/media/${media.id}?force=1&usageToken=${draftPlain.body.usageToken}`)).status, 200);
  } finally { await close(); }
});

test('[8-라] the admin guide says what counts as in use and what does not (archives: old versions and post revisions are not looked at)', async () => {
  const { readFileSync } = await import('node:fs');
  const guide = readFileSync(new URL('../docs/ADMIN_GUIDE.md', import.meta.url), 'utf8');
  // 8차-b R1: 사용 중 판단은 경로 전체가 아니라 파일 이름이 들어 있는지로 바뀌었다. 9차: 글자 그대로가 아니라 값으로 훑고 (브라우저가 읽는 대로 정리), 모르는 모양은 쓰이는 것으로 본다.
  // 안내서 문장도 함께 바뀐다 (test/media-usage-name.test.js·media-usage-value.test.js 가 동작을 본다).
  assert.ok(guide.includes("'사용 중'은 그 이미지의 파일 이름(대소문자 무시)이") && guide.includes('옛 게시 버전과 글의 수정본은 보지 않아요'));
  assert.ok(guide.includes('탭·줄바꿈은 빼고') && guide.includes('퍼센트 표기는') && guide.includes('역슬래시는 `/` 로 읽어요'));
  assert.ok(guide.includes("'사용 중일 수 있어요: 규칙에 맞지 않는 옛 이미지 주소가 있어 어떤 이미지를 쓰는지 확인할 수 없어요"));
  // 코드가 정말 그렇다: LIKE 가 아니라 글자 그대로의 부분 문자열(includes), 대표 이미지도 같은 비교, 옛 버전·수정본 표는 읽지 않는다 (게시본은 published_version 의 한 줄만 읽는다)
  const code = readFileSync(new URL('../server/services/media.js', import.meta.url), 'utf8');
  const body = code.replace(/\/\/.*$/gm, '');
  assert.ok(!/ like \?/i.test(body) && !/cover_image=\?/.test(body), 'LIKE 나 완전 일치가 남았어요');
  assert.ok(body.includes('p.cover.includes(key) || p.body.includes(key)'));
  assert.ok(!body.includes('post_revisions'));
  assert.equal((body.match(/content_versions/g) || []).length, 1);
  assert.ok(body.includes("from content_versions where version_no=?"), '게시본 한 줄만 읽는다');
});
