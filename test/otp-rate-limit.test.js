// 인증번호 요청·회원 로그인 횟수 제한: 같은 번호의 반복, 같은 IP 의 폭주, 틀린 비밀번호의 동시 요청을 막고, 다른 번호·다른 IP 의 정상 가입은 막지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, signupViaHttp, FIXED_NOW } from './helpers.js';

const MIN = 60 * 1000;
const WRONG_PASSWORD = 'wrong-pass-1';                              // 가입 때 쓰는 'pass1234!' 와 다른 값
const phone = (i) => `010${String(i).padStart(4, '0')}4444`;        // 서로 다른 유효한 가짜 번호 (끝 네 자리 4444)
const ask = (c, target, headers) => c.raw('POST', '/api/auth/request-code', { body: { target, purpose: 'phone' }, headers });
const verify = (c, target, code) => c.json('POST', '/api/auth/verify-code', { target, purpose: 'phone', code });

test('rate limiter counts inside the window only and prunes old keys', async () => {
  const { createRateLimiter } = await import('../server/lib/rate-limit.js');
  const l = createRateLimiter({ windowMs: 10 * MIN, max: 3 });
  assert.equal(l.hit('a', 0), 1);
  assert.equal(l.hit('a', 1000), 2);
  assert.equal(l.count('a', 2000), 2);
  assert.equal(l.count('a', 10 * MIN + 500), 1);      // 0 은 창 밖, 1000 은 아직 안
  assert.equal(l.count('a', 10 * MIN + 1001), 0);
  l.reset('a');
  assert.equal(l.count('a', 2000), 0);
  for (let i = 0; i < 6000; i++) l.hit(`k${i}`, 0);
  l.hit('late', 11 * MIN);                             // 정리는 hit 때 일어난다
  assert.ok(l.size() < 100);
});

test('different numbers from one IP are not blocked (shared campus network)', async () => {
  const { client, close } = await startApp({ now: () => FIXED_NOW });
  try {
    const c = client();
    for (let i = 0; i < 20; i++) assert.equal((await ask(c, phone(i))).status, 200);
  } finally { await close(); }
});

test('4th code request for one number in 10 minutes is 429; formatting does not help; the window reopens', async () => {
  let t = FIXED_NOW;
  const { client, close } = await startApp({ now: () => t });
  try {
    const c = client();
    for (let i = 0; i < 3; i++) assert.equal((await ask(c, '01055554444')).status, 200);
    const blocked = await ask(c, '010-5555-4444');
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).error, 'too_many_requests');
    assert.equal((await ask(c, '01066664444')).status, 200);        // 다른 번호는 그대로
    t += 10 * MIN + 1;
    assert.equal((await ask(c, '01055554444')).status, 200);
  } finally { await close(); }
});

test('asking for a new code does not reset the guess limit: at most 15 wrong guesses per number per 10 minutes', async () => {
  const { client, close } = await startApp({ now: () => FIXED_NOW });
  try {
    const c = client();
    let wrong = 0;
    for (let round = 0; round < 3; round++) {
      const { demoCode } = await (await ask(c, '01055554444')).json();
      const bad = demoCode === '000000' ? '000001' : '000000';
      for (let i = 0; i < 5; i++) { assert.equal((await verify(c, '01055554444', bad)).status, 400); wrong++; }
      assert.equal((await verify(c, '01055554444', bad)).status, 429);   // 코드 하나당 5번 (지금도 되는 규칙)
    }
    assert.equal(wrong, 15);
    assert.equal((await ask(c, '01055554444')).status, 429);             // 네 번째 요청이 막혀 더는 추측할 수 없다
  } finally { await close(); }
});

test('one IP is capped at 120 code requests per 10 minutes; another IP is not affected', async () => {
  process.env.TRUST_PROXY = '1';
  const { client, close } = await startApp({ now: () => FIXED_NOW });
  try {
    const c = client();
    const from = (ip) => ({ 'x-forwarded-for': ip });
    for (let i = 0; i < 120; i++) assert.equal((await ask(c, phone(i), from('203.0.113.7'))).status, 200);
    assert.equal((await ask(c, phone(500), from('203.0.113.7'))).status, 429);
    assert.equal((await ask(c, phone(500), from('203.0.113.8'))).status, 200);
  } finally { delete process.env.TRUST_PROXY; await close(); }
});

test('member login: 10 wrong passwords block that number for 10 minutes; success clears the count', async () => {
  let t = FIXED_NOW;
  const { client, close } = await startApp({ now: () => t });
  try {
    await signupViaHttp(client(), { phone: '01055554444', finishInterview: false });
    await signupViaHttp(client(), { phone: '01077774444', nickname: '시험회원둘', finishInterview: false });
    const login = (p, password) => client().json('POST', '/api/auth/login', { phone: p, password });
    for (let i = 0; i < 9; i++) assert.equal((await login('01055554444', WRONG_PASSWORD)).status, 401);
    assert.equal((await login('01055554444', 'pass1234!')).status, 200);          // 성공 → 실패 횟수 0
    for (let i = 0; i < 10; i++) assert.equal((await login('01055554444', WRONG_PASSWORD)).status, 401);
    const blocked = await login('01055554444', 'pass1234!');                        // 맞는 비밀번호도 막힌다
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, 'too_many_requests');
    assert.equal((await login('01077774444', 'pass1234!')).status, 200);            // 다른 번호는 그대로
    t += 10 * MIN + 1;
    assert.equal((await login('01055554444', 'pass1234!')).status, 200);
  } finally { await close(); }
});

test('member login: 30 simultaneous wrong passwords let exactly 10 through (the attempt is counted before the slow password check)', async () => {
  const { client, close } = await startApp({ now: () => FIXED_NOW });
  try {
    await signupViaHttp(client(), { phone: '01055554444', finishInterview: false });
    const results = await Promise.all(Array.from({ length: 30 }, () =>
      client().json('POST', '/api/auth/login', { phone: '01055554444', password: WRONG_PASSWORD })));
    assert.equal(results.filter((r) => r.status === 401).length, 10);
    assert.equal(results.filter((r) => r.status === 429).length, 20);
  } finally { await close(); }
});

test('normal sign-ups from one IP still pass', async () => {
  const { client, close } = await startApp({ now: () => FIXED_NOW });
  try {
    for (let i = 0; i < 3; i++) {
      const s = await signupViaHttp(client(), { phone: phone(i), nickname: `심사자${i}`, finishInterview: false });
      assert.equal(s.status, 201);
    }
  } finally { await close(); }
});
