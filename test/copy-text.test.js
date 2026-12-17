// 화면·홈페이지 문구가 실제 동작과 맞는지 (문구가 코드가 하지 않는 일을 말하지 않게)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_SITE_DOC } from '../server/seed/site-content.js';
import { DEFAULT_POSTS } from '../server/seed/posts.js';
import { buildVenues } from '../server/seed/venues.js';
import { THEME_RULES } from '../public/shared/theme.js';

const root = join(import.meta.dirname, '..');

test('match notice does not claim both sides accepted (the other side may have only shown interest)', () => {
  const src = readFileSync(join(root, 'public/assets/js/app/pages/today.js'), 'utf8');
  assert.ok(src.includes('서로 마음이 통했어요.'));
  assert.ok(!src.includes('두 분 모두 수락했어요'));
});

test('FAQ on verification codes matches the verify modes (demo shows the code, admin check gives it to the operator)', () => {
  const faq = DEFAULT_SITE_DOC.sections.find((s) => s.type === 'faq');
  const item = faq.data.items.find((i) => i.q === '휴대폰 인증 문자가 실제로 오나요?');
  assert.equal(item.a, "지금은 데모 버전이라 실제 문자를 보내지 않아요. 기본 설정에서는 인증번호가 화면에 바로 표시되고, 운영자가 '관리자 확인' 방식으로 바꾸면 운영자에게 인증번호를 받아요. 정식 서비스에서는 문자 인증으로 바뀔 예정이에요.");
});

// ----- 관문 ① 3차: 인증 방식 문구 (기본 설정에서는 화면에 표시, 운영자가 '관리자 확인'으로 바꾸면 운영자에게 받음) -----
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const OLD_PHRASES = ['화면에 인증번호를 보여 줘요', '화면에 인증번호를 보여 드려요'];

test('the safety tile on the homepage describes both verify modes', () => {
  const tiles = DEFAULT_SITE_DOC.sections.flatMap((s) => JSON.stringify(s).includes('휴대폰 번호 인증') ? [s] : []);
  const text = JSON.stringify(tiles);
  assert.ok(text.includes("가입하는 회원은 휴대폰 번호 인증을 거쳐요. (데모 버전에서는 실제 문자를 보내지 않아요. 기본 설정에서는 인증번호가 화면에 표시되고, 운영자가 '관리자 확인' 방식으로 바꾸면 운영자에게 인증번호를 받아요.)"), text.slice(0, 300));
});

test('the first notice post describes both verify modes', () => {
  const first = DEFAULT_POSTS.find((p) => p.title === '썸바다 데모 서비스를 열었어요');
  assert.ok(first.body.includes("지금 버전에서는 휴대폰 인증 문자를 실제로 보내지 않아요. 기본 설정에서는 인증번호가 화면에 표시되고, 운영자가 '관리자 확인' 방식으로 바꾸면 운영자에게 인증번호를 받아요."));
});

test('the old always-on-screen wording is gone from the seeds, the README, the admin settings screen and the deploy checklist', () => {
  for (const f of ['server/seed/site-content.js', 'server/seed/posts.js']) for (const old of OLD_PHRASES) assert.ok(!read(f).includes(old), `${f}: ${old}`);
  for (const old of OLD_PHRASES) assert.ok(!JSON.stringify(DEFAULT_POSTS).includes(old), old);
  assert.ok(!JSON.stringify(DEFAULT_SITE_DOC).includes('화면에 인증번호를 보여'));
  const deploy = read('docs/DEPLOY.md');
  assert.ok(!deploy.includes('"화면에 인증번호를 보여 드려요" 등'), 'DEPLOY.md still quotes the old seed wording');
});

test('README signup row and the admin verify-mode option say the code is shown on screen only under the default / demo mode', () => {
  assert.ok(read('README.md').split('\n').some((l) => l.includes('/signup') && l.includes('(기본 설정에서는 인증번호가 화면에 보여요)')));
  assert.ok(read('public/assets/js/admin/pages/settings.js').includes('데모 — 데모 모드일 때 화면 표시'));
});

