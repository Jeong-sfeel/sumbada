// [8b-S6] [마이페이지] 에서 추천 조건 고치기: PUT /api/app/me 가 traits·values·lifestyle·pref 네 묶음을 선택으로 더 받는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, signupViaHttp, saveProfileHttp, FIXED_NOW } from './helpers.js';
import { setSetting } from '../server/services/settings.js';
import { rankCandidates } from '../server/services/recommend.js';

const GOOD = {
  traits: { ei: 'I', jp: 'P', ft: 'T', hs: 'H' },
  values: { contact: 'rarely', date: 'calm' },
  lifestyle: { drink: 'no', smoke: 'yes' },
  pref: { ageMin: 20, ageMax: 28 },
};

async function member(opts = {}, signup = {}) {
  const made = await startApp({ now: () => FIXED_NOW, ...opts });
  const me = made.client();
  await signupViaHttp(me, signup);
  const got = (await me.json('GET', '/api/app/me')).body;
  return { ...made, me, meId: got.user.id, first: got };
}
const row = (db, id) => db.prepare('select * from users where id=?').get(id);

test('[8b-S6] GET /me tells the screen the age range a member may choose (prefAgeRange = ages that can sign up, from the birth year settings)', async () => {
  const { me, db, close, first } = await member();
  try {
    assert.deepEqual(first.prefAgeRange, [19, 30]); // 2026 - 2007 = 19, 2026 - 1996 = 30 (기본 설정, 시험의 시계는 2026-11-20)
    setSetting(db, 'birth_year_min', 1990);
    setSetting(db, 'birth_year_max', 2008);
    assert.deepEqual((await me.json('GET', '/api/app/me')).body.prefAgeRange, [18, 36]);
  } finally { await close(); }
});

test('[8b-S6] each bundle saves its values, a request can carry several bundles, other columns stay as they were, and the answer is the member\'s own view', async () => {
  const { me, meId, db, close } = await member();
  try {
    const before = row(db, meId);
    const r = await saveProfileHttp(me, GOOD);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.user.traits, GOOD.traits);
    assert.deepEqual(r.body.user.values, GOOD.values);
    assert.deepEqual(r.body.user.lifestyle, GOOD.lifestyle);
    assert.deepEqual(r.body.user.pref, GOOD.pref);
    const after = row(db, meId);
    assert.deepEqual(JSON.parse(after.traits), GOOD.traits);
    assert.deepEqual(JSON.parse(after.vals), GOOD.values);
    assert.deepEqual(JSON.parse(after.lifestyle), GOOD.lifestyle);
    assert.deepEqual(JSON.parse(after.pref), GOOD.pref);
    for (const k of ['nickname', 'intro', 'ideal_type', 'keywords', 'district', 'availability', 'interview_done']) assert.equal(after[k], before[k], k);
    // 한 묶음만 보내면 그 묶음만 바뀐다
    const only = await saveProfileHttp(me, { lifestyle: { drink: 'often', smoke: 'no' } });
    assert.equal(only.status, 200);
    assert.deepEqual(JSON.parse(row(db, meId).lifestyle), { drink: 'often', smoke: 'no' });
    assert.deepEqual(JSON.parse(row(db, meId).traits), GOOD.traits);
    // 지금 받는 칸(별명·소개 등)은 그대로 함께 쓸 수 있다
    const mixed = await saveProfileHttp(me, { nickname: '바뀐별명', pref: { ageMin: 21, ageMax: 21 } });
    assert.equal(mixed.status, 200);
    assert.equal(row(db, meId).nickname, '바뀐별명');
    assert.deepEqual(JSON.parse(row(db, meId).pref), { ageMin: 21, ageMax: 21 });
  } finally { await close(); }
});

