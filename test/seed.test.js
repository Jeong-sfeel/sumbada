import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedIfEmpty } from '../server/seed/index.js';
import { DEFAULT_SITE_DOC } from '../server/seed/site-content.js';
import { SECTION_TYPES, FONT_OPTIONS } from '../public/shared/sections.js';
import { FEATURE_KEYS, FEATURE_LABELS, KEYWORDS, PASS_REASONS, FEEDBACK_TAGS } from '../public/shared/labels.js';
import { BUSAN_DISTRICTS } from '../server/lib/geo.js';
import { makeDb, SEED_ENV } from './helpers.js';

test('seed inserts fictional data once', async () => {
  const db = makeDb();
  const r = await seedIfEmpty(db, SEED_ENV);
  assert.equal(r.seeded, true);
  assert.equal(db.prepare('select count(*) c from users where is_demo=1').get().c, 40);
  assert.equal(db.prepare("select count(*) c from users where gender='F'").get().c, 20);
  assert.equal(db.prepare('select count(*) c from users where interview_done=1').get().c, 40);
  assert.equal(db.prepare('select count(*) c from users where phone is not null or real_name is not null').get().c, 0);
  assert.equal(db.prepare('select count(*) c from admins where must_change_pw=1').get().c, 4);
  assert.deepEqual(db.prepare('select username from admins order by id').all().map((a) => a.username), ['owner', 'publisher', 'editor', 'moderator']);
  assert.equal(db.prepare("select value from site_state where key='published_version'").get().value, '1');
  assert.equal(db.prepare("select status from content_draft where id=1").get().status, 'editing');
  assert.equal(db.prepare('select count(*) c from venues').get().c, 24);
  assert.equal(db.prepare("select count(*) c from posts where status='published'").get().c, 3);
  assert.equal(db.prepare('select count(*) c from pref_weights').get().c, 40);
  const doc = JSON.parse(db.prepare('select doc from content_versions where version_no=1').get().doc);
  assert.deepEqual(doc.sections.map((s) => s.type), ['topbar', 'hero', 'about', 'steps', 'tracks', 'highlight', 'marquee', 'voices', 'notice', 'faq', 'contact']);
  assert.equal(doc.settings.theme.accent, '#CF352C');
  assert.equal(doc.settings.siteName, '썸바다');
  assert.equal(doc.footer.credit, 'by AI4AX');
});

test('seedIfEmpty is idempotent', async () => {
  const db = makeDb();
  await seedIfEmpty(db, SEED_ENV);
  const r = await seedIfEmpty(db, SEED_ENV);
  assert.equal(r.seeded, false);
  assert.equal(db.prepare('select count(*) c from users').get().c, 40);
  assert.equal(db.prepare('select count(*) c from content_versions').get().c, 1);
});

test('demo profiles are valid and spread across Busan', async () => {
  const db = makeDb();
  await seedIfEmpty(db, SEED_ENV);
  const rows = db.prepare('select * from users').all();
  const districts = new Set(rows.map((u) => u.district));
  assert.ok(districts.size >= 12, `districts ${districts.size}`);
  for (const u of rows) {
    assert.ok(u.district in BUSAN_DISTRICTS, u.district);
    const age = 2026 - u.birth_year;
    assert.ok(age >= 21 && age <= 29, `age ${age}`);
    const kw = JSON.parse(u.keywords);
    assert.ok(kw.length >= 3 && kw.length <= 5 && kw.every((k) => KEYWORDS.includes(k)));
    assert.ok(u.seeking !== u.gender);
    assert.ok(Object.keys(JSON.parse(u.availability)).length >= 2);
  }
});

test('voices are labelled as examples', () => {
  const v = DEFAULT_SITE_DOC.sections.find((s) => s.type === 'voices');
  assert.match(v.data.note, /예시/);
});

test('section schema covers every seeded section and fonts', () => {
  for (const s of DEFAULT_SITE_DOC.sections) {
    assert.ok(SECTION_TYPES[s.type], s.type);
    for (const f of SECTION_TYPES[s.type].fields) assert.ok(f.key in s.data, `${s.type}.${f.key}`);
  }
  assert.deepEqual(FONT_OPTIONS.map((f) => f.family), ['Pretendard', 'Noto Sans KR', 'IBM Plex Sans KR', 'Gowun Dodum']);
});

test('labels', () => {
  assert.deepEqual(FEATURE_KEYS, ['interest', 'personality', 'values', 'age', 'distance', 'lifestyle', 'job', 'verified']);
  assert.equal(FEATURE_LABELS.distance, '거리');
  assert.equal(KEYWORDS.length, 20);
  assert.equal(PASS_REASONS.distance, '거리가 멀어요');
  assert.equal(FEEDBACK_TAGS.length, 5);
});

test('homepage seed text matches the real signup and the real retention promise', async () => {
  const about = DEFAULT_SITE_DOC.sections.find((s) => s.type === 'about').data.cards.find((c) => c.title === '등록 어시스트');
  assert.equal(about.items, '단계별 가입·휴대폰 인증 안내\n빠뜨린 항목은 바로 알려 줌\n부산 활동 지역 선택');
  const tracks = DEFAULT_SITE_DOC.sections.find((s) => s.type === 'tracks').data.aTiles.find((t) => t.title === '등록 어시스트');
  assert.equal(tracks.sub, '단계별 가입 안내');
  assert.equal(tracks.detail, '휴대폰 인증부터 기본 정보까지 한 단계씩 안내해요. 빠뜨린 항목이 있으면 바로 알려 줘요. 가입을 마치면 바다가 인터뷰로 프로필 채우기를 도와요.');
  const contact = DEFAULT_SITE_DOC.sections.find((s) => s.type === 'contact').data;
  assert.equal(contact.privacyNote, '문의 답변을 위해 이름과 연락처를 받으며, 처리 후 1년이 지나면 지웁니다. 그 전에 만든 서버 백업 파일에는 사본이 남을 수 있어요.');
});
