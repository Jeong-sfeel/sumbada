// [9차-B] 내 정보·시간표·인터뷰 저장·관리자 수정이 '화면이 읽어 온 값'(base) 없이 통째로 덮지 않는다.
// 약속: 보내는 칸마다 base.<같은 이름> 을 함께 보낸다. 없으면 400 base_required, 저장된 값과 다르면 409 profile_changed (시간표는 availability_changed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, signupViaHttp, adminLogin, saveProfileHttp, saveAvailabilityHttp, FIXED_NOW, INTERVIEW_ANSWERS } from './helpers.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const CHANGED = '그 사이 다른 창에서 내 정보가 바뀌었어요. 화면을 새로 고쳐 주세요.';

async function member(signup = {}) {
  const made = await startApp({ now: () => FIXED_NOW });
  const me = made.client();
  await signupViaHttp(me, signup);
  const got = (await me.json('GET', '/api/app/me')).body;
  return { ...made, me, meId: got.user.id, first: got.user };
}
const row = (db, id) => db.prepare('select * from users where id=?').get(id);
const snap = (db, id) => JSON.stringify(row(db, id));

// 칸마다 '다른 값' (stale base 로도, 새 값으로도 쓴다)
const FIELDS = {
  nickname: { next: '새별명', other: '옛별명' },
  intro: { next: '새 소개예요', other: '옛 소개예요' },
  idealType: { next: '새 이상형이에요', other: '옛 이상형이에요' },
  keywords: { next: ['영화', '독서'], other: ['러닝'] },
  district: { next: '남구', other: '북구' },
  traits: { next: { ei: 'I', jp: 'P', ft: 'T', hs: 'H' }, other: { ei: 'E', jp: 'J', ft: 'F', hs: 'S' } },
  values: { next: { contact: 'rarely', date: 'calm' }, other: { contact: 'often', date: 'mixed' } },
  lifestyle: { next: { drink: 'no', smoke: 'yes' }, other: { drink: 'often', smoke: 'no' } },
  pref: { next: { ageMin: 20, ageMax: 28 }, other: { ageMin: 25, ageMax: 26 } },
};

test('[9차-B] PUT /me: a field without its base is 400 base_required (also when other fields have theirs, and when base is not an object); nothing is saved', async () => {
  const { me, meId, db, close } = await member();
  try {
    const before = snap(db, meId);
    for (const [k, { next }] of Object.entries(FIELDS)) {
      const none = await me.json('PUT', '/api/app/me', { [k]: next });
      assert.equal(none.status, 400, `${k}: base 없음`);
      assert.equal(none.body.error, 'base_required', k);
      const wrongBase = await me.json('PUT', '/api/app/me', { [k]: next, base: 'x' });
      assert.equal(wrongBase.body.error, 'base_required', `${k}: base 가 객체가 아님`);
      if (k === 'nickname') continue;
      const other = await me.json('PUT', '/api/app/me', { nickname: '아무개', [k]: next, base: { nickname: row(db, meId).nickname } });
      assert.equal(other.status, 400, `${k}: 다른 칸의 base 만 있음`);
      assert.equal(other.body.error, 'base_required', k);
    }
    assert.equal(snap(db, meId), before);
  } finally { await close(); }
});

test('[9차-B] PUT /me: a base that differs from what is saved is 409 profile_changed (one case per field), the plain sentence, and nothing is saved, not even the other fields of the same request', async () => {
  const { me, meId, db, close } = await member();
  try {
    const current = (await me.json('GET', '/api/app/me')).body.user;
    for (const [k, { next, other }] of Object.entries(FIELDS)) {
      const before = snap(db, meId);
      const stale = JSON.stringify(current[k]) === JSON.stringify(other) ? next : other;
      const r = await me.json('PUT', '/api/app/me', { intro: '같이 보낸 소개', [k]: next, base: { intro: current.intro, [k]: stale } });
      assert.equal(r.status, 409, k);
      assert.equal(r.body.error, 'profile_changed', k);
      assert.equal(r.body.message, CHANGED);
      assert.equal(snap(db, meId), before, `${k}: 같이 보낸 소개도 저장되지 않는다`);
    }
  } finally { await close(); }
});

