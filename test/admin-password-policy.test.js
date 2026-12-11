import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ADMIN_PASSWORD_ENV, MIN_ADMIN_PASSWORD_LENGTH, REJECTED_ADMIN_PASSWORD_HASHES,
  isRejectedAdminPassword, adminPasswordProblem, AdminPasswordError, resolveAdminPasswords,
} from '../server/auth/admin-password-policy.js';
import { applyEnvFile } from '../server/config.js';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const pw = () => `Tp-${randomBytes(12).toString('hex')}`;
const envFile = (text) => { const f = join(mkdtempSync(join(tmpdir(), 'sumbada-env-')), '.env'); writeFileSync(f, text, 'utf8'); return f; };

test('one environment variable per admin account', () => {
  assert.deepEqual(ADMIN_PASSWORD_ENV, { owner: 'ADMIN_OWNER_PASSWORD', publisher: 'ADMIN_PUBLISHER_PASSWORD', editor: 'ADMIN_EDITOR_PASSWORD', moderator: 'ADMIN_MODERATOR_PASSWORD' });
});

test('reject list: four distinct sha256 digests', () => {
  assert.equal(REJECTED_ADMIN_PASSWORD_HASHES.length, 4);
  assert.ok(REJECTED_ADMIN_PASSWORD_HASHES.every((h) => /^[0-9a-f]{64}$/.test(h)));
  assert.equal(new Set(REJECTED_ADMIN_PASSWORD_HASHES).size, 4);
});

test('isRejectedAdminPassword compares sha256 digests', () => {
  assert.equal(isRejectedAdminPassword('abc', [sha256('abc')]), true);
  assert.equal(isRejectedAdminPassword('abd', [sha256('abc')]), false);
  assert.equal(isRejectedAdminPassword('abc', []), false);
});

test('adminPasswordProblem', () => {
  assert.equal(MIN_ADMIN_PASSWORD_LENGTH, 10);
  for (const bad of [undefined, null, 42, '', '          ']) assert.equal(adminPasswordProblem(bad), 'missing');
  assert.equal(adminPasswordProblem('a'.repeat(9)), 'too_short');
  assert.equal(adminPasswordProblem('a'.repeat(10)), null);
  assert.equal(adminPasswordProblem('abcdefghij\r'), 'bad_chars');
  assert.equal(adminPasswordProblem('\uFEFFabcdefghij'), 'bad_chars');
  assert.equal(adminPasswordProblem('abcdefghij#x'), 'bad_chars');   // 따옴표 없는 .env 값은 # 에서 잘린다 — 잘리기 전에 거른다
  const p = pw();
  assert.equal(adminPasswordProblem(p, [sha256(p)]), 'rejected');
  assert.equal(adminPasswordProblem(p, []), null);
});

test('resolveAdminPasswords returns the values or throws AdminPasswordError', () => {
  const users = ['owner', 'editor'];
  const ok = { owner: pw(), editor: pw() };
  assert.deepEqual(resolveAdminPasswords(ok, users), ok);
  assert.throws(() => resolveAdminPasswords({ owner: ok.owner }, users), (e) => e instanceof AdminPasswordError
    && JSON.stringify(e.problems) === JSON.stringify([{ username: 'editor', env: 'ADMIN_EDITOR_PASSWORD', reason: 'missing' }]));
  assert.throws(() => resolveAdminPasswords(undefined, users), (e) => e instanceof AdminPasswordError && e.problems.length === 2);
});

test('applyEnvFile reads .env files written on Windows', () => {
  const v = pw();
  const cases = {
    'CRLF line ends': `ADMIN_OWNER_PASSWORD=${v}\r\nOTHER=1\r\n`,
    'UTF-8 BOM first': `\uFEFFADMIN_OWNER_PASSWORD=${v}\nOTHER=1\n`,
    'BOM and CRLF': `\uFEFFADMIN_OWNER_PASSWORD=${v}\r\nOTHER=1\r\n`,
    'double quotes': `ADMIN_OWNER_PASSWORD="${v}"\r\nOTHER=1\r\n`,
    'trailing spaces': `ADMIN_OWNER_PASSWORD=${v}   \nOTHER=1\n`,
  };
  for (const [name, text] of Object.entries(cases)) {
    const env = {};
    const set = applyEnvFile(envFile(text), env);
    assert.equal(env.ADMIN_OWNER_PASSWORD, v, name);
    assert.equal(env.OTHER, '1', name);
    assert.deepEqual([...set].sort(), ['ADMIN_OWNER_PASSWORD', 'OTHER'], name);
  }
  const spaced = {};
  applyEnvFile(envFile('ADMIN_OWNER_PASSWORD="two words 12345"\n'), spaced);
  assert.equal(spaced.ADMIN_OWNER_PASSWORD, 'two words 12345');
});