test('the backup screen and the admin guide say what a refused restore covers (partial tables, broken settings or image values, unreadable rows, venue change without member data) and that a rejected or failed restore removes the images it wrote and names any it could not remove', () => {
  const sentence = '일부 표만 든 백업, 설정 값·이미지 값이 깨졌거나 읽을 수 없는 행이 든 백업은 되돌리지 않아요. 회원 정보가 없는 백업은 지금 약속의 장소가 다른 곳으로 바뀌면 되돌리지 않아요.';
  const images = '되돌리기가 거절되거나 실패하면 이번에 쓴 이미지를 지워요. 지우지 못한 파일이 있으면 오류 안내에 이름이 나와요.';
  for (const f of ['public/assets/js/admin/pages/backup.js', 'docs/ADMIN_GUIDE.md', 'docs/REFERENCE.md']) {
    assert.ok(read(f).includes(sentence), `${f}: refusal sentence`);
    assert.ok(read(f).includes(images), `${f}: image sentence`);
  }
  assert.ok(!read('docs/REFERENCE.md').includes('백업 속 이미지도 남기지 않아요'), 'REFERENCE.md still has the old image sentence');
  assert.ok(!read('docs/ADMIN_GUIDE.md').includes('백업 속 이미지도 남기지 않아요'));
  assert.ok(!read('public/assets/js/admin/pages/backup.js').includes('백업 속 이미지도 남기지 않아요'));
  assert.ok(!read('public/assets/js/admin/pages/backup.js').includes('이미지가 서버의 uploads 폴더에 써져요 (같은 이름의 파일이 이미 있으면 그대로 둬요). 일부 표만 든 백업이나'));
  assert.ok(!read('docs/ADMIN_GUIDE.md').includes('일부 표만 든 백업과 설정 값이 깨진 백업은'));
});

test('[소스 확인] the today screen passes the match number to the result and handles a pick that disappeared like a changed pick', () => {
  const src = read('public/assets/js/app/pages/today.js');
  assert.ok(src.includes('resultHtml(decided, pick.matchId)'));
  assert.ok(/err\.code === 'not_today_pick' \|\| err\.code === 'no_pick'/.test(src), 'no_pick is not handled like not_today_pick');
});

// ----- 관문 ① 4차: 추천·필터 문구는 코드가 하는 만큼만 말한다 -----
const homepageText = () => JSON.stringify(DEFAULT_SITE_DOC);
const tile = (title) => DEFAULT_SITE_DOC.sections.flatMap((sec) => [...(sec.data?.aTiles || []), ...(sec.data?.bTiles || [])]).find((i) => i.title === title);

test('C1: the today-pick tile and the FAQs describe how the pick is chosen (incoming interest first, sometimes exploring) and the interest limit as a setting', () => {
  assert.equal(tile('오늘의 추천').detail, '관심사·성격·연애관·거리 등 8가지 기준으로 잘 맞을 한 명을 골라요. 나에게 먼저 관심을 보내거나 수락한 분을 먼저 소개하기도 하고, 가끔은 새로운 인연을 찾아 다른 분을 소개하기도 해요. 왜 추천했는지 이유를 함께 보여 줘요.');
  assert.equal(tile('후보 리스트').detail, '바다가 정리한 후보 목록에서 검색하고, 마음에 드는 사람에게 하루에 정해진 횟수(기본 3번)까지 관심을 표시할 수 있어요.');
  const faq = DEFAULT_SITE_DOC.sections.find((x) => x.type === 'faq').data.items.find((i) => i.q === '하루에 정말 한 명만 추천받나요?');
  assert.ok(faq.a.includes('하루에 정해진 횟수(기본 3번)까지 관심을 표시할 수 있어요.'), faq.a);
  const text = homepageText();
  assert.ok(!text.includes('하루 3번'), 'a fixed 3 per day is still promised');
  assert.ok(!text.includes('가장 잘 맞'), 'the best-match claim is still there');
});

test('C1: the README and the reference do not promise a fixed three interests per day', () => {
  assert.ok(!read('README.md').includes('관심 표시(하루 3회)'));
  assert.ok(read('README.md').includes('관심 표시(하루 한도, 기본 3회)'));
  assert.ok(!read('docs/REFERENCE.md').includes('관심 표시 하루 3회'));
  assert.ok(read('docs/REFERENCE.md').includes('관심 표시 하루 한도 기본 3회'));
});

test('C2: the contact and message-filter texts say only what the filter does, and admit it cannot catch every expression', () => {
  assert.equal(tile('연락처 비공개').detail, '실명과 휴대폰 번호는 상대에게 보이지 않아요. 대화 중 전화번호·이메일·메신저 아이디·링크 형식의 내용을 보내면 바다가 가려 줘요. (모든 표현을 다 잡아내지는 못해요.)');
  assert.equal(tile('메시지 필터').detail, '자주 쓰는 욕설과 전화번호·이메일·메신저 아이디·링크 형식의 내용은 바다가 가리고 경고를 표시해요. (모든 표현을 다 잡아내지는 못해요.)');
  const faq = DEFAULT_SITE_DOC.sections.find((x) => x.type === 'faq').data.items.find((i) => i.q === '상대에게 제 연락처나 실명이 보이나요?');
  assert.equal(faq.a, '아니요. 실명과 휴대폰 번호는 상대에게 공개되지 않아요. 대화에서 전화번호·이메일·메신저 아이디·링크 형식의 내용을 보내면 바다가 가려 줘요. (모든 표현을 다 잡아내지는 못해요.)');
  assert.ok(!homepageText().includes('자동으로 가려지고'));
  assert.ok(read('README.md').includes('연락처·링크·욕설 필터 (자주 쓰는 형식만 가려요)'));
});

