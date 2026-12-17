// 고침 11차 S4-나: 받은 글을 자를 때는 글자(코드 포인트) 단위로 자른다. 서버의 다른 한도(str)도 [...글].length 로 센다. UTF-16 단위로 자르면 이모지 가운데가 잘려 깨진 글자가 남는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutChars } from '../server/lib/http.js';
import { addMedia } from '../server/services/media.js';
import { startApp, adminLogin, seeded, FIXED_NOW } from './helpers.js';

const wellFormed = (s) => s.isWellFormed();
const EMOJI = '\u{1F600}';

test('[11차-S4-나] cutChars cuts by characters (never inside an emoji), trims both ends like str(), and keeps short text as it is', () => {
  const long = `${'a'.repeat(119)}${EMOJI}bbb`;
  const cut = cutChars(long, 120);
  assert.equal([...cut].length, 120);
  assert.ok(wellFormed(cut));
  assert.ok(cut.endsWith(EMOJI));
  assert.equal(cutChars('  안녕  ', 120), '안녕');
  assert.equal(cutChars(undefined, 5), '');
  assert.equal(cutChars(null, 5), '');
  assert.equal(cutChars(`${'a'.repeat(5)}   x`, 6), 'aaaaa', '잘린 끝의 빈칸은 남기지 않는다');
});

test('[11차-S4-나] uploading with a long alt or file name made of emoji: alt is cut to 120 characters and the original name to 200, with no broken character; the upload is not refused', async () => {
  const s = await startApp({ now: () => FIXED_NOW });
  try {
    const owner = s.client();
    await adminLogin(owner, 'owner');
    const form = new FormData();
    form.append('alt', `${'a'.repeat(119)}${EMOJI}${EMOJI}tail`);
    form.append('file', new Blob([Buffer.alloc(50, 1)], { type: 'image/png' }), `${'n'.repeat(199)}${EMOJI}${EMOJI}.png`);
    const res = await owner.raw('POST', '/api/admin/media', { form });
    assert.equal(res.status, 201, await res.clone().text());
    const row = s.db.prepare('select alt, original_name from media order by id desc limit 1').get();
    assert.equal([...row.alt].length, 120);
    assert.ok(wellFormed(row.alt));
    assert.equal([...row.original_name].length, 200);
    assert.ok(wellFormed(row.original_name));
  } finally { await s.close(); }
});

test('[11차-S4-나] addMedia (called from the service directly) cuts alt and original name by characters too', async () => {
  const db = await seeded();
  const m = addMedia(db, { filename: 'a.png', originalName: `${'n'.repeat(199)}${EMOJI}x`, mime: 'image/png', size: 1, alt: `${'a'.repeat(119)}${EMOJI}x` }, FIXED_NOW);
  assert.equal([...m.alt].length, 120);
  assert.ok(wellFormed(m.alt));
  assert.equal([...m.originalName].length, 200);
  assert.ok(wellFormed(m.originalName));
});

test('[11차-S4-나] the search words of the post lists (admin 50, public 50) are cut by characters: a query of 49 letters + an emoji + more still finds the post whose title is exactly those 50 characters', async () => {
  const s = await startApp({ now: () => FIXED_NOW });
  try {
    const title = `${'q'.repeat(49)}${EMOJI}`;
    s.db.prepare("insert into posts(category, title, body, pinned, status, published_at, created_at, updated_at) values ('notice', ?, '본문', 0, 'published', ?, ?, ?)").run(title, FIXED_NOW, FIXED_NOW, FIXED_NOW);
    const owner = s.client();
    await adminLogin(owner, 'owner');
    const query = encodeURIComponent(`${title}zzz`);
    const admin = await owner.json('GET', `/api/admin/posts?q=${query}`);
    assert.equal(admin.status, 200);
    assert.equal(admin.body.items.length, 1, '관리자 글 목록');
    const pub = await s.client().json('GET', `/api/posts?q=${query}`);
    assert.equal(pub.status, 200);
    assert.equal(pub.body.items.length, 1, '공개 글 목록');
  } finally { await s.close(); }
});

test('[11차-S4-나] the list excerpt (90 characters) is cut by characters: no broken emoji at the end', async () => {
  const s = await startApp({ now: () => FIXED_NOW });
  try {
    s.db.prepare("insert into posts(category, title, body, pinned, status, published_at, created_at, updated_at) values ('notice', '긴 글', ?, 0, 'published', ?, ?, ?)").run(`${'a'.repeat(89)}${EMOJI}${EMOJI}`, FIXED_NOW, FIXED_NOW, FIXED_NOW);
    const pub = await s.client().json('GET', '/api/posts');
    const item = pub.body.items.find((x) => x.title === '긴 글');
    assert.equal([...item.excerpt].length, 90);
    assert.ok(wellFormed(item.excerpt));
  } finally { await s.close(); }
});

// ----- 고침 11차-d: 올리는 파일 이름의 글자 (multer 는 설정이 없으면 파일 이름을 latin1 로 읽어 한글이 깨진다) -----
test('[11차-d] an image uploaded with a Korean, an emoji or an English file name keeps that name as original_name (the list answer shows it unchanged); the name on disk is still the server\'s random one', async () => {
  const s = await startApp({ now: () => FIXED_NOW });
  try {
    const owner = s.client();
    await adminLogin(owner, 'owner');
    for (const name of ['my photo-시험.png', `해변${EMOJI}사진.png`, 'plain-name.png']) {
      const form = new FormData();
      form.append('alt', '대체 글');
      form.append('file', new Blob([Buffer.alloc(50, 1)], { type: 'image/png' }), name);
      const res = await owner.raw('POST', '/api/admin/media', { form });
      assert.equal(res.status, 201, await res.clone().text());
      const { media } = await res.json();
      assert.equal(media.originalName, name);
      assert.match(media.filename, /^[0-9a-f]{32}\.png$/);
      assert.equal(s.db.prepare('select original_name from media where id=?').get(media.id).original_name, name);
    }
    const list = await owner.json('GET', '/api/admin/media');
    assert.deepEqual(list.body.items.map((m) => m.originalName).sort(), [`해변${EMOJI}사진.png`, 'my photo-시험.png', 'plain-name.png'].sort());
  } finally { await s.close(); }
});

test('[소스 확인][11차-d] the one shared uploader (imageUploader: admin images and member photos) reads part-header parameters such as the file name as utf8', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../server/lib/upload.js', import.meta.url), 'utf8');
  assert.match(src, /defParamCharset:\s*'utf8'/);
  const adminRoute = readFileSync(new URL('../server/routes/admin/media.js', import.meta.url), 'utf8');
  const memberRoute = readFileSync(new URL('../server/routes/app.js', import.meta.url), 'utf8');
  assert.ok(adminRoute.includes('imageUploader(') && memberRoute.includes('imageUploader('), '두 길 모두 imageUploader 를 쓴다');
  assert.ok(!/multer\(/.test(adminRoute) && !/multer\(/.test(memberRoute), '길 파일에서 multer 를 따로 만들지 않는다');
});
