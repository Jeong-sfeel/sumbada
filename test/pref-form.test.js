// 고침 8차-b U1·U2: [마이페이지] 의 '추천 조건' 화면과 '서로 소개하기' 표시.
//  - 순수 함수(보낼 값 만들기, 나이 범위 읽기, 안내 문장)는 동작을 시험한다.
//  - 화면 코드(me.js, today.js)는 브라우저 전용이라 소스 확인 시험이다 (이름에 '[소스 확인]' 을 붙였다). 동작을 보증하는 시험이 아니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TRAIT_AXES, VALUE_OPTIONS, LIFESTYLE_OPTIONS } from '../public/shared/labels.js';
import { INTERVIEW_STEPS } from '../server/services/interview.js';
import {
  buildPrefBody, prefAgeBounds, prefStateOf, clonePrefState, ageRangeNote, PREF_UNCHANGED_NOTICE, PREF_SAVED_NOTICE, PREF_AFTER_NOTE, IDEAL_NOTE, INTERVIEW_FIRST_NOTE, mutualNotice, MUTUAL_NOTICE,
} from '../public/shared/pref-form.js';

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

const FULL = { traits: { ei: 'E', jp: 'J', ft: 'F', hs: 'S' }, values: { contact: 'often', date: 'calm' }, lifestyle: { drink: 'no', smoke: 'no' }, ageMin: '22', ageMax: '30' };

// ------------------------------------------------------------------ 순수 함수
test('[8b-U1] labels.js options are exactly the values the interview saves (nothing the server would reject, nothing missing)', () => {
  for (const key of ['ei', 'jp', 'ft', 'hs']) {
    const step = INTERVIEW_STEPS.find((s) => s.key === key);
    assert.deepEqual(Object.keys(TRAIT_AXES[key].options).sort(), Object.values(step.map).sort(), key);
  }
  for (const key of ['contact', 'date']) {
    const step = INTERVIEW_STEPS.find((s) => s.key === key);
    assert.deepEqual(Object.keys(VALUE_OPTIONS[key]).sort(), Object.values(step.map).sort(), key);
    assert.deepEqual(Object.values(VALUE_OPTIONS[key]).sort(), Object.keys(step.map).sort(), `${key}: 글자가 인터뷰 화면과 같아야 해요`);
  }
  for (const key of ['drink', 'smoke']) {
    const step = INTERVIEW_STEPS.find((s) => s.key === key);
    assert.deepEqual(Object.keys(LIFESTYLE_OPTIONS[key]).sort(), Object.values(step.map).sort(), key);
    assert.deepEqual(Object.values(LIFESTYLE_OPTIONS[key]).sort(), Object.keys(step.map).sort(), `${key}: 글자가 인터뷰 화면과 같아야 해요`);
  }
  for (const key of ['ei', 'jp', 'ft', 'hs']) {
    const step = INTERVIEW_STEPS.find((s) => s.key === key);
    assert.deepEqual(Object.values(TRAIT_AXES[key].options).sort(), Object.keys(step.map).sort(), `${key}: 글자가 인터뷰 화면과 같아야 해요`);
  }
});

test('[8b-U1] buildPrefBody: a full form becomes the four groups the server takes, with keys (not Korean labels) and integer ages', () => {
  const r = buildPrefBody(FULL);
  assert.equal(r.ok, true);
  assert.deepEqual(r.body, {
    traits: { ei: 'E', jp: 'J', ft: 'F', hs: 'S' },
    values: { contact: 'often', date: 'calm' },
    lifestyle: { drink: 'no', smoke: 'no' },
    pref: { ageMin: 22, ageMax: 30 },
  });
  assert.equal(typeof r.body.pref.ageMin, 'number');
});

