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
  assert.deepEqual(doc.sections.map((s) => s.type), ['topbar', 'hero', 'compare', 'about', 'steps', 'tracks', 'highlight', 'marquee', 'voices', 'notice', 'faq', 'contact']);
  assert.deepEqual(doc.settings.theme, { accent: '#0369A1', accentSoft: '#E0F2FE', ink: '#0B1220', tint: '#F3F9FD', dark: '#06131F' });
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
  const about = DEFAULT_SITE_DOC.sections.find((s) => s.type === 'about').data.cards.find((c) => c.title === '가입·프로필 완성');
  assert.equal(about.items, '4단계로 간단한 가입\n가입 후 바다의 13가지 질문\n부산 활동 지역 선택');
  const tracks = DEFAULT_SITE_DOC.sections.find((s) => s.type === 'tracks').data.aTiles.find((t) => t.title === '가입·프로필 완성');
  assert.equal(tracks.sub, '4단계 가입 + 13가지 질문');
  assert.equal(tracks.detail, '가입은 휴대폰 번호 확인부터 비밀번호까지 4단계 화면으로 끝나요. 가입 후에는 바다가 채팅으로 13가지 질문을 하며 성향·관심사·연애관을 채워요.');
  const contact = DEFAULT_SITE_DOC.sections.find((s) => s.type === 'contact').data;
  assert.equal(contact.privacyNote, '문의 답변을 위해 이름과 연락처를 받으며, 처리 후 1년이 지나면 지웁니다. 그 전에 만든 서버 백업 파일에는 사본이 남을 수 있어요.');
});

test('the comparison table seed: section right after the hero, our column marked as demo, seven rows, a dated note, no company names', () => {
  const sec = DEFAULT_SITE_DOC.sections.find((x) => x.type === 'compare');
  assert.equal(sec.id, 'why');
  assert.equal(DEFAULT_SITE_DOC.sections[2].id, 'why');
  const d = sec.data;
  assert.equal(d.kicker, 'WHY SUMBADA');
  assert.equal(d.title, '넘기는 소개팅과\n*무엇이 다른가요?*');
  assert.equal(d.desc, '많은 앱은 여러 명을 넘기게 하고, 약속은 두 사람에게 맡겨요. 썸바다는 하루 한 명을 이유와 함께 소개하고, 만날 시간과 장소까지 제안해요.');
  assert.deepEqual([d.colOurs, d.colB, d.colC, d.colD], ['썸바다 (데모)', '국내 스와이프·탐색형', '국내 인증·전용형', '사람 주선·오프라인']);
  assert.deepEqual(d.rows.map((r) => r.label), ['추천 방식', '추천 이유', '자기소개', '약속 잡기', '지역', '취향 변화 공개', '신원 확인']);
  assert.deepEqual(d.rows.find((r) => r.label === '추천 이유'), { label: '추천 이유', ours: '일치도와 이유 최대 3가지', b: '궁합 표시 일부', c: '한 줄 소개 수준', d: '매니저가 말로 설명' });
  assert.equal(d.rows.find((r) => r.label === '신원 확인').ours, '데모: 모의 인증');
  assert.match(d.note, /2026년 12월/);
  assert.ok(d.rows.every((r) => [...r.label].length <= 20 && [r.ours, r.b, r.c, r.d].every((c) => c && [...c].length <= 40)));
});

test('the menu starts with 왜 썸바다? (#why, id m-why) and the hero second button goes to #why', () => {
  assert.deepEqual(DEFAULT_SITE_DOC.menus[0], { id: 'm-why', label: '왜 썸바다?', href: '#why', newTab: false, visible: true });
  assert.equal(DEFAULT_SITE_DOC.menus.length, 7);
  const hero = DEFAULT_SITE_DOC.sections.find((x) => x.type === 'hero').data;
  assert.equal(hero.secondaryLabel, '다른 앱과 뭐가 달라요?');
  assert.equal(hero.secondaryHref, '#why');
});
