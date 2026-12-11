import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeDb, startApp } from './helpers.js';
import { seedIfEmpty } from '../server/seed/index.js';
import * as config from '../server/config.js';

const USERS = ['owner', 'publisher', 'editor', 'moderator'];
const ENV_NAMES = USERS.map((u) => `ADMIN_${u.toUpperCase()}_PASSWORD`);
const fresh = () => Object.fromEntries(USERS.map((u) => [u, `Tp-${randomBytes(12).toString('hex')}`]));
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const count = (db, table) => db.prepare(`select count(*) c from ${table}`).get().c;
// 오류 메시지에 이 환경변수 이름들이 모두 있고, 값(있으면)은 없어야 한다
const mentions = (names, value) => (e) => names.every((n) => e.message.includes(n)) && !(value && e.message.includes(value));

test('no passwords in env: seeding refuses and writes nothing', async () => {
  const db = makeDb();
  await assert.rejects(seedIfEmpty(db, {}), mentions(ENV_NAMES));
  assert.equal(count(db, 'admins'), 0);
  assert.equal(count(db, 'users'), 0);
});

test('partial passwords: only the missing variables are named', async () => {
  const p = fresh(); delete p.publisher; delete p.moderator;
  await assert.rejects(seedIfEmpty(makeDb(), { adminPasswords: p }), (e) => mentions(['ADMIN_PUBLISHER_PASSWORD', 'ADMIN_MODERATOR_PASSWORD'])(e)
    && !e.message.includes('ADMIN_OWNER_PASSWORD') && !e.message.includes('ADMIN_EDITOR_PASSWORD'));
});

test('too short: refuses and never prints the value', async () => {
  const p = { ...fresh(), owner: 'Ab1-short' }; // 9자
  await assert.rejects(seedIfEmpty(makeDb(), { adminPasswords: p }), mentions(['ADMIN_OWNER_PASSWORD'], p.owner));
});

test('on the reject list: refuses and never prints the value', async () => {
  const p = fresh();
  await assert.rejects(seedIfEmpty(makeDb(), { adminPasswords: p, rejectedPasswordHashes: [sha256(p.editor)] }),
    mentions(['ADMIN_EDITOR_PASSWORD'], p.editor));
});

test('valid passwords: seeds the four admins and only those passwords log in', async () => {
  const p = fresh();
  const { client, db, close } = await startApp({ adminPasswords: p });
  try {
    assert.deepEqual(db.prepare('select username from admins').all().map((r) => r.username).sort(), [...USERS].sort());
    const login = (username, password) => client().json('POST', '/api/admin/auth/login', { username, password });
    assert.equal((await login('owner', p.owner)).status, 200);
    assert.equal((await login('owner', p.editor)).status, 401);
    assert.equal((await login('owner', `${p.owner}x`)).status, 401);
  } finally { await close(); }
});

test('restart on an already seeded database needs no passwords', async () => {
  const db = makeDb();
  assert.equal((await seedIfEmpty(db, { adminPasswords: fresh() })).seeded, true);
  assert.deepEqual(await seedIfEmpty(db, {}), { seeded: false });
});

test('config has no built-in admin passwords', () => {
  assert.equal('DEFAULT_ADMIN_PASSWORDS' in config, false);
  // 값을 출력하지 않는 꼴로 비교한다 (잘못된 방향으로 실패해도 옛 값이 시험 출력에 찍히지 않게)
  const empty = config.loadConfig({}).adminPasswords;
  assert.deepEqual(Object.keys(empty).sort(), ['editor', 'moderator', 'owner', 'publisher']);
  assert.ok(Object.values(empty).every((v) => v === ''), 'adminPasswords must be empty without env');
  const p = fresh();
  assert.equal(config.loadConfig({ ADMIN_OWNER_PASSWORD: p.owner }).adminPasswords.owner, p.owner);
});

test('server process without passwords exits 1 and names the variables', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'sumbada-pw-'));
  const r = spawnSync(process.execPath, ['server/index.js'], {
    cwd: join(import.meta.dirname, '..'), encoding: 'utf8', timeout: 15000,
    env: { ...process.env, PORT: '0', DATA_DIR: join(tmp, 'data'), UPLOADS_DIR: join(tmp, 'uploads'), BACKUPS_DIR: join(tmp, 'backups'),
      ADMIN_OWNER_PASSWORD: '', ADMIN_PUBLISHER_PASSWORD: '', ADMIN_EDITOR_PASSWORD: '', ADMIN_MODERATOR_PASSWORD: '' }, // 빈 값이 .env 보다 우선한다
  });
  assert.equal(r.status, 1);
  assert.ok(ENV_NAMES.every((n) => r.stderr.includes(n)));
});