test('[8b-U1] buildPrefBody: an unfilled or unknown choice, in any of the groups, sends nothing and names the group', () => {
  const cases = [
    [{ ...FULL, traits: { ...FULL.traits, hs: '' } }, '성격'],
    [{ ...FULL, traits: { ei: 'E', jp: 'J', ft: 'F' } }, '성격'],
    [{ ...FULL, traits: { ...FULL.traits, ei: 'X' } }, '성격'],
    [{ ...FULL, values: { contact: 'often' } }, '연락'],
    [{ ...FULL, values: { contact: 'often', date: 'nope' } }, '연락'],
    [{ ...FULL, lifestyle: { drink: 'no' } }, '음주'],
    [{ ...FULL, lifestyle: { drink: 'no', smoke: 'maybe' } }, '음주'],
    [{ ...FULL, traits: undefined }, '성격'],
  ];
  for (const [input, word] of cases) {
    const r = buildPrefBody(input);
    assert.equal(r.ok, false, JSON.stringify(input));
    assert.ok(r.message.includes(word), `${r.message} 에 '${word}' 가 있어야 해요`);
    assert.equal(r.body, undefined);
  }
});

test('[8b-U1] buildPrefBody: ages must be whole numbers, min <= max, and inside the range the server gave', () => {
  const bad = (patch, word, bounds) => {
    const r = buildPrefBody({ ...FULL, ...patch }, null, bounds);
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.ok(r.message.includes(word), `${r.message} 에 '${word}' 가 있어야 해요`);
  };
  bad({ ageMin: '' }, '숫자');
  bad({ ageMax: 'abc' }, '숫자');
  bad({ ageMin: '22.5' }, '숫자');
  bad({ ageMin: '-3' }, '숫자');
  bad({ ageMin: '31', ageMax: '30' }, '최소');
  bad({ ageMin: '18' }, '19', { min: 19, max: 30 });
  bad({ ageMax: '40' }, '30', { min: 19, max: 30 });
  assert.equal(buildPrefBody({ ...FULL, ageMin: '30', ageMax: '30' }).ok, true, '같은 나이는 괜찮아요');
  assert.equal(buildPrefBody(FULL, null, { min: 19, max: 30 }).ok, true);
  assert.equal(buildPrefBody({ ...FULL, ageMin: 22, ageMax: 30 }).ok, true, '숫자로 넘어와도 돼요');
});