test('[8b-S6] a bundle with a missing field, a wrong value, an extra field or a wrong type is 400 invalid_<bundle> with a plain sentence; nothing is saved (also not the other, valid bundle in the same request)', async () => {
  const { me, meId, db, close } = await member();
  try {
    const before = JSON.stringify(row(db, meId));
    const cases = {
      traits: [{ ei: 'I', jp: 'P', ft: 'T' }, { ei: 'X', jp: 'P', ft: 'T', hs: 'H' }, { ei: 'I', jp: 'P', ft: 'T', hs: 'H', extra: 1 }, 'IPTH', null, ['I', 'P', 'T', 'H'], { ei: 'E', jp: 'J', ft: 'F', hs: 'toString' }],
      values: [{ contact: 'often' }, { contact: 'often', date: 'nope' }, { contact: 'often', date: 'calm', x: 1 }, 1, null, { contact: 'constructor', date: 'calm' }],
      lifestyle: [{ drink: 'no' }, { drink: 'no', smoke: 'maybe' }, { drink: 'no', smoke: 'no', x: 1 }, 'no', null, { drink: 'often', smoke: 1 }],
      pref: [{ ageMin: 20 }, { ageMin: '20', ageMax: 25 }, { ageMin: 20.5, ageMax: 25 }, { ageMin: 20, ageMax: 25, x: 1 }, 20, null, { ageMin: null, ageMax: 25 }, { ageMin: NaN, ageMax: 25 }, [20, 25]],
    };
    for (const [bundle, list] of Object.entries(cases)) {
      for (const bad of list) {
        const r = await saveProfileHttp(me, { nickname: '같이보낸별명', [bundle]: bad, ...(bundle === 'traits' ? { pref: GOOD.pref } : { traits: GOOD.traits }) });
        assert.equal(r.status, 400, `${bundle} ${JSON.stringify(bad)}`);
        assert.equal(r.body.error, `invalid_${bundle}`, `${bundle} ${JSON.stringify(bad)}`);
        assert.ok(/[가-힣]/.test(r.body.message) && !/invalid_|undefined/.test(r.body.message), r.body.message);
      }
    }
    assert.equal(JSON.stringify(row(db, meId)), before, 'nothing changed');
  } finally { await close(); }
});

test('[8b-S6] age range: both ends inside the range that can sign up (19..30 here), whole numbers, min <= max; the edges pass, one outside fails', async () => {
  const { me, meId, db, close } = await member();
  try {
    const put = (ageMin, ageMax) => saveProfileHttp(me, { pref: { ageMin, ageMax } });
    for (const [a, b] of [[19, 30], [19, 19], [30, 30], [25, 26]]) {
      const r = await put(a, b);
      assert.equal(r.status, 200, `${a}-${b}`);
      assert.deepEqual(JSON.parse(row(db, meId).pref), { ageMin: a, ageMax: b });
    }
    for (const [a, b] of [[18, 30], [19, 31], [18, 31], [31, 31], [0, 5], [26, 25], [-1, 25], [25, 1e9]]) {
      const r = await put(a, b);
      assert.equal(r.status, 400, `${a}-${b}`);
      assert.equal(r.body.error, 'invalid_pref');
    }
    assert.deepEqual(JSON.parse(row(db, meId).pref), { ageMin: 25, ageMax: 26 });
    assert.ok((await put(0, 5)).body.message.includes('19') && (await put(0, 5)).body.message.includes('30'), 'the message names the range');
  } finally { await close(); }
});

test('[8b-S6] before the interview is finished, any of the four bundles is 409 interview_required (the last interview save would overwrite it); other fields still save', async () => {
  const { me, meId, db, close } = await member({}, { finishInterview: false });
  try {
    for (const [k, v] of Object.entries(GOOD)) {
      const r = await saveProfileHttp(me, { [k]: v });
      assert.equal(r.status, 409, k);
      assert.equal(r.body.error, 'interview_required');
      assert.equal(r.body.message, '인터뷰를 마친 뒤에 고칠 수 있어요.');
    }
    assert.equal(row(db, meId).interview_done, 0);
    const ok = await saveProfileHttp(me, { intro: '소개만 고쳐요' });
    assert.equal(ok.status, 200);
    assert.equal(row(db, meId).intro, '소개만 고쳐요');
  } finally { await close(); }
});