test('[소스 확인] B4: asking for an email code for a different address drops the earlier email token, and the next step refuses an address that is not the verified one', () => {
  const full = read('public/assets/js/auth/signup.js');
  const src = full.slice(full.indexOf('function stepEmail()'), full.indexOf('function stepPassword()'));
  const send = src.slice(src.indexOf("$('[data-send]', root)"), src.indexOf("$('[data-verify]', root)"));
  assert.ok(/if \(next !== state\.email\) \{[^}]*state\.emailToken = null/.test(send), 'the token is not cleared when the address changes');
  assert.ok(send.indexOf('state.emailToken = null') < send.indexOf("api('/api/auth/request-code'"), 'the token must be dropped before the request is sent');
  const nextHandler = src.slice(src.indexOf("$('[data-next]', root)"), src.indexOf("$('[data-send]', root)"));
  assert.ok(nextHandler.includes('state.emailToken') && nextHandler.includes("unverifiedAddressMessage('email', form.email.value, state.email)"), 'moving on with a different address than the verified one is not refused');
  assert.ok(nextHandler.indexOf('unverifiedAddressMessage(') < nextHandler.indexOf('state.step = 4'), 'the address check must come before moving to the next step');
});

test('[소스 확인] D1: the e2e script makes the member password and phone number fresh on every run', () => {
  const src = read('scripts/e2e.mjs');
  assert.ok(!/const phone = '/.test(src), 'a fixed member number is still there');
  assert.ok(!/password: '[^']*'/.test(src.replace(/ADMIN_PASSWORDS\[username\]/g, '')), 'a fixed password literal is still there');
  assert.ok(/const phone = `010\$\{[^`]*\}4444`/.test(src), 'member number must be 010 + random 4 digits + 4444');
  assert.ok(/const memberPassword = `[^`]*\$\{randomBytes\(/.test(src), 'member password must come from randomBytes');
  assert.ok(src.includes('password: memberPassword'));
});

test('[소스 확인] D2: the e2e server and the test helper listen on 127.0.0.1 only; HOST is documented', () => {
  assert.ok(/HOST: '127\.0\.0\.1'/.test(read('scripts/e2e.mjs')), 'e2e must start the server with HOST=127.0.0.1');
  assert.ok(read('test/helpers.js').includes("listen(0, '127.0.0.1'"));
  assert.ok(/^HOST=/m.test(read('.env.example')), '.env.example has no HOST line');
  assert.ok(read('docs/DEPLOY.md').includes('`HOST`'), 'DEPLOY.md does not mention HOST');
  assert.ok(/app\.listen\(port, host,/.test(read('server/index.js')), 'index.js does not pass host to listen');
});

// ----- 관문 ① 4차-c: 문장이 코드가 하는 일과 다른 곳 -----
const none = (text, olds, where) => { for (const o of olds) assert.ok(!text.includes(o), `${where}: 옛 문장이 남아 있어요: ${o}`); };

test('[소스 확인] 4c-1: the design screen uses THEME_RULES (the undeclared COLORS made [초안 저장] and [기본 색으로] stop with an error)', () => {
  const src = read('public/assets/js/admin/pages/design.js');
  assert.ok(!/\bCOLORS\b/.test(src), 'COLORS is not declared or imported in design.js');
  assert.ok(src.includes('for (const c of THEME_RULES)'), 'reset must walk THEME_RULES');
  assert.ok(src.includes('THEME_RULES.find((c) => !isHexColor(s.theme[c.key]))'), 'save must look for a bad color in THEME_RULES');
  assert.ok(THEME_RULES.every((r) => typeof r.key === 'string' && typeof r.label === 'string'), 'every THEME_RULES item needs key and label');
});

test('4c-2: restoring a post revision says a published post stays published (and the draft wording stays for the others)', () => {
  const src = read('public/assets/js/admin/pages/posts.js');
  assert.ok(src.includes('되돌렸어요. 게시 중인 글이라 홈페이지에 바로 반영됐어요.'));
  assert.ok(src.includes('되돌렸어요. 초안 상태가 됐으니 다시 승인을 받아 주세요.'));
  assert.ok(/\.post\??\.status === 'published'/.test(src), 'the toast must look at the status in the response');
});

test('4c-3: the verified badge is only a sign that the code sent to that address was typed in (no "trustworthy" claim anywhere)', () => {
  assert.equal(tile('학교·직장 배지').detail, '학교나 회사 이메일로 인증하면 프로필에 인증 배지가 붙어요. 이메일 주소 자체는 공개되지 않아요. (데모 버전에서는 인증번호가 화면에 표시될 수 있어서 배지는 참고용이에요. 데모 프로필의 배지는 예시예요.)');
  assert.ok(!read('server/services/explain.js').includes('믿을 수 있는'));
  for (const f of ['server/seed/site-content.js', 'public/assets/js/auth/signup.js', 'server/services/explain.js']) none(read(f), ['믿을 수 있는', '확인된 프로필', '검증된'], f);
});

test('4c-4: the chat input hint and the homepage say "phone-number and link formats", never "contacts and links"', () => {
  assert.ok(read('public/assets/js/app/pages/chat.js').includes('title="전화번호·링크 형식은 바다가 가려요"'));
  none(read('public/assets/js/app/pages/chat.js'), ['연락처·링크는 바다가 가려요'], 'chat.js');
  none(read('server/seed/site-content.js'), ['연락처나 링크를 보내면', '연락처·링크는 자동으로'], 'site-content.js');
});

test('4c-5: the learning card says where the weights start (1.5 for what the interview marked, 1.0 for the rest) and the charts use "기준"', () => {
  const me = read('public/assets/js/app/pages/me.js');
  assert.ok(me.includes('인터뷰에서 중요하다고 고른 항목은 1.5, 나머지는 1.0에서 시작해요.'));
  assert.ok(me.includes('기준(1.0)보다 더 중요하게 봐요') && me.includes('기준(1.0)보다 덜 중요하게 봐요'));
  none(me, ['처음엔 모두 1.0에서 시작해요', '처음보다 더 중요하게 봐요', '처음보다 덜 중요하게 봐요', '점선은 처음 기준(1.0)이에요'], 'me.js');
  const charts = read('public/assets/js/app/charts.js');
  assert.ok(charts.includes("refLine(1, '기준 1.0')") && charts.includes("label: '기준 1.0'"));
  none(charts, ["'처음 1.0'", "'처음 기준 1.0'", '(처음보다 '], 'charts.js');
});

test('4c-6: with no public venue nearby the bada message does not promise a request to the admin', () => {
  const src = read('server/ai/fallback.js');
  assert.ok(src.includes('겹치는 시간은 찾았는데, 근처에 추천할 공개 장소가 아직 없어요. 운영자가 장소를 추가하면 다시 찾아볼게요.'));
  none(src, ['관리자에게 장소 추가를 요청해 둘게요'], 'fallback.js');
});

test('4c-7: phone verification is called a phone-number verification (no identity-verification service is connected)', () => {
  assert.equal(tile('휴대폰 번호 인증').sub, '가입할 때 필수');
  assert.ok(!tile('휴대폰 본인인증'), 'the old tile title is still there');
  assert.ok(read('public/assets/js/auth/signup.js').includes('가입할 때 휴대폰 번호를 인증해요.'));
  none(read('public/assets/js/auth/signup.js'), ['모든 회원의 휴대폰을 확인해요'], 'signup.js');
  none(read('server/seed/site-content.js'), ['본인인증', '모든 회원은 휴대폰 인증을 거쳐'], 'site-content.js');
  for (const f of ['README.md', 'docs/ADMIN_GUIDE.md', 'docs/DEPLOY.md', 'public/assets/js/admin/pages/settings.js']) none(read(f), ['본인인증'], f);
});

test('4c-8: the contact form card says the operator reads the inquiry', () => {
  const src = read('public/assets/js/site/render.js');
  assert.ok(src.includes('<b>운영자가 직접 확인해요</b>'));
  none(src, ['바다가 먼저 읽어요'], 'render.js');
});

test('4c-9/13/21: the deploy guide says where user_version lives, what migrate() does, which old DB is at risk, and the demo-verification limit', () => {
  const d = read('docs/DEPLOY.md');
  assert.ok(d.includes('`server/db.js` 의 `SCHEMA_VERSION`') && d.includes('`PRAGMA user_version`'));
  assert.ok(d.includes('`migrate()` 는 `server/schema.sql` 을 다시 실행할 뿐이라, 이미 있는 표에 열을 더하는 변경은 따로 마이그레이션 코드가 필요해요'));
  none(d, ['`server/schema.sql` 의 `user_version` 이 올라가고'], 'DEPLOY.md');
  assert.ok(d.includes('관리자 비밀번호를 `.env` 에서 받도록 바뀌기 전에 만든 DB'));
  none(d, ['예전 버전(v1.1.0 이하)'], 'DEPLOY.md');
  assert.ok(d.includes('데모 인증을 켠 채 공개하면 누구나 아무 번호로 가입할 수 있고, 그 번호가 이미 가입됐는지도 알 수 있어요. 시연용으로만 쓰세요.'));
  assert.ok(read('README.md').includes('휴대폰 모의 인증 (번호 주인 확인 없음)'));
});

test('4c-10: the reference says only the admin login locks', () => {
  const r = read('docs/REFERENCE.md');
  assert.ok(r.includes('관리자 로그인 5회 실패 10분 잠금 (회원 로그인은 잠금 없음)'));
  none(r, ['로그인 5회 실패 10분 잠금, 권한은'], 'REFERENCE.md');
});

test('4c-11: the report screen and the admin guide say warning and dismissal are only recorded (no notice to the member)', () => {
  const line = '경고·무혐의는 기록만 남고 회원에게 알림이 가지 않아요.';
  assert.ok(read('docs/ADMIN_GUIDE.md').includes(line));
  assert.ok(read('public/assets/js/admin/pages/reports.js').includes(line));
});

test('4c-14: "preview" wording matches the design screen (colors, font and size change at once; logo after saving; favicon only after publishing)', () => {
  const readme = read('README.md');
  assert.ok(!readme.includes('실시간 미리보기'));
  assert.ok(readme.includes('자동 입력 폼, 미리보기)'));
  const g = read('docs/ADMIN_GUIDE.md');
  assert.ok(g.includes('색·글꼴·기본 글자 크기는 바꾸는 즉시 오른쪽 미리보기에 반영돼요. 로고는 [초안 저장]을 누른 뒤 미리보기에 반영돼요. 파비콘은 승인·게시 뒤 브라우저 탭에 보여요 (미리보기에는 나오지 않아요).'));
  none(g, ['로고·파비콘도 바꿀 수 있어요. 바꾸는 즉시 오른쪽 미리보기에 반영돼요'], 'ADMIN_GUIDE.md');
});

test('4c-15: the section-delete confirmation says a section is gone from the homepage only after approval, and where to bring it back', () => {
  const src = read('public/assets/js/admin/pages/content.js');
  assert.ok(src.includes('승인받아 게시하기 전까지는 홈페이지에 반영되지 않아요. 게시된 적 있는 섹션은 [변경 이력]에서 되살릴 수 있어요.'));
  none(src, ['저장하기 전까지는 홈페이지에 반영되지 않고, 지난 버전에서 언제든 되살릴 수 있어요.'], 'content.js');
});

test('4c-16/20: the reference describes the real tool structure and says "바다 coordinates" (rules without an API key, Claude with one)', () => {
  const r = read('docs/REFERENCE.md');
  assert.ok(r.includes('바다가 일정·장소까지 조율 (API 키가 없으면 규칙으로, 있으면 Claude 로)'));
  none(r, ['AI 가 일정·장소까지 조율'], 'REFERENCE.md');
  assert.ok(r.includes('`runTool` 이 도구 네 개'));
  assert.ok(r.includes('`TOOL_DEFS` 는 지금 시험(`test/ai.test.js`)에서만 쓰여요'));
  assert.ok(r.includes('`basicCoordinate`'));
  none(r, ['기본 모드와 Claude 모드가 **같은 서버 함수**를 불러요', '기본 모드(`fallback.js`)와 Claude 모드(`agent.js` 의 `betaTool`)에서 같은 함수를 불러요'], 'REFERENCE.md');
});

test('[소스 확인] 4c-17: the Busan check is something the member ticks, not a document or location check', () => {
  const faq = DEFAULT_SITE_DOC.sections.find((x) => x.type === 'faq').data.items.find((i) => i.q === '부산에 살지 않아도 가입할 수 있나요?');
  assert.ok(faq.a.includes('부산에서 활동한다고 직접 체크해야 해요.'));
  none(read('server/seed/site-content.js'), ['부산에서 활동한다는 확인이 필요해요', '부산 활동 지역 확인'], 'site-content.js');
  assert.ok(read('README.md').includes('부산 16개 구·군 중 활동 지역 선택'));
  none(read('README.md'), ['부산 16개 구·군 확인'], 'README.md');
});

test('4c-18: a match needs both sides positive (accept or interest), and the texts say so', () => {
  assert.ok(read('server/seed/site-content.js').includes('서로 수락하거나 관심을 보내면 매칭!'));
  none(read('server/seed/site-content.js'), ['두 사람이 모두 수락하면 매칭'], 'site-content.js');
  assert.ok(read('public/assets/js/app/pages/matches.js').includes('서로 마음이 통한 분들이에요.'));
  none(read('public/assets/js/app/pages/matches.js'), ['서로 수락한 분들이에요'], 'matches.js');
  assert.ok(read('public/assets/js/app/pages/candidates.js').includes('관심을 보냈어요. 상대도 관심을 보내거나 수락하면 매칭돼요.'));
  none(read('public/assets/js/app/pages/candidates.js'), ['상대도 관심을 보내면 매칭돼요'], 'candidates.js');
});

test('4c-19: the Busan FAQ tells the signup birth-year range is the operator\'s setting (default 1996-2007)', () => {
  const faq = DEFAULT_SITE_DOC.sections.find((x) => x.type === 'faq').data.items.find((i) => i.q === '부산에 살지 않아도 가입할 수 있나요?');
  assert.ok(faq.a.endsWith('가입할 수 있는 출생연도는 운영자가 정해요 (기본 1996~2007년생).'), faq.a);
});

test('4c-20: the homepage says 바다 proposes the time and place (not "AI coordinates"); the member sees it as a proposal, not a booking', () => {
  assert.ok(homepageText().includes('겹치는 시간·중간 장소를 바다가 제안'));
  none(homepageText(), ['일정·장소를 AI가 조율', '일정·장소를 바다가 조율', 'AI가 조율'], 'DEFAULT_SITE_DOC');
});

test('[11c-D1][소스 확인] interview.js: the finished-interview note says the intro can be edited on the my page, without "언제든" (a suspended member cannot)', () => {
  const src = read('public/assets/js/app/pages/interview.js');
  assert.ok(src.includes('인터뷰를 마쳤어요. 자기소개는 마이페이지에서 고칠 수 있어요.'));
  assert.ok(!src.includes('언제든 고칠 수 있어요'));
});

test('[11c-D2][소스 확인] backup.js help text: the member-login reset and the image writing are two sentences (images are written for every restore, not only a backup with members)', () => {
  const src = read('public/assets/js/admin/pages/backup.js');
  assert.ok(src.includes('회원 정보가 든 백업으로 되돌리면 회원 로그인·인증번호가 초기화돼요. 백업 속 이미지는 서버의 uploads 폴더에 써져요 (같은 이름의 파일이 이미 있으면 그대로 둬요).'));
  assert.ok(!src.includes('초기화되고, 백업 속 이미지가'));
});

test('[12-U1][소스 확인] history.js: the header and the hint name [바로 복원 게시] only for a role that can publish; the others are told only about preview and loading into the draft', () => {
  const src = read('public/assets/js/admin/pages/history.js').replace(/\r\n/g, '\n');
  const head = '지난 버전을 미리 보고, 초안으로 불러오거나 바로 복원 게시할 수 있어요 (지금의 입력 규칙에 맞지 않는 옛 버전은 복원 게시가 거절돼요).';
  const plain = '게시할 때마다 버전이 남아요. 지난 버전을 미리 보고, 초안으로 불러올 수 있어요.';
  assert.ok(src.includes(head) && src.includes(plain));
  assert.ok(/canPublish\s*\?\s*'[^']*바로 복원 게시할 수 있어요[^']*'\s*:\s*'게시할 때마다 버전이 남아요\. 지난 버전을 미리 보고, 초안으로 불러올 수 있어요\.'/.test(src), '권한에 따라 문장을 나눠요');
  assert.ok(/canPublish \? `<p class="hint mt-3">\[바로 복원 게시\]/.test(src), '[바로 복원 게시] 안내도 게시 권한이 있을 때만');
  assert.ok(src.includes("const canPublish = adm.can('content.publish');"));
});