test('[8b-U1] buildPrefBody sends only the groups that changed from the saved values (a saved age outside the signup range must not block a change to another group)', () => {
  const saved = prefStateOf({ traits: FULL.traits, values: FULL.values, lifestyle: FULL.lifestyle, pref: { ageMin: 18, ageMax: 40 } });
  const bounds = { min: 20, max: 35 };
  const same = { ...clonePrefState(saved) };
  // 아무것도 안 바꿨다: 보내지 않는다 (오류가 아니라 '바뀐 것이 없어요')
  const none = buildPrefBody(same, saved, bounds);
  assert.equal(none.ok, true);
  assert.equal(none.unchanged, true);
  assert.deepEqual(none.body, {});
  // 음주만 바꿨다: lifestyle 한 묶음만. 범위 밖인 지금 나이(18~40)는 보내지 않으니 400 이 나지 않는다
  const one = buildPrefBody({ ...same, lifestyle: { drink: 'often', smoke: 'no' } }, saved, bounds);
  assert.equal(one.ok, true);
  assert.deepEqual(one.body, { lifestyle: { drink: 'often', smoke: 'no' }, base: { lifestyle: { drink: 'no', smoke: 'no' } } }, '고침 9차: 보내는 묶음마다 서버에서 읽어 온 값을 base 로 함께 보내요');
  // 한 칸만 바꿔도 그 묶음 전체를 보낸다 (서버는 묶음 단위로 받는다)
  const trait = buildPrefBody({ ...same, traits: { ...same.traits, ei: 'I' } }, saved, bounds);
  assert.deepEqual(trait.body, { traits: { ei: 'I', jp: 'J', ft: 'F', hs: 'S' }, base: { traits: { ei: 'E', jp: 'J', ft: 'F', hs: 'S' } } });
  // 나이를 바꿀 때만 pref 를 보내고, 그때만 범위를 확인한다
  const age = buildPrefBody({ ...same, ageMin: '22', ageMax: '35' }, saved, bounds);
  assert.equal(age.ok, true);
  assert.deepEqual(age.body, { pref: { ageMin: 22, ageMax: 35 }, base: { pref: { ageMin: 18, ageMax: 40 } } });
  const half2 = buildPrefBody({ ...same, ageMin: '22' }, saved, bounds); // 최소만 바꿔도 pref 는 두 값을 함께 보내고, 바꾸지 않은 최대 40 이 범위 밖이니 거절한다
  assert.equal(half2.ok, false);
  assert.ok(half2.message.includes('35'), half2.message);
  const out = buildPrefBody({ ...same, ageMax: '50' }, saved, bounds);
  assert.equal(out.ok, false);
  assert.ok(out.message.includes('35'), out.message);
  // 여러 묶음을 함께 바꾸면 함께 보낸다
  const many = buildPrefBody({ ...same, lifestyle: { drink: 'often', smoke: 'no' }, ageMin: '25', ageMax: '30' }, saved, bounds);
  assert.deepEqual(Object.keys(many.body).sort(), ['base', 'lifestyle', 'pref']);
  assert.deepEqual(Object.keys(many.body.base).sort(), ['lifestyle', 'pref']);
  // 바뀐 묶음이 덜 채워졌으면 그 묶음만 거절한다 (바뀌지 않은 묶음은 보지 않는다)
  const half = buildPrefBody({ ...same, values: { contact: 'often', date: '' } }, saved, bounds);
  assert.equal(half.ok, false);
  assert.ok(half.message.includes('연락'));
  // 저장된 값(ei: E)과 다른 값으로 바꿔 두면 바뀐 것이다 (unchanged 가 붙지 않는다)
  assert.equal(buildPrefBody({ ...same, traits: { ...same.traits, ei: 'I' } }, saved, bounds).unchanged, undefined);
  // 바꿨다가 저장된 값으로 되돌려 놓으면 바뀐 것이 없다
  assert.equal(buildPrefBody({ ...same, traits: { ...same.traits, ei: 'E' } }, saved, bounds).unchanged, true);
  assert.equal(buildPrefBody({ ...same, ageMin: ' 18 ' }, saved, bounds).unchanged, true, '앞뒤 공백만 다르면 바뀐 것이 아니에요');
  // 고르지 않은 칸이 처음부터 있던 회원: 건드리지 않은 묶음은 보내지 않는다
  const partial = prefStateOf({ traits: { ei: 'E' }, values: FULL.values, lifestyle: FULL.lifestyle, pref: { ageMin: 22, ageMax: 30 } });
  assert.equal(buildPrefBody(clonePrefState(partial), partial, bounds).unchanged, true);
  assert.equal(buildPrefBody({ ...clonePrefState(partial), lifestyle: { drink: 'often', smoke: 'no' } }, partial, bounds).ok, true);
});

test('[8b-U1] clonePrefState copies the groups (a change to the copy never reaches the saved values) and ageRangeNote only speaks when the server gave a range', () => {
  const saved = prefStateOf({ traits: FULL.traits, values: FULL.values, lifestyle: FULL.lifestyle, pref: { ageMin: 22, ageMax: 30 } });
  const copy = clonePrefState(saved);
  copy.traits.ei = 'I';
  copy.ageMin = '40';
  assert.equal(saved.traits.ei, 'E');
  assert.equal(saved.ageMin, '22');
  assert.equal(ageRangeNote(null), '');
  const note = ageRangeNote({ min: 20, max: 35 });
  assert.ok(note.includes('20~35세'));
  assert.ok(note.includes('바꾸지 않으면'), '범위 밖의 지금 값은 그대로 둬도 된다고 알려요');
  assert.equal(PREF_UNCHANGED_NOTICE, '바뀐 것이 없어요.');
});

