// [8b-R1] '사용 중' 판단은 파일 이름(대소문자 무시)이 들어 있는지로 본다.
// 변형 표기(/uploads/./media/<이름>), 자기 도메인 절대 주소, 앞부분의 대문자 폴더, 이미 저장된 옛 값이 모두 '사용 중'으로 잡힌다 (우연히 같은 글자는 경고가 한 번 더 뜰 뿐이다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMedia, mediaUsage, usedOnLiveSite } from '../server/services/media.js';
import { seeded, FIXED_NOW } from './helpers.js';

const NAME = 'cccc3333cccc3333cccc3333cccc3333.png';
const URL_OF = (n) => `/uploads/media/${n}`;
const VARIANTS = [`/uploads/./media/${NAME}`, `/uploads/media/../media/${NAME}`, `https://sumbada.example.com/uploads/media/${NAME}`, `/UPLOADS/MEDIA/${NAME.toUpperCase()}?v=2`, `/uploads\\media\\${NAME}`];

async function setup() {
  const db = await seeded();
  db.prepare('delete from posts').run();
  addMedia(db, { filename: NAME, originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
  return db;
}
const setPublishedLogo = (db, value) => {
  const v = Number(db.prepare("select value from site_state where key='published_version'").get().value);
  const doc = JSON.parse(db.prepare('select doc from content_versions where version_no=?').get(v).doc);
  doc.settings = { ...(doc.settings || {}), logo: value };
  db.prepare('update content_versions set doc=? where version_no=?').run(JSON.stringify(doc), v);
};

test('[8b-R1] a variant or absolute address stored in the published document (put straight into the database) still counts as using the image, on the live site', async () => {
  const db = await setup();
  const clean = setPublishedLogo; // 이름만 짧게
  for (const value of VARIANTS) {
    clean(db, value);
    assert.ok(mediaUsage(db, URL_OF(NAME)).includes('게시된 홈페이지'), `사용 중이어야 해요: ${value}`);
    assert.equal(usedOnLiveSite(db, URL_OF(NAME)), true, `공개 중이어야 해요: ${value}`);
  }
  clean(db, '/uploads/media/dddd4444dddd4444dddd4444dddd4444.png');
  assert.deepEqual(mediaUsage(db, URL_OF(NAME)), [], '다른 이름은 사용 중이 아니에요');
  assert.equal(usedOnLiveSite(db, URL_OF(NAME)), false);
});

test('[8b-R1] a variant address in a post cover or body, and in the draft document, counts too', async () => {
  const db = await setup();
  const add = (cover, body, status) => Number(db.prepare("insert into posts(category, title, body, cover_image, pinned, status, created_at, updated_at) values ('notice', '시험 글', ?, ?, 0, ?, ?, ?)").run(body, cover, status, FIXED_NOW, FIXED_NOW).lastInsertRowid);
  for (const value of VARIANTS) {
    db.prepare('delete from posts').run();
    const id = add(value, '본문', 'published');
    assert.ok(mediaUsage(db, URL_OF(NAME)).some((u) => u.startsWith(`게시글 #${id}`)), `대표 이미지 ${value}`);
    assert.equal(usedOnLiveSite(db, URL_OF(NAME)), true);
    db.prepare('delete from posts').run();
    const id2 = add(null, `![](${value})`, 'draft');
    assert.ok(mediaUsage(db, URL_OF(NAME)).some((u) => u.startsWith(`게시글 #${id2}`)), `본문 ${value}`);
    assert.equal(usedOnLiveSite(db, URL_OF(NAME)), false, '초안 글은 공개 중이 아니에요');
  }
  db.prepare('delete from posts').run();
  const row = db.prepare('select doc from content_draft where id=1').get();
  const doc = JSON.parse(row.doc);
  doc.settings = { ...(doc.settings || {}), favicon: VARIANTS[0] };
  db.prepare('update content_draft set doc=? where id=1').run(JSON.stringify(doc));
  assert.ok(mediaUsage(db, URL_OF(NAME)).includes('초안 홈페이지'));
});

test('[8b-R1] an address that only sits in a waiting approval request (not in the draft) counts as in use, but not as on the live site', async () => {
  const db = await setup();
  db.prepare('update content_draft set request_snapshot=? where id=1').run(JSON.stringify({ settings: { logo: VARIANTS[1] } }));
  const usage = mediaUsage(db, URL_OF(NAME));
  assert.ok(usage.includes('승인 대기 요청'), String(usage));
  assert.equal(usedOnLiveSite(db, URL_OF(NAME)), false);
});

test('[8b-R1] the name is compared as plain text: _ is not a wildcard, and a different name is not a match', async () => {
  const db = await setup();
  setPublishedLogo(db, '/uploads/media/aXb.png');
  assert.deepEqual(mediaUsage(db, URL_OF('a_b.png')), []);
  setPublishedLogo(db, '/uploads/media/a_b.png');
  assert.ok(mediaUsage(db, URL_OF('a_b.png')).includes('게시된 홈페이지'));
});