test('[12-U1][소스 확인] reports.js: the header says members are suspended "바로" only for a role that can handle reports; the others are told that handling is for operators and the owner', () => {
  const src = read('public/assets/js/admin/pages/reports.js').replace(/\r\n/g, '\n');
  assert.ok(/adm\.can\('reports\.manage'\)\s*\?\s*`[^`]*바로 정지돼요[^`]*`\s*:\s*'회원이 보낸 신고를 볼 수 있어요\. 조치는 운영자와 최고관리자가 해요\.'/.test(src));
});

test('[12-U2][소스 확인] backup.js help paragraph: changes "the tables in the file" (not "only"), clears unused verification records when the verify mode changes, and purges old inquiries only for a backup with member data', () => {
  const src = read('public/assets/js/admin/pages/backup.js');
  assert.ok(src.includes('<p class="muted small mt-2">백업 파일에 든 표를 바꿔요. 되돌린 설정으로 인증 방식이 달라지면 아직 쓰지 않은 인증 기록도 지워요. 회원 정보가 든 백업으로 되돌리면 회원 로그인·인증번호가 초기화돼요.'));
  assert.ok(!src.includes('백업 파일에 든 표만 바꿔요'));
  assert.ok(src.includes('회원 정보가 든 백업으로 되돌리면 처리 완료 후 1년이 지난 문의는 되돌린 직후 다시 지워요.'));
  assert.ok(!src.includes('처리 완료 후 1년이 지난 문의는 되돌린 직후 다시 지워져요'));
});