test('[8b-U1] prefAgeBounds reads prefAgeRange from the top of the response or from user, and returns null for anything else (the screen must not break)', () => {
  assert.deepEqual(prefAgeBounds({ prefAgeRange: [19, 30] }), { min: 19, max: 30 });
  assert.deepEqual(prefAgeBounds({ user: { prefAgeRange: [20, 31] } }), { min: 20, max: 31 });
  assert.deepEqual(prefAgeBounds({ prefAgeRange: [19, 30], user: { prefAgeRange: [1, 2] } }), { min: 19, max: 30 }, '맨 위 값이 먼저');
  for (const x of [undefined, null, {}, { prefAgeRange: null }, { prefAgeRange: [19] }, { prefAgeRange: ['a', 'b'] }, { prefAgeRange: [30, 19] }, { prefAgeRange: [19.5, 30] }, { prefAgeRange: 'x' }, { user: null }]) {
    assert.equal(prefAgeBounds(x), null, JSON.stringify(x));
  }
});

test('[8b-U1] prefStateOf turns the server user into form values, and a user with no saved values gives empty choices', () => {
  const s = prefStateOf({ traits: { ei: 'I', jp: 'P', ft: 'T', hs: 'H' }, values: { contact: 'rarely', date: 'mixed' }, lifestyle: { drink: 'often', smoke: 'yes' }, pref: { ageMin: 21, ageMax: 28 } });
  assert.deepEqual(s, { traits: { ei: 'I', jp: 'P', ft: 'T', hs: 'H' }, values: { contact: 'rarely', date: 'mixed' }, lifestyle: { drink: 'often', smoke: 'yes' }, ageMin: '21', ageMax: '28' });
  const empty = prefStateOf({});
  assert.deepEqual(empty, { traits: {}, values: {}, lifestyle: {}, ageMin: '', ageMax: '' });
  // 서버 값이 목록에 없는 글자여도 화면이 깨지지 않는다 (고르지 않은 것으로 본다)
  assert.deepEqual(prefStateOf({ traits: { ei: 'Z' } }).traits, {});
  // 이 값은 그대로 다시 보낼 수 있는 모양이다
  assert.equal(buildPrefBody(s).ok, true);
  assert.equal(buildPrefBody(clonePrefState(s), s).unchanged, true, '저장된 값 그대로면 보낼 것이 없어요');
});

test('[8b-U1][소스 확인] the notes are the agreed sentences, the screen names they point to exist in the menu, and features.js has no ideal-type term (text and source check only)', () => {
  assert.equal(PREF_AFTER_NOTE, '바꾼 조건은 [후보 리스트] 순위에 바로 반영돼요. 오늘의 추천은 하루 한 명이라 이미 도착한 추천은 바뀌지 않고, 다음 추천을 고를 때부터 바뀐 조건으로 계산해요 (나에게 먼저 호감을 보낸 분이 있으면 그분이 먼저 소개돼요).');
  assert.equal(IDEAL_NOTE, '이상형 글은 [후보 리스트]에서 내 프로필을 열어 본 분이 읽는 소개예요. 추천 순서를 정하는 데는 쓰이지 않아요.');
  assert.ok(INTERVIEW_FIRST_NOTE.includes('인터뷰를 마치면'));
  assert.ok(PREF_SAVED_NOTICE.includes('저장'));
  // 문장이 가리키는 화면 이름이 실제 화면에 있다
  const nav = read('public/assets/js/app/main.js');
  assert.ok(nav.includes("label: '후보 리스트'"));
  assert.ok(!PREF_AFTER_NOTE.includes('후보 둘러보기'), '없는 화면 이름을 쓰면 안 돼요');
  // 이상형 글이 읽히는 곳은 후보 리스트의 상세 창이다
  assert.ok(read('public/assets/js/app/pages/candidates.js').includes('c.idealType'));
  assert.ok(!read('public/assets/js/app/pages/today.js').includes('idealType'), '오늘의 추천 카드에는 이상형 글이 없어요');
  // 추천 점수에는 이상형 글이 없다
  const features = read('server/services/features.js');
  assert.ok(!/ideal/i.test(features), 'features.js 에 ideal 이 있으면 문장이 틀려요');
});

