import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../server/auth/password.js';
import { createSession, getSession, destroySession } from '../server/auth/sessions.js';
import { can, ROLES, permsOf } from '../server/auth/roles.js';
import { getSetting, setSetting, getAllSettings, DEFAULT_SETTINGS } from '../server/services/settings.js';
import { makeDb, FIXED_NOW } from './helpers.js';

test('scrypt hash verifies and rejects', async () => {
  const h = await hashPassword('바다2026!');
  assert.ok(h.startsWith('scrypt$'));
  assert.equal(await verifyPassword('바다2026!', h), true);
  assert.equal(await verifyPassword('wrong', h), false);
  assert.equal(await verifyPassword('x', 'garbage'), false);
});

test('role matrix matches the permission table', () => {
  assert.deepEqual(ROLES, ['owner', 'publisher', 'editor', 'moderator']);
  assert.equal(can('editor', 'content.edit'), true);
  assert.equal(can('editor', 'content.request'), true);
  assert.equal(can('editor', 'content.publish'), false);
  assert.equal(can('editor', 'posts.publish'), false);
  assert.equal(can('publisher', 'content.publish'), true);
  assert.equal(can('publisher', 'members.view'), true);
  assert.equal(can('publisher', 'members.manage'), false);
  assert.equal(can('publisher', 'backup.download'), true);
  assert.equal(can('publisher', 'backup.restore'), false);
  assert.equal(can('moderator', 'content.edit'), false);
  assert.equal(can('moderator', 'codes.view'), true);
  assert.equal(can('moderator', 'reports.manage'), true);
  assert.equal(can('owner', 'admins.manage'), true);
  assert.equal(can('owner', 'settings.manage'), true);
  for (const r of ROLES) assert.equal(can(r, 'stats.view'), true);
  assert.equal(can('nobody', 'stats.view'), false);
  assert.ok(permsOf('editor').includes('venues.edit'));
});

test('sessions expire and store only hashes', () => {
  const db = makeDb();
  db.prepare("insert into users(nickname, gender, birth_year, district, job_type, created_at) values ('t', 'M', 2000, '수영구', 'student', 0)").run();
  const { token } = createSession(db, 'user', 1, FIXED_NOW);
  assert.equal(db.prepare('select count(*) c from user_sessions where token_hash=?').get(token).c, 0);
  assert.equal(getSession(db, 'user', token, FIXED_NOW).subjectId, 1);
  assert.equal(getSession(db, 'user', token, FIXED_NOW + 8 * 864e5), null);
  assert.equal(getSession(db, 'user', 'nope', FIXED_NOW), null);
});

test('admin sessions carry csrf and can be destroyed', () => {
  const db = makeDb();
  db.prepare("insert into admins(username, display_name, password_hash, role, created_at) values ('o','o','x','owner',0)").run();
  const { token, csrf } = createSession(db, 'admin', 1, FIXED_NOW);
  assert.ok(csrf && csrf.length >= 32);
  assert.equal(getSession(db, 'admin', token, FIXED_NOW).csrf, csrf);
  assert.equal(getSession(db, 'admin', token, FIXED_NOW + 13 * 3600e3), null); // 12시간 만료
  destroySession(db, 'admin', token);
  assert.equal(getSession(db, 'admin', token, FIXED_NOW), null);
});

test('settings defaults and overrides', () => {
  const db = makeDb();
  assert.equal(getSetting(db, 'interest_daily_limit'), 3);
  assert.equal(getSetting(db, 'verify_mode'), 'demo');
  setSetting(db, 'demo_accept_rate', 0.8);
  assert.equal(getSetting(db, 'demo_accept_rate'), 0.8);
  assert.deepEqual(Object.keys(getAllSettings(db)).sort(), Object.keys(DEFAULT_SETTINGS).sort());
});