test('[12-U2][소스 확인] backup.js restore confirmation: the text is exactly the sentence the earlier audit read (homepage·posts·settings, member note, automatic backup with the 50MB note)', () => {
  const src = read('public/assets/js/admin/pages/backup.js');
  assert.ok(src.includes('홈페이지·게시글·설정(회원 포함 백업이면 회원 정보까지)이 이 파일 내용으로 바뀌어요. 직전 상태는 자동으로 백업돼요 (이미지 합계가 50MB 를 넘으면 그 백업에 이미지 파일은 빠져요).'));
  assert.ok(!src.includes('만남 장소·미디어 목록'), '모두 나열한다는 약속이 되는 넓힌 목록은 쓰지 않아요');
});

// ----- 홈페이지 문구 지킴이: 사실과 달랐던 말·다른 회사 이름·과장은 시드와 렌더러에 다시 들어오지 않는다 -----
const GUARDED = ['server/seed/site-content.js', 'public/assets/js/site/render.js', 'public/assets/js/app/pages/me.js', 'public/assets/js/app/charts.js'];
const FORBIDDEN = ['본인인증', '등록 어시스트', '정확해지', '끝까지 챙겨', '바다가 먼저 읽어요', 'AI가 조율', '두 사람이 모두 확정', '처음엔 모두 1.0', '최초', '유일', '송정'];
const COMPANY_NAMES = ['위피', '틴더', 'Tinder', '글램', '너랑나랑', '정오의데이트', '스카이피플', '아만다', '연픽', '커피한잔', '비긴즈', '스위터', '커피팅', 'Known', 'Amata', 'Ditto', 'Sitch', 'Hinge', 'Bumble', 'HAEVN', 'Breeze', 'Facebook', '듀오', '설렘온', '모라 부산'];