test('[9차-B] PUT /me: two tabs that change different fields do not undo each other; the same field changed in between is 409', async () => {
  const { me, meId, db, close } = await member();
  try {
    const tabA = (await me.json('GET', '/api/app/me')).body.user; // 탭 A 가 읽은 값
    const tabB = (await me.json('GET', '/api/app/me')).body.user; // 탭 B 가 읽은 값
    assert.equal((await me.json('PUT', '/api/app/me', { intro: '탭 B 의 소개', base: { intro: tabB.intro } })).status, 200);
    // 탭 A 는 닉네임만 보낸다 (고치지 않은 소개는 보내지 않는다) → 탭 B 의 소개가 그대로 남는다
    const a = await me.json('PUT', '/api/app/me', { nickname: '탭A별명', base: { nickname: tabA.nickname } });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(row(db, meId).intro, '탭 B 의 소개');
    assert.equal(row(db, meId).nickname, '탭A별명');
    // 탭 A 가 같은 소개 칸을 옛 값 기준으로 보내면 409
    const again = await me.json('PUT', '/api/app/me', { intro: '탭 A 의 소개', base: { intro: tabA.intro } });
    assert.equal(again.status, 409);
    assert.equal(row(db, meId).intro, '탭 B 의 소개');
  } finally { await close(); }
});

