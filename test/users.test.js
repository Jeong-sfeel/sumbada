import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestCode, checkCode, consumeToken, listPendingCodes, effectiveVerifyMode } from '../server/services/verification.js';
import { createUser, loginUser, publicView, updateProfile } from '../server/services/users.js';
import { setSetting } from '../server/services/settings.js';
import { seeded, FIXED_NOW } from './helpers.js';

function verify(db, target, purpose = 'phone') {
  const { demoCode } = requestCode(db, { target, purpose }, FIXED_NOW);
  return checkCode(db, { target, purpose, code: demoCode }, FIXED_NOW).token;
}

const baseInput = (phoneToken, extra = {}) => ({
  phoneToken, realName: '테스터', nickname: '해운대러너2', gender: 'M', seeking: 'F', birthYear: 2000,
  district: '해운대구', jobType: 'student', password: 'pass1234!', busanConfirm: true, ...extra,
});

test('demo code only in demo verify mode', async () => {
  const db = await seeded();
  assert.match(requestCode(db, { target: '010-1234-5678', purpose: 'phone' }, FIXED_NOW).demoCode, /^\d{6}$/);
  setSetting(db, 'verify_mode', 'admin');
  const r = requestCode(db, { target: '01012345679', purpose: 'phone' }, FIXED_NOW);
  assert.equal(r.demoCode, undefined);
  assert.equal(r.expiresIn, 300);
  const pending = listPendingCodes(db, FIXED_NOW);
  assert.ok(pending.some((p) => p.target === '01012345679' && /^\d{6}$/.test(p.code)));
});

test('external SMS mode refuses to issue a code: no verification row, nothing for the admin lookup', async () => {
  const db = await seeded();
  setSetting(db, 'verify_mode', 'sms');
  assert.equal(effectiveVerifyMode(db), 'sms');
  for (const [target, purpose] of [['01012121212', 'phone'], ['a@b.ac.kr', 'email']]) {
    assert.throws(() => requestCode(db, { target, purpose }, FIXED_NOW), (e) => e.status === 503 && e.code === 'verify_unavailable');
  }
  assert.equal(db.prepare('select count(*) c from verifications').get().c, 0);
  assert.deepEqual(listPendingCodes(db, FIXED_NOW), []);
  setSetting(db, 'verify_mode', 'admin');
  assert.deepEqual(listPendingCodes(db, FIXED_NOW), []);
});

test('plain codes are dropped when the mode leaves admin and do not come back', async () => {
  const db = await seeded();
  setSetting(db, 'verify_mode', 'admin');
  requestCode(db, { target: '01020202020', purpose: 'phone' }, FIXED_NOW);
  assert.equal(listPendingCodes(db, FIXED_NOW).length, 1);
  setSetting(db, 'verify_mode', 'demo');
  assert.deepEqual(listPendingCodes(db, FIXED_NOW), []);
  setSetting(db, 'verify_mode', 'admin');
  assert.deepEqual(listPendingCodes(db, FIXED_NOW), []);
});

test('rejects invalid phone and email formats', async () => {
  const db = await seeded();
  assert.throws(() => requestCode(db, { target: '02-123-4567', purpose: 'phone' }, FIXED_NOW), (e) => e.code === 'invalid_phone');
  assert.throws(() => requestCode(db, { target: 'not-an-email', purpose: 'email' }, FIXED_NOW), (e) => e.code === 'invalid_email');
});

test('code expires after 5 min and locks after 5 attempts', async () => {
  const db = await seeded();
  const { demoCode } = requestCode(db, { target: '01011112222', purpose: 'phone' }, FIXED_NOW);
  assert.throws(() => checkCode(db, { target: '01011112222', purpose: 'phone', code: demoCode }, FIXED_NOW + 301e3), (e) => e.code === 'code_expired');
  const second = requestCode(db, { target: '01011112222', purpose: 'phone' }, FIXED_NOW + 302e3).demoCode;
  for (let i = 0; i < 5; i++) {
    assert.throws(() => checkCode(db, { target: '01011112222', purpose: 'phone', code: '000000' === second ? '111111' : '000000' }, FIXED_NOW + 303e3), (e) => e.code === 'code_mismatch');
  }
  assert.throws(() => checkCode(db, { target: '01011112222', purpose: 'phone', code: second }, FIXED_NOW + 303e3), (e) => e.status === 429);
});

test('createUser consumes a single-use token and validates fields', async () => {
  const db = await seeded();
  const tok = verify(db, '01055554444');
  assert.throws(() => consumeToken(db, 'nope', 'phone', FIXED_NOW), (e) => e.code === 'invalid_token');
  await assert.rejects(createUser(db, baseInput(tok, { busanConfirm: false }), FIXED_NOW), (e) => e.code === 'busan_confirm_required');
  await assert.rejects(createUser(db, baseInput(tok, { birthYear: 1990 }), FIXED_NOW), (e) => e.code === 'invalid_birthYear');
  await assert.rejects(createUser(db, baseInput(tok, { district: '서울구' }), FIXED_NOW), (e) => e.code === 'invalid_district');
  await assert.rejects(createUser(db, baseInput(tok, { nickname: '광안리러너' }), FIXED_NOW), (e) => e.status === 409 && e.code === 'nickname_taken');
  const u = await createUser(db, baseInput(tok), FIXED_NOW);
  assert.equal(u.phone, '01055554444');
  assert.equal(u.interview_done, 0);
  await assert.rejects(createUser(db, baseInput(tok, { nickname: '다른닉' }), FIXED_NOW), (e) => e.code === 'invalid_token');
});

