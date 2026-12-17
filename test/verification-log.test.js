// 서버 로그에는 인증번호와 이메일 전체가 남지 않는다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestCode, maskEmail } from '../server/services/verification.js';
import { setSetting } from '../server/services/settings.js';
import { seeded, FIXED_NOW } from './helpers.js';

async function captureLogs(fn) {
  const lines = [];
  const original = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  for (const k of Object.keys(original)) console[k] = (...a) => { lines.push(a.map(String).join(' ')); };
  try { await fn(); } finally { Object.assign(console, original); }
  return lines.join('\n');
}

for (const mode of ['demo', 'admin']) {
  test(`verification log (${mode} mode) hides the code and masks the email address`, async () => {
    const db = await seeded();
    setSetting(db, 'verify_mode', mode);
    let phoneCode;
    let emailCode;
    const log = await captureLogs(() => {
      phoneCode = requestCode(db, { target: '01066664444', purpose: 'phone' }, FIXED_NOW).demoCode;
      emailCode = requestCode(db, { target: 'student.name@example.com', purpose: 'email' }, FIXED_NOW).demoCode;
      requestCode(db, { target: 'ab@example.org', purpose: 'email' }, FIXED_NOW);
    });
    assert.ok(log.includes('[인증]'), 'the log line is gone');
    assert.ok(!log.includes('student.name'), log);
    assert.ok(!log.includes('student.name@example.com'), log);
    assert.ok(log.includes('st***@example.com'), log);
    assert.ok(log.includes('a***@example.org'), log);
    assert.ok(!log.includes('01066664444') && !log.includes('0106666'), log);
    // 코드는 어떤 방식에서도 로그에 없다 (데모 방식은 응답으로만 준다)
    assert.equal(/\d{6}/.test(log), false, `a 6 digit number is in the log: ${log}`);
    if (mode === 'demo') for (const c of [phoneCode, emailCode]) assert.match(c, /^\d{6}$/);
  });
}

test('maskEmail keeps 2 letters (1 if the name is 2 letters or fewer) plus *** and the whole domain', () => {
  assert.equal(maskEmail('student.name@example.com'), 'st***@example.com');
  assert.equal(maskEmail('abc@example.net'), 'ab***@example.net');
  assert.equal(maskEmail('ab@example.net'), 'a***@example.net');
  assert.equal(maskEmail('a@example.net'), 'a***@example.net');
});