test('the homepage seed and the renderer never again say what the code does not do (old wording, company names, "first/only" claims)', () => {
  for (const f of GUARDED) none(read(f), FORBIDDEN, f);
  for (const f of GUARDED) none(read(f), COMPANY_NAMES, f);
  none(homepageText(), FORBIDDEN, 'DEFAULT_SITE_DOC');
  none(homepageText(), COMPANY_NAMES, 'DEFAULT_SITE_DOC');
});

test('the demo notices stay: the footer note, the example-review note, a dated comparison note, and the demo mark on our column and on the identity row', () => {
  assert.ok(read('public/assets/js/site/render.js').includes('추천 상대에는 시연용 가상 데모 프로필이 섞여 있어요. 실제 가입한 회원도 추천될 수 있어요.'));
  assert.match(DEFAULT_SITE_DOC.sections.find((x) => x.type === 'voices').data.note, /예시 후기입니다/);
  const cmp = DEFAULT_SITE_DOC.sections.find((x) => x.type === 'compare').data;
  assert.match(cmp.note, /2026년 12월/);
  assert.match(cmp.colOurs, /\(데모\)/);
  assert.ok(cmp.rows.find((r) => r.label === '신원 확인').ours.startsWith('데모'));
});

test('the changed sentences are in place: 제안 instead of 조율, the real sign-up and interview, venues chosen by the operator, 7 days', () => {
  const text = homepageText();
  for (const t of ['다른 앱과 뭐가 달라요?', '시연용 데모 프로필로 추천부터 약속까지 체험해 보세요.', '자기소개부터 추천, 첫 만남 약속 제안까지.', '쓸수록 내 취향에 맞춰지는 추천', '약속 제안', '공개 장소 제안', '7일 안에 겹치는', '운영자가 고른']) {
    assert.ok(text.includes(t), t);
  }
  // 비교표 아래 안내는 다른 서비스가 하는 일을 말하는 글이라 '약속 조율' 이 들어 있다 (썸바다의 기능 이름이 아니다)
  const ownText = JSON.stringify({ ...DEFAULT_SITE_DOC, sections: DEFAULT_SITE_DOC.sections.filter((x) => x.type !== 'compare') });
  none(ownText, ['약속 조율', '만남 조율', '공개 장소 추천', '카페·식당을 추천', '사람이 많은 공개 장소만'], 'DEFAULT_SITE_DOC (비교표 제외)');
  assert.deepEqual(DEFAULT_SITE_DOC.sections.find((x) => x.type === 'steps').data.items.map((i) => i.title).slice(3, 6), ['서로 마음 확인', '약속 제안', '만남']);
  const markets = DEFAULT_SITE_DOC.sections.find((x) => x.type === 'marquee').data.items.split('\n');
  assert.equal(markets.length, 15);
  assert.ok(markets.includes('연산동') && !markets.some((m) => m.includes('송정') || m.includes('로터리')));
});