test('[8b-U2] mutualNotice shows the sentence only when pick.mutual is exactly true', () => {
  assert.equal(MUTUAL_NOTICE, '바다가 두 분을 서로에게 소개했어요. 이 분의 오늘의 추천에도 내 프로필이 올라가 있어요.');
  assert.equal(mutualNotice({ mutual: true }), MUTUAL_NOTICE);
  for (const p of [undefined, null, {}, { mutual: false }, { mutual: 0 }, { mutual: 'true' }, { mutual: 1 }, { mutual: null }]) assert.equal(mutualNotice(p), '', JSON.stringify(p));
});

// ------------------------------------------------------------------ [소스 확인] me.js
test('[8b-U1][소스 확인] me.js: the recommend-conditions form is its own form below the profile form, with its own save button, and the profile form does not send the four groups', () => {
  const src = read('public/assets/js/app/pages/me.js');
  assert.ok(src.includes("from '../../../../shared/pref-form.js'"));
  for (const name of ['TRAIT_AXES', 'VALUE_OPTIONS', 'LIFESTYLE_OPTIONS']) assert.ok(src.includes(name), name);
  assert.ok(src.includes('data-pref'), '추천 조건 폼');
  assert.ok(src.includes('추천 조건 저장'), '단추');
  const profileForm = slice(src, '<form data-profile', '</form>');
  assert.ok(!profileForm.includes('data-pref'), '프로필 폼 안에 넣지 않아요');
  const profileSubmit = slice(src, "$('[data-profile]', main).addEventListener('submit'", "$('#photo-file'");
  for (const k of ['traits', 'values', 'lifestyle', 'pref:']) assert.ok(!profileSubmit.includes(k), `[프로필 저장] 이 ${k} 를 보내면 안 돼요`);
  const tpl = slice(src, 'main.innerHTML', '// 차트');
  before(tpl, '<form data-profile', '${u.interviewDone ? prefFormHtml()', '추천 조건은 프로필 폼 아래에 와요');
  // 이상형 칸 아래 안내, 묶음 아래 안내
  before(tpl, 'name="idealType"', '${IDEAL_NOTE}');
  assert.ok(src.includes('${PREF_AFTER_NOTE}'));
});

test('[8b-U1][소스 확인] me.js: the age range is told in words (not min/max), and the browser check cannot block another group; only the changed groups are sent', () => {
  const src = read('public/assets/js/app/pages/me.js');
  assert.ok(src.includes('prefAgeBounds(d)'));
  assert.ok(src.includes('ageRangeNote(bounds)'), '범위 안내는 글로');
  const form = slice(src, '<form data-pref', '</form>');
  assert.ok(!/\smin=|\smax=/.test(form), '나이 칸에 min·max 를 넣으면 범위 밖의 지금 값 때문에 다른 묶음 저장이 브라우저에서 막혀요');
  assert.ok(form.includes('novalidate'), '브라우저 기본 검사가 저장을 막지 않게');
  assert.ok(src.includes('type="number"'));
  assert.match(src, /let saved = prefStateOf\(u\)/, '저장된 값을 기준으로 둬요');
  assert.match(src, /buildPrefBody\([^)]*, saved, bounds(, prefBase)?\)/, '바뀐 묶음만 만들려고 저장된 값을 넘겨요');
  const h = slice(src, "$('[data-pref]', main)?.addEventListener('submit'", 'const profileGate');
  before(h, 'built.unchanged', 'tryStart()', '바뀐 것이 없으면 요청 전에 알리고 끝내요');
  assert.match(h, /if \(built\.unchanged\) \{[^}]*prefMessage\(PREF_UNCHANGED_NOTICE[^}]*return/);
  assert.ok(h.includes('saved = prefStateOf(r.user)'), '성공하면 기준을 서버가 저장한 값으로 바꿔요');
});