test('[9차-B] PUT /me: the saved value is compared in the shape the screen was given (an empty intro is "" and still matches), keywords are compared as a set (order ignored)', async () => {
  const { me, meId, db, close } = await member();
  try {
    db.prepare("update users set intro='', ideal_type='' where id=?").run(meId);
    const cur = (await me.json('GET', '/api/app/me')).body.user;
    assert.equal(cur.intro, '');
    assert.equal(cur.idealType, '');
    const r = await me.json('PUT', '/api/app/me', { intro: '처음 쓰는 소개', idealType: '처음 쓰는 이상형', base: { intro: cur.intro, idealType: cur.idealType } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const kw = (await me.json('GET', '/api/app/me')).body.user.keywords;
    assert.equal((await me.json('PUT', '/api/app/me', { keywords: ['독서'], base: { keywords: kw } })).status, 200);
    assert.equal((await me.json('PUT', '/api/app/me', { keywords: ['영화'], base: { keywords: kw } })).body.error, 'profile_changed');
    assert.deepEqual(JSON.parse(row(db, meId).keywords), ['독서']);
  } finally { await close(); }
});

test('[9차-B] PUT /me: checks come in this order: base_required 400 → invalid_<field> 400 → interview_required 409 → profile_changed 409 → nickname_taken 409', async () => {
  const done = await member();
  try {
    const { me, meId, db } = done;
    const cur = (await me.json('GET', '/api/app/me')).body.user;
    // invalid 값은 base 가 맞아도 400 (그리고 base 가 틀려도 먼저 400)
    const bad = await me.json('PUT', '/api/app/me', { traits: { ei: 'X' }, base: { traits: cur.traits } });
    assert.equal(bad.body.error, 'invalid_traits');
    const badStale = await me.json('PUT', '/api/app/me', { traits: { ei: 'X' }, base: { traits: { ei: 'zzz' } } });
    assert.equal(badStale.body.error, 'invalid_traits');
    // 이미 쓰는 닉네임은 base 가 맞을 때 nickname_taken
    const other = db.prepare('select nickname from users where id!=? and is_demo=1 limit 1').get(meId).nickname;
    const taken = await me.json('PUT', '/api/app/me', { nickname: other, base: { nickname: cur.nickname } });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.error, 'nickname_taken');
    // base 가 틀리면 nickname_taken 이 아니라 profile_changed
    const changed = await me.json('PUT', '/api/app/me', { nickname: other, base: { nickname: '엉뚱한값' } });
    assert.equal(changed.body.error, 'profile_changed');
  } finally { await done.close(); }
  const before = await member({ finishInterview: false });
  try {
    const { me } = before;
    const cur = (await me.json('GET', '/api/app/me')).body.user;
    const r = await me.json('PUT', '/api/app/me', { lifestyle: { drink: 'no', smoke: 'yes' }, base: { lifestyle: { drink: 'x' } } });
    assert.equal(r.body.error, 'interview_required', '인터뷰 전에는 base 가 틀려도 interview_required');
    assert.equal((await me.json('PUT', '/api/app/me', { intro: '소개만', base: { intro: cur.intro } })).status, 200, '그 밖의 칸은 인터뷰 전에도 저장된다');
  } finally { await before.close(); }
});

test('[9차-B] PUT /me: a member whose saved age range is outside the sign-up range can change other fields, and a new pref is compared with the saved value as it is (not cleaned first)', async () => {
  const { me, meId, db, close } = await member();
  try {
    db.prepare('update users set pref=? where id=?').run(JSON.stringify({ ageMin: 14, ageMax: 24 }), meId);
    const cur = (await me.json('GET', '/api/app/me')).body.user;
    assert.deepEqual(cur.pref, { ageMin: 14, ageMax: 24 });
    const ok = await me.json('PUT', '/api/app/me', { pref: { ageMin: 20, ageMax: 25 }, base: { pref: { ageMin: 14, ageMax: 24 } } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(JSON.parse(row(db, meId).pref), { ageMin: 20, ageMax: 25 });
    db.prepare('update users set pref=? where id=?').run(JSON.stringify({ ageMin: 14, ageMax: 24 }), meId);
    const back = await me.json('PUT', '/api/app/me', { traits: FIELDS.traits.next, base: { traits: cur.traits } });
    assert.equal(back.status, 200);
    assert.deepEqual(JSON.parse(row(db, meId).pref), { ageMin: 14, ageMax: 24 }, 'pref 를 보내지 않았으니 그대로');
  } finally { await close(); }
});

test('[9차-B] PUT /me/availability: base is required (400 base_required, {} is a real base), a different saved timetable is 409 availability_changed, key order does not matter', async () => {
  const { me, meId, db, close } = await member();
  try {
    db.prepare('update users set availability=? where id=?').run(JSON.stringify({ sat: ['afternoon', 'evening'], sun: ['lunch'] }), meId);
    const cur = (await me.json('GET', '/api/app/me')).body.user.availability;
    assert.ok(Object.keys(cur).length > 0);
    const before = snap(db, meId);
    const none = await me.json('PUT', '/api/app/me/availability', { pattern: { sat: ['lunch'] } });
    assert.equal(none.status, 400);
    assert.equal(none.body.error, 'base_required');
    for (const bad of [null, 'x', [], 5]) assert.equal((await me.json('PUT', '/api/app/me/availability', { pattern: { sat: ['lunch'] }, base: bad })).body.error, 'base_required', JSON.stringify(bad));
    assert.equal(snap(db, meId), before);
    const stale = await me.json('PUT', '/api/app/me/availability', { pattern: { sat: ['lunch'] }, base: { mon: ['lunch'] } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'availability_changed');
    assert.equal(snap(db, meId), before);
    const reversed = Object.fromEntries(Object.entries(cur).reverse());
    const ok = await me.json('PUT', '/api/app/me/availability', { pattern: { mon: ['lunch'] }, base: reversed });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(ok.body.availability, { mon: ['lunch'] });
    // 비어 있는 시간표도 기준값이다
    assert.equal((await me.json('PUT', '/api/app/me/availability', { pattern: {}, base: { mon: ['lunch'] } })).status, 200);
    const empty = await me.json('PUT', '/api/app/me/availability', { pattern: { fri: ['evening'] }, base: {} });
    assert.equal(empty.status, 200, JSON.stringify(empty.body));
    // 보내는 시간표가 객체가 아니면 지우는 것으로 읽지 않고 400
    const gone = await me.json('PUT', '/api/app/me/availability', { base: { fri: ['evening'] } });
    assert.equal(gone.status, 400);
    assert.equal(gone.body.error, 'invalid_pattern');
    assert.deepEqual(JSON.parse(row(db, meId).availability), { fri: ['evening'] });
  } finally { await close(); }
});

test('[9차-B] POST /interview/accept: a member who already finished the interview gets 409 interview_already_done and nothing is written; before finishing it still works; an unfinished interview is still 409 interview_incomplete', async () => {
  const { me, meId, db, close } = await member();
  try {
    const before = snap(db, meId);
    const r = await me.json('POST', '/api/app/interview/accept', { intro: '다시 쓴 소개', idealType: '다시 쓴 이상형' });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'interview_already_done');
    assert.equal(r.body.message, '이미 인터뷰를 마쳤어요. 자기소개는 마이페이지에서 고칠 수 있어요.');
    assert.equal(snap(db, meId), before);
  } finally { await close(); }
  const fresh = await member({ finishInterview: false });
  try {
    const { me, meId, db } = fresh;
    const early = await me.json('POST', '/api/app/interview/accept', { intro: '소개', idealType: '이상형' });
    assert.equal(early.body.error, 'interview_incomplete');
    await me.json('GET', '/api/app/interview');
    let last;
    for (const a of INTERVIEW_ANSWERS) last = await me.json('POST', '/api/app/interview', { answer: a });
    const ok = await me.json('POST', '/api/app/interview/accept', { intro: last.body.draft.intro, idealType: last.body.draft.idealType });
    assert.equal(ok.status, 200);
    assert.equal(row(db, meId).interview_done, 1);
    assert.equal((await me.json('POST', '/api/app/interview/accept', { intro: '또', idealType: '또' })).body.error, 'interview_already_done');
  } finally { await fresh.close(); }
});

test('[9차-B] the test helpers send the base the screen would (saveProfileHttp / saveAvailabilityHttp)', async () => {
  const { me, meId, db, close } = await member();
  try {
    assert.equal((await saveProfileHttp(me, { nickname: '도우미별명', keywords: ['영화'] })).status, 200);
    assert.equal(row(db, meId).nickname, '도우미별명');
    assert.equal((await saveAvailabilityHttp(me, { sun: ['lunch'] })).status, 200);
    assert.deepEqual(JSON.parse(row(db, meId).availability), { sun: ['lunch'] });
  } finally { await close(); }
});

test('[9차-B] PUT /admins/:id writes only the fields that were sent (role only: the name is not touched; name only: the role is not touched)', async () => {
  const made = await startApp({ now: () => FIXED_NOW });
  const c = made.client();
  try {
    await adminLogin(c, 'owner');
    const created = await c.json('POST', '/api/admin/admins', { username: 'newone', displayName: '새관리자', role: 'editor' });
    const id = created.body.admin.id;
    const seen = [];
    const original = made.db.prepare;
    made.db.prepare = function prepare(sql) { if (/^\s*update admins set (role|display_name)/i.test(sql)) seen.push(sql.replace(/\s+/g, ' ').trim()); return original.call(this, sql); };
    const roleOnly = await c.json('PUT', `/api/admin/admins/${id}`, { role: 'moderator', baseRole: 'editor' });
    assert.equal(roleOnly.status, 200, JSON.stringify(roleOnly.body));
    const nameOnly = await c.json('PUT', `/api/admin/admins/${id}`, { displayName: '바뀐이름' });
    assert.equal(nameOnly.status, 200);
    delete made.db.prepare;
    assert.deepEqual(seen, ['update admins set role=? where id=?', 'update admins set display_name=? where id=?']);
    const after = made.db.prepare('select role, display_name from admins where id=?').get(id);
    assert.deepEqual({ ...after }, { role: 'moderator', display_name: '바뀐이름' });
    // 보낸 칸이 없으면 쓰지 않는다
    assert.equal((await c.json('PUT', `/api/admin/admins/${id}`, {})).status, 200);
    // 잘못된 값은 그대로 400, 마지막 최고관리자는 그대로 409
    assert.equal((await c.json('PUT', `/api/admin/admins/${id}`, { role: 'nope', baseRole: 'moderator' })).status, 400);
    const ownerId = (await c.json('GET', '/api/admin/auth/me')).body.admin.id;
    const last = await c.json('PUT', `/api/admin/admins/${ownerId}`, { role: 'editor', baseRole: 'owner' });
    assert.equal(last.body.error, 'last_owner');
  } finally { await made.close(); }
});

test('[소스 확인][9차-B] the route reads, checks and writes inside one transaction (tx): admins/:id, interview accept, profile base compare (updateProfile)', () => {
  const sys = read('server/routes/admin/system.js');
  const put = sys.slice(sys.indexOf("r.put('/admins/:id'"), sys.indexOf("r.post('/admins/:id/reset-password'"));
  assert.ok(put.includes('tx(db'), 'PUT /admins/:id 는 tx 안');
  assert.ok(!/update admins set role=\?, display_name=\?/.test(put), '두 칸을 통째로 덮는 문장이 없다');
  const iv = read('server/services/interview.js');
  assert.ok(iv.slice(iv.indexOf('export function acceptDraft')).includes('tx('), 'acceptDraft 는 tx 안');
  // 프로필 기준값 비교: 읽기·비교·쓰기는 updateProfile 의 한 tx 안이고, 비교하는 함수(updateProfileInTx)는 그 tx 안에서만 불린다
  const users = read('server/services/users.js');
  const upd = users.slice(users.indexOf('export function updateProfile('), users.indexOf('function updateProfileInTx'));
  assert.ok(upd.includes('return tx(db, () => updateProfileInTx('), 'updateProfile 은 비교·쓰기를 tx 안에서 한다');
  const inTx = users.slice(users.indexOf('function updateProfileInTx'));
  assert.ok(inTx.includes("'profile_changed'") || inTx.includes('PROFILE_CHANGED'), '비교는 updateProfileInTx 안');
  assert.equal(users.split('updateProfileInTx(').length - 1, 2, 'updateProfileInTx 는 정의 한 번, 호출 한 번뿐이다 (tx 밖에서 부르는 길이 없다)');
});

test('[9차-B] POST /interview: an answer that names the question it answers (step) is refused with 409 interview_step_changed when the server is already on another question (a second tab answered it); no step = accepted as before', async () => {
  const { me, meId, db, close } = await member({ finishInterview: false });
  try {
    const state = (await me.json('GET', '/api/app/interview')).body;
    const first = state.step.key;
    const count = () => db.prepare("select count(*) c from interview_messages where user_id=? and role='user'").get(meId).c;
    // 다른 탭이 첫 질문에 먼저 답했다 (step 없는 옛 호출 = 그대로 받아 준다)
    assert.equal((await me.json('POST', '/api/app/interview', { answer: INTERVIEW_ANSWERS[0] })).status, 200);
    assert.equal(count(), 1);
    // 옛 탭은 첫 질문에 답하는 줄 알고 보낸다 → 두 번째 질문의 답으로 들어가지 않는다
    const stale = await me.json('POST', '/api/app/interview', { answer: INTERVIEW_ANSWERS[1], step: first });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'interview_step_changed');
    assert.equal(stale.body.message, '이미 답한 질문이에요. 화면을 새로 고쳐 주세요.');
    assert.equal(count(), 1, '아무것도 저장되지 않았다');
    // 지금 질문의 열쇠를 함께 보내면 받는다
    const now = (await me.json('GET', '/api/app/interview')).body.step.key;
    assert.notEqual(now, first);
    assert.equal((await me.json('POST', '/api/app/interview', { answer: INTERVIEW_ANSWERS[1], step: now })).status, 200);
    assert.equal(count(), 2);
  } finally { await close(); }
});

test('[9차-B] base comparison is by meaning for the timetable and the keywords: day order, slot order, empty days and keyword order do not make a false 409 (a screen may rebuild the base from its form state)', async () => {
  const { me, meId, db, close } = await member();
  try {
    db.prepare('update users set availability=?, keywords=? where id=?').run(JSON.stringify({ sat: ['afternoon', 'evening'], sun: ['lunch'] }), JSON.stringify(['러닝', '카페', '영화']), meId);
    const put = (pattern, base) => me.json('PUT', '/api/app/me/availability', { pattern, base });
    const rebuilt = { sun: ['lunch'], sat: ['evening', 'afternoon'], mon: [], tue: [] }; // 요일 순서·슬롯 순서가 다르고 빈 요일이 있다
    const ok = await put({ sat: ['lunch'] }, rebuilt);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    // 빈 시간표는 빈 요일만 있는 모양과 같다
    assert.equal((await put({ fri: ['lunch'] }, { mon: [], sat: [] })).status, 409, '빈 시간표가 아니라서 다르다');
    assert.equal((await put({ fri: ['lunch'] }, { sat: ['lunch'], mon: [] })).status, 200);
    assert.equal((await put({ sun: ['lunch'] }, { fri: [], mon: [] })).status, 409, '저장된 것은 fri 시간이라 빈 시간표 기준값은 다르다');
    assert.equal((await put({ sun: ['lunch'] }, { fri: ['lunch'] })).status, 200);
    assert.equal((await put({ sun: ['dinner'] }, { sun: ['lunch'] })).status, 200, '보내는 시간표의 모르는 슬롯(dinner)은 버려져 저장은 된다');
    // 키워드는 같은 관심사면 순서와 관계없이 같다
    const kw = await me.json('PUT', '/api/app/me', { keywords: ['독서'], base: { keywords: ['영화', '러닝', '카페'] } });
    assert.equal(kw.status, 200, JSON.stringify(kw.body));
    const kw2 = await me.json('PUT', '/api/app/me', { keywords: ['영화'], base: { keywords: ['러닝'] } });
    assert.equal(kw2.status, 409);
  } finally { await close(); }
});

test('[9차-c] POST /interview after the last answer is saved and no draft exists: step=last key with the SAME answer is a resend (continues), with a DIFFERENT answer it is 409 interview_step_changed and nothing is written; no step keeps the old behaviour', async () => {
  const { me, meId, db, close } = await member({ finishInterview: false });
  try {
    for (const a of INTERVIEW_ANSWERS) assert.equal((await me.json('POST', '/api/app/interview', { answer: a })).status, 200);
    const last = INTERVIEW_ANSWERS.at(-1);
    const rows = () => db.prepare('select count(*) c from interview_messages where user_id=?').get(meId).c;
    const dropDraft = () => db.prepare("delete from interview_messages where user_id=? and step_key='draft'").run(meId);
    dropDraft(); // 초안 만들기가 실패했거나 되돌리기가 끼어든 상태: 모든 답은 저장됐고 초안이 없다
    assert.equal(db.prepare("select count(*) c from interview_messages where user_id=? and role='user'").get(meId).c, INTERVIEW_ANSWERS.length);
    const before = rows();
    const different = await me.json('POST', '/api/app/interview', { answer: '다른 사람이 좋아요', step: 'ideal' });
    assert.equal(different.status, 409);
    assert.equal(different.body.error, 'interview_step_changed');
    assert.equal(different.body.message, '이미 답한 질문이에요. 화면을 새로 고쳐 주세요.');
    assert.equal(rows(), before, '아무것도 쓰지 않았다');
    const stored = db.prepare("select content from interview_messages where user_id=? and role='user' and step_key='ideal'").get(meId).content;
    assert.equal(stored, last, '저장된 마지막 답은 그대로');
    // 같은 답을 다시 보낸 것은 이어 간다 (초안을 다시 만든다)
    const same = await me.json('POST', '/api/app/interview', { answer: last, step: 'ideal' });
    assert.equal(same.status, 200, JSON.stringify(same.body));
    assert.ok(db.prepare("select count(*) c from interview_messages where user_id=? and step_key='draft'").get(meId).c >= 1);
    assert.equal(db.prepare("select count(*) c from interview_messages where user_id=? and role='user' and step_key='ideal'").get(meId).c, 1, '답이 두 번 저장되지 않았다');
    // 보기 형식이 틀린 답도 같은 답이 아니다 (400 이 아니라 409)
    dropDraft();
    const garbage = await me.json('POST', '/api/app/interview', { answer: '', step: 'ideal' });
    assert.equal(garbage.status, 409);
    // step 이 없는 호출은 지금처럼 이어 간다
    assert.equal((await me.json('POST', '/api/app/interview', { answer: '아무 말' })).status, 200);
    assert.equal(db.prepare("select content from interview_messages where user_id=? and role='user' and step_key='ideal'").get(meId).content, last);
  } finally { await close(); }
});

test('[9차-c] a member who finished the interview but whose traits/values/lifestyle are stored empty ({}) gets no false 409: the base the screen read ({}) matches, and a full bundle saves', async () => {
  const { me, meId, db, close } = await member();
  try {
    db.prepare("update users set traits='{}', vals='{}', lifestyle='{}', pref='{}' where id=?").run(meId);
    const u = (await me.json('GET', '/api/app/me')).body.user;
    assert.deepEqual([u.traits, u.values, u.lifestyle, u.pref], [{}, {}, {}, {}]);
    assert.equal(u.interviewDone, true);
    const full = { traits: { ei: 'I', jp: 'P', ft: 'T', hs: 'H' }, values: { contact: 'rarely', date: 'calm' }, lifestyle: { drink: 'no', smoke: 'no' } };
    const ok = await me.json('PUT', '/api/app/me', { ...full, base: { traits: u.traits, values: u.values, lifestyle: u.lifestyle } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(JSON.parse(row(db, meId).traits), full.traits);
    // 이미 바뀐 뒤에 옛 기준값({})으로 보내면 그때는 정말 409
    const stale = await me.json('PUT', '/api/app/me', { traits: { ei: 'E', jp: 'J', ft: 'F', hs: 'S' }, base: { traits: {} } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'profile_changed');
  } finally { await close(); }
});