test('the place sentence says where the meeting place comes from, without "목록에서만" (the model\'s own wording next to the card is not limited to the list)', () => {
  const tile = DEFAULT_SITE_DOC.sections.find((x) => x.type === 'tracks').data.bTiles.find((t) => t.title === '공개 장소 제안');
  assert.equal(tile.detail, '약속 장소는 운영자가 고른 번화가·대학가·해변 같은 공개 장소 목록에서 골라요.');
  none(homepageText(), ['목록에서만'], 'DEFAULT_SITE_DOC');
  for (const f of ['README.md', 'docs/REFERENCE.md', 'docs/ADMIN_GUIDE.md', 'server/seed/site-content.js', 'public/assets/js/site/render.js']) none(read(f), ['목록에서만'], f);
});

test('every name on the homepage marquee and the hero place chips is a place of the place seed, or the first part of one', () => {
  const venueNames = buildVenues().map((v) => v.name);
  const sections = DEFAULT_SITE_DOC.sections;
  const marquee = sections.find((x) => x.type === 'marquee').data.items.split('\n');
  const chips = sections.find((x) => x.type === 'hero').data.panelGroups.find((g) => g.title === '부산 만남 스팟').chips.split('\n');
  assert.ok(marquee.length > 0 && chips.length > 0);
  for (const [where, names] of [['marquee', marquee], ['hero chips', chips]]) {
    for (const n of names) {
      assert.ok(n.trim() !== '', `${where}: empty name`);
      assert.ok(venueNames.some((v) => v === n || v.startsWith(n)), `${where}: "${n}" is not a place name (or its first part) in server/seed/venues.js`);
    }
  }
});