test('email token grants school badge for .ac.kr', async () => {
  const db = await seeded();
  const u = await createUser(db, baseInput(verify(db, '01077778888'), { emailToken: verify(db, 'me@pusan.ac.kr', 'email'), nickname: '배지테스트' }), FIXED_NOW);
  assert.equal(u.badge_type, 'school');
  assert.equal(u.badge_verified, 1);
});

test('loginUser verifies password', async () => {
  const db = await seeded();
  await createUser(db, baseInput(verify(db, '01033334444'), { nickname: '로그인테스트' }), FIXED_NOW);
  assert.equal((await loginUser(db, '010-3333-4444', 'pass1234!')).nickname, '로그인테스트');
  await assert.rejects(loginUser(db, '01033334444', 'wrong'), (e) => e.status === 401);
});

test('publicView never leaks private fields and shows photo before match', () => {
  const row = {
    id: 7, real_name: '홍길동', phone: '01012345678', org: 'a@b.ac.kr', password_hash: 'x', nickname: '바다', gender: 'F', birth_year: 2001,
    district: '수영구', job_type: 'worker', badge_type: 'company', badge_verified: 1, intro: '안녕', ideal_type: '', keywords: '["러닝"]',
    traits: '{}', vals: '{}', lifestyle: '{}', pref: '{}', availability: '{}', photo_path: '/uploads/profile/x.jpg', is_demo: 0,
  };
  const v = publicView(row, { matched: false });
  assert.equal(v.realName, undefined);
  assert.equal(v.phone, undefined);
  assert.equal(v.org, undefined);
  assert.equal(v.password_hash, undefined);
  assert.equal(v.photoUrl, '/uploads/profile/x.jpg');
  assert.equal(v.photoHidden, undefined);
  assert.equal(v.badge, 'company');
  assert.equal(v.age, 25);
  assert.equal(publicView({ ...row, photo_path: null }, {}).photoUrl, null);
  assert.equal(publicView(row, {}).avatarUrl, '/avatar/7.svg');
  const self = publicView(row, { self: true });
  assert.equal(self.phoneMasked, '010-****-5678');
  assert.equal(self.realName, undefined);
});

test('updateProfile validates lengths and keywords', async () => {
  const db = await seeded();
  const u = await createUser(db, baseInput(verify(db, '01099990000'), { nickname: '수정테스트' }), FIXED_NOW);
  updateProfile(db, u.id, { intro: '반가워요 🌊', keywords: ['러닝', '카페'], availability: { sat: ['lunch', 'bogus'], xyz: ['lunch'] } });
  const row = db.prepare('select * from users where id=?').get(u.id);
  assert.equal(row.intro, '반가워요 🌊');
  assert.deepEqual(JSON.parse(row.availability), { sat: ['lunch'] });
  assert.throws(() => updateProfile(db, u.id, { intro: 'ㄱ'.repeat(501) }), (e) => e.status === 400);
  assert.throws(() => updateProfile(db, u.id, { keywords: ['우주여행'] }), (e) => e.code === 'invalid_keywords');
});

test('demo codes are hidden when demo mode is off (codes go to admin lookup)', async () => {
  const db = await seeded();
  setSetting(db, 'demo_mode', false);
  assert.equal(effectiveVerifyMode(db), 'admin');
  const r = requestCode(db, { target: '01012340000', purpose: 'phone' }, FIXED_NOW);
  assert.equal(r.demoCode, undefined);
  assert.ok(listPendingCodes(db, FIXED_NOW).some((p) => p.target === '01012340000'));
});

test('free-mail addresses cannot earn a school/workplace badge', async () => {
  const db = await seeded();
  for (const t of ['someone@gmail.com', 'x@naver.com', 'y@daum.net']) {
    assert.throws(() => requestCode(db, { target: t, purpose: 'email' }, FIXED_NOW), (e) => e.status === 400 && e.code === 'freemail_not_allowed', t);
  }
  assert.match(requestCode(db, { target: 'me@pusan.ac.kr', purpose: 'email' }, FIXED_NOW).demoCode, /^[0-9]{6}$/);
  assert.match(requestCode(db, { target: 'me@company.co.kr', purpose: 'email' }, FIXED_NOW).demoCode, /^[0-9]{6}$/);
});

test('B4 (server side): the address saved on the account is the one the email token was issued for; an email sent in the request body is never used', async () => {
  const db = await seeded();
  const tokenA = verify(db, 'name@pusan.ac.kr', 'email');
  const u = await createUser(db, baseInput(verify(db, '01077774444'), { emailToken: tokenA, email: 'other@example.com', org: 'other@example.com', nickname: '주소테스트' }), FIXED_NOW);
  assert.equal(db.prepare('select org from users where id=?').get(u.id).org, 'name@pusan.ac.kr');
  assert.equal(u.badge_type, 'school');
  // 토큰은 한 번만 쓸 수 있다: 같은 토큰으로 다른 계정을 만들 수 없다
  await assert.rejects(() => createUser(db, baseInput(verify(db, '01066664444'), { emailToken: tokenA, nickname: '주소테스트2' }), FIXED_NOW), (e) => e.status === 400 || e.status === 401);
});