test('[8b-U1][소스 확인] me.js: a member who has not finished the interview gets no form (only a note and a link), judged from the user just read', () => {
  const src = read('public/assets/js/app/pages/me.js');
  assert.ok(src.includes('u.interviewDone'), 'ctx.me 가 아니라 방금 읽은 user 로 판단해요');
  assert.ok(!/ctx\.me\.interviewDone/.test(src));
  assert.ok(src.includes('INTERVIEW_FIRST_NOTE'));
  assert.ok(src.includes('href="/app/interview"'));
  const html = slice(src, 'main.innerHTML', '// 차트');
  assert.match(html, /u\.interviewDone \? prefFormHtml\(\) : /, '인터뷰를 마친 때만 폼을 그려요');
});

test('[8b-U1][소스 확인] me.js: [추천 조건 저장] sends the four groups once, locks while sending, drops a response after leaving, shows the server sentence on 400 without touching the inputs, and locks on 409 interview_required', () => {
  const src = read('public/assets/js/app/pages/me.js');
  assert.ok(src.includes('createInFlight'));
  const h = slice(src, "$('[data-pref]', main)?.addEventListener('submit'", 'const profileGate');
  before(h, 'buildPrefBody(', "api('/api/app/me'", '값을 만들고 검사한 뒤에 보내요');
  assert.match(h, /if \(!built\.ok\) \{[^}]*prefMessage\(built\.message/);
  before(h, 'tryStart()', "api('/api/app/me'", '요청 전에 잠가요');
  assert.match(h, /method: 'PUT', body: built\.body/);
  assert.match(h, /finally \{[^}]*end\(\)/);
  before(h, "api('/api/app/me'", 'if (!ctx.isActive()) return', '응답 뒤에는 화면이 아직 열려 있는지 봐요');
  before(h, 'if (!ctx.isActive()) return', 'prefMessage(PREF_SAVED_NOTICE', '떠난 화면은 안내도 그리지 않아요');
  assert.ok(slice(h, 'catch (err)', 'finally').includes('if (!ctx.isActive()) return;'));
  assert.ok(h.includes("err.code === 'interview_required'"), '409 interview_required');
  assert.match(h, /lockPref\(/);
  // 400 이면 입력을 지우거나 다시 그리지 않는다: catch 안에서 폼을 다시 그리는 함수를 부르지 않는다
  const c = slice(h, 'catch (err)', 'finally');
  assert.ok(!c.includes('drawPref(') && !c.includes('innerHTML'), '실패했을 때 입력칸을 다시 그리면 고르던 값이 사라져요');
  // 성공하면 이 묶음만 응답의 user 로 맞춘다 (화면 전체를 다시 그리면 저장 안 한 프로필 입력이 사라진다)
  assert.ok(h.includes('r.user'));
  assert.ok(!h.includes("navigate('/app/me'"), '화면 전체를 다시 그리지 않아요');
});

test('[8b-U1][소스 확인] me.js: the profile save, the photo upload and unblock also run under a lock and drop a response after the screen was left', () => {
  const src = read('public/assets/js/app/pages/me.js');
  const profile = slice(src, "$('[data-profile]', main).addEventListener('submit'", "$('#photo-file'");
  assert.ok(profile.includes('tryStart()') && profile.includes('end()'));
  assert.ok(profile.includes('ctx.isActive()'));
  const photo = slice(src, "$('#photo-file', main).addEventListener('change'", 'main.addEventListener(\'click\'');
  assert.ok(photo.includes('tryStart()') && photo.includes('end()'));
  assert.ok(photo.includes('ctx.isActive()'));
});

test('[8b-U1][소스 확인] me.js: the chart cleanup set before is still the screen\'s only setCleanup (the new form must not replace it)', () => {
  const src = read('public/assets/js/app/pages/me.js');
  assert.equal(src.split('ctx.setCleanup(').length - 1, 1);
  assert.ok(src.includes('charts.forEach((c) => c.destroy())'));
});

// ------------------------------------------------------------------ [소스 확인] today.js (U2)
test('[8b-U2][소스 확인] today.js: the mutual sentence is drawn from mutualNotice(pick) inside the recommendation card, and nothing else about it is added', () => {
  const src = read('public/assets/js/app/pages/today.js');
  assert.ok(src.includes('mutualNotice'));
  assert.ok(src.includes("from '../../../../shared/pref-form.js'"));
  const card = slice(src, '<article class="rec"', '</article>');
  assert.ok(card.includes('mutualNotice(pick)'));
  assert.ok(card.includes('data-mutual'));
  // 상대가 어떻게 했는지는 화면에 없다
  assert.ok(!/mutual[A-Za-z]*\s*(?:===|==)\s*['"]/.test(src));
  assert.ok(!/partner[A-Za-z]*Action|theirAction|otherAction/.test(src));
});

test('[8b-U2] README says that real members are introduced to each other and that demo profiles are not, in the today-pick rows', () => {
  const readme = read('README.md');
  const sentence = '실제 회원을 가상 프로필보다 먼저 소개하고, 실제 회원끼리는 가능하면 같은 날 서로에게 소개해요 (상대가 그날 이미 다른 추천을 받았거나 먼저 기다리는 사람이 있으면 상대에게는 나중에 소개될 수 있어요. 그 사이 내가 그 회원을 패스하면 소개되지 않아요). 가상 프로필은 화면을 보지 않아서 해당하지 않아요.';
  const rows = readme.split('\n').filter((l) => l.startsWith('| 오늘의 추천 |'));
  assert.ok(rows.length >= 1, '기능 표의 오늘의 추천 줄');
  for (const row of rows) assert.ok(row.includes(sentence), row);
  assert.ok(readme.includes('가상 프로필 가운데 고를 때만 10% 확률로 탐색해요'), '탐색은 가상 프로필을 고를 때만 있다는 말 (고침 9차)');
  const intro = readme.split('\n').filter((l) => /오늘의 추천/.test(l) && !l.includes(sentence));
  // 3절 시연 순서의 줄은 문장을 반복하지 않아도 되지만, 소개 문단(44줄 근처)에는 있어야 한다
  const withSentence = readme.split('\n').filter((l) => l.includes(sentence));
  assert.ok(withSentence.length >= 2, `소개 문단과 표 두 곳에 있어야 해요 (남은 줄 ${intro.length})`);
  // README 의 해당 줄에 '항상'이 없다 (그 줄들의 글자를 검사한다. 시험 안에 적은 문장이 아니다)
  for (const l of readme.split('\n').filter((x) => /오늘의 추천/.test(x) && /소개/.test(x))) assert.ok(!l.includes('항상'), l);
  // 패스하면 소개되지 않는 경우를 숨기지 않는다
  for (const l of withSentence) assert.ok(l.includes('그 사이 내가 그 회원을 패스하면 소개되지 않아요') && !l.includes('항상'), l);
});

test('[8b-U1] README and the admin guide describe the member profile screen with the new recommend-conditions group', () => {
  const readme = read('README.md');
  const row = readme.split('\n').find((l) => l.startsWith('| 마이페이지 |'));
  assert.ok(row, '표의 마이페이지 줄');
  assert.ok(row.includes('추천 조건'), row);
  assert.ok(row.includes('인터뷰를 마친'), '인터뷰를 마친 회원만 고칠 수 있다고 적어야 해요');
  assert.ok(!/이상형[^|]*추천 점수에 쓰여요/.test(row));
});