test('comments and docs do not point at a tool file that is not in the repository', () => {
  const old = ['validate', 'palette'].join('_');
  for (const f of ['public/assets/css/tokens.css', 'public/assets/js/app/charts.js', 'docs/DESIGN_SYSTEM.md', 'docs/REFERENCE.md', 'README.md']) none(read(f), [old], f);
});

test('the admin guide gives the id rule of an added section as the code has it: the type name, then -2, -3 when that id is already taken', () => {
  const guide = read('docs/ADMIN_GUIDE.md');
  none(guide, ['`#compare` 예요. 메뉴에 연결하려면 링크를 `#compare` 로 쓰고'], 'docs/ADMIN_GUIDE.md');
  assert.ok(guide.includes('`#compare-2`'), 'the guide shows the second-add form');
  // 코드의 규칙: 같은 id 가 이미 있을 때만 -2 부터 비어 있는 가장 작은 번호
  const code = read('public/assets/js/admin/pages/content.js');
  assert.ok(code.includes('let n = 2;') && code.includes('while (doc.sections.some((s) => s.id === `${type}-${n}`)) n++;') && code.includes('doc.sections.some((s) => s.id === type) ? `${type}-${n}` : type'));
});

test('the FAQ: the first question is the comparison question, and the appointment answer follows the real flow (the one who asks is confirmed, the partner confirms)', () => {
  const items = DEFAULT_SITE_DOC.sections.find((x) => x.type === 'faq').data.items;
  assert.equal(items[0].q, '다른 소개팅 앱과 무엇이 다른가요?');
  assert.ok(items[0].a.includes('[왜 썸바다?]'));
  const place = items.find((i) => i.q === '약속 장소는 어떻게 정하나요?').a;
  assert.ok(place.includes('[바다에게 약속 잡아 달라기]'), '대화방의 단추 이름');
  assert.ok(read('public/assets/js/app/pages/chat.js').includes('바다에게 약속 잡아 달라기'), '그 단추가 실제 화면에 있다');
  assert.ok(place.includes('부탁한 사람은') && place.includes('상대가 확정하면 약속이 잡혀요.'));
});

test('"가입부터 … 바다가" 꼴은 쓰지 않는다: 가입 화면은 바다가 돕지 않고, 바다는 가입 뒤 인터뷰부터 한다 (시드·렌더러·README·참고 문서)', () => {
  const sign = /가입부터[^.\n]{0,24}(바다가|바다의)|가입부터[^.\n]{0,40}(챙겨|챙기는|이끌)/;
  for (const f of ['server/seed/site-content.js', 'public/assets/js/site/render.js', 'README.md', 'docs/REFERENCE.md']) assert.ok(!sign.test(read(f)), f);
  const tracks = DEFAULT_SITE_DOC.sections.find((x) => x.type === 'tracks').data;
  assert.equal(tracks.aDesc, '프로필 완성부터 약속 제안까지 바다가 돕는 일');
  assert.ok(!/가입부터/.test(JSON.stringify(DEFAULT_SITE_DOC.sections.find((x) => x.type === 'steps').data.title)));
});