test('applyEnvFile never overrides a variable that is already set', () => {
  const env = { ADMIN_OWNER_PASSWORD: 'from-the-shell' };
  assert.deepEqual(applyEnvFile(envFile(`ADMIN_OWNER_PASSWORD=${pw()}\nOTHER=2\n`), env), ['OTHER']);
  assert.equal(env.ADMIN_OWNER_PASSWORD, 'from-the-shell');
});

test('applyEnvFile: a blank value followed by spaces does not swallow the next line', () => {   // Node 의 parseEnv 는 'NAME=   ' 다음 줄을 그 값으로 삼킨다
  const v = pw();
  for (const blank of ['   ', '\t', ' \t ']) {
    const env = {};
    applyEnvFile(envFile(`ADMIN_EDITOR_PASSWORD=${blank}\r\nADMIN_OWNER_PASSWORD=${v}\r\n`), env);
    assert.equal(env.ADMIN_EDITOR_PASSWORD, '', JSON.stringify(blank));
    assert.equal(env.ADMIN_OWNER_PASSWORD, v, JSON.stringify(blank));
  }
});

test('.env.example: the four password lines are blank and no line swallowed another', () => {
  const env = {};
  applyEnvFile(join(import.meta.dirname, '..', '.env.example'), env);
  for (const name of Object.values(ADMIN_PASSWORD_ENV)) assert.equal(env[name], '', name);
  for (const [k, v] of Object.entries(env)) assert.doesNotMatch(v, /^[A-Za-z_][A-Za-z0-9_]*=/, k);
});

test('applyEnvFile: a # in an unquoted admin password is kept whole so it is refused, never silently cut', () => {
  const env = {};
  applyEnvFile(envFile('ADMIN_OWNER_PASSWORD=abcdefghij#tail\r\nOTHER=1\r\n'), env);
  assert.equal(env.ADMIN_OWNER_PASSWORD, 'abcdefghij#tail');
  assert.equal(env.OTHER, '1');
  assert.equal(adminPasswordProblem(env.ADMIN_OWNER_PASSWORD), 'bad_chars');
});

test('config.js reads a Windows-written .env when it starts (BOM + CRLF), checked in a fresh process', () => {   // applyEnvFile 만 시험하면 config.js 가 그것을 쓰는지는 모른다
  const tmp = mkdtempSync(join(tmpdir(), 'sumbada-cfg-'));
  const root = join(import.meta.dirname, '..');
  mkdirSync(join(tmp, 'server', 'auth'), { recursive: true });
  for (const f of ['server/config.js', 'server/auth/admin-password-policy.js']) copyFileSync(join(root, f), join(tmp, f));
  writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
  const v = { owner: pw(), publisher: pw(), editor: pw(), moderator: pw() };
  writeFileSync(join(tmp, '.env'), `\uFEFFADMIN_OWNER_PASSWORD=${v.owner}\r\nADMIN_PUBLISHER_PASSWORD=${v.publisher}\r\nADMIN_EDITOR_PASSWORD=${v.editor}\r\nADMIN_MODERATOR_PASSWORD=${v.moderator}\r\nSUMBADA_PROBE=1\r\n`);
  writeFileSync(join(tmp, 'probe.mjs'), "import { loadConfig } from './server/config.js';\nconsole.log(JSON.stringify({ pw: loadConfig().adminPasswords, probe: process.env.SUMBADA_PROBE }));\n");
  const env = { ...process.env };
  for (const n of [...Object.values(ADMIN_PASSWORD_ENV), 'SUMBADA_PROBE']) delete env[n];
  const r = spawnSync(process.execPath, ['probe.mjs'], { cwd: tmp, env, encoding: 'utf8', timeout: 15000 });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { pw: v, probe: '1' });
});