test('[8b-S6] changing the age range changes the candidate scores right away (a candidate outside the range scores lower), the learning weights stay, and today\'s pick that was already chosen does not change', async () => {
  const { me, meId, db, close } = await member();
  try {
    assert.equal((await saveProfileHttp(me, { pref: { ageMin: 19, ageMax: 30 } })).status, 200);
    const today = (await me.json('GET', '/api/app/today')).body;
    assert.ok(today.pick, 'there is a pick for today');
    const weightsBefore = JSON.stringify(db.prepare('select * from pref_weights where user_id=?').all(meId));
    const rankedBefore = rankCandidates(db, meId, {}, FIXED_NOW);
    const target = rankedBefore.find((x) => x.candidate.id !== today.pick.candidate.id && FIXED_NOW && (2026 - x.candidate.birth_year) >= 24);
    assert.ok(target, 'a candidate aged 24 or more exists in the seed');
    const viaApiBefore = (await me.json('GET', '/api/app/candidates')).body.items.find((x) => x.candidate.id === target.candidate.id);
    assert.equal(viaApiBefore.score, target.score);
    assert.equal((await saveProfileHttp(me, { pref: { ageMin: 19, ageMax: 20 } })).status, 200);
    const after = rankCandidates(db, meId, {}, FIXED_NOW).find((x) => x.candidate.id === target.candidate.id);
    assert.ok(after.score < target.score, `score must go down: ${target.score} -> ${after.score}`);
    const viaApiAfter = (await me.json('GET', '/api/app/candidates')).body.items.find((x) => x.candidate.id === target.candidate.id);
    assert.equal(viaApiAfter.score, after.score, 'the candidate list API shows the new score');
    // 이미 뽑힌 오늘의 추천은 그대로 (하루 1명 규칙)
    const todayAfter = (await me.json('GET', '/api/app/today')).body;
    assert.equal(todayAfter.pick.candidate.id, today.pick.candidate.id);
    assert.equal(todayAfter.pick.score, today.pick.score);
    // 학습 가중치는 건드리지 않는다
    assert.equal(JSON.stringify(db.prepare('select * from pref_weights where user_id=?').all(meId)), weightsBefore);
  } finally { await close(); }
});

// 인터뷰가 저장하는 선호 나이는 '내 나이 ± n' 이라 가입할 수 있는 나이 범위 밖일 수 있다 (19~30 에서 ±5 는 24·25살만, ±3 은 22~27살만 범위 안).
// 그런 회원이 지금의 값을 그대로 다시 보내면 400 이다. 그래서 화면은 바뀐 묶음만 보내야 한다 (이 시험이 그 사실을 고정한다).
test('[8b-S6] a member whose interview saved an age range outside the sign-up range: changing only traits works, sending that same pref back is 400 invalid_pref', async () => {
  const { me, meId, db, close } = await member();
  try {
    db.prepare('update users set pref=? where id=?').run(JSON.stringify({ ageMin: 14, ageMax: 24 }), meId);
    const stored = (await me.json('GET', '/api/app/me')).body;
    assert.deepEqual(stored.user.pref, { ageMin: 14, ageMax: 24 });
    assert.ok(stored.prefAgeRange[0] > 14, '저장된 값이 허용 범위 밖');
    const only = await saveProfileHttp(me, { traits: GOOD.traits });
    assert.equal(only.status, 200, JSON.stringify(only.body));
    assert.deepEqual(JSON.parse(row(db, meId).pref), { ageMin: 14, ageMax: 24 }, 'pref 는 건드리지 않음');
    const back = await saveProfileHttp(me, { pref: stored.user.pref });
    assert.equal(back.status, 400);
    assert.equal(back.body.error, 'invalid_pref');
  } finally { await close(); }
});
