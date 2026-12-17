import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeDb } from './helpers.js';
import { tx, j, pj } from '../server/db.js';

test('migrate creates all tables', () => {
  const db = makeDb();
  const names = db.prepare("select name from sqlite_master where type='table'").all().map((r) => r.name);
  for (const t of [
    'users', 'verifications', 'user_sessions', 'interview_messages', 'pref_weights', 'learning_events',
    'daily_picks', 'decisions', 'matches', 'messages', 'appointments', 'feedback', 'reports', 'blocks',
    'venues', 'inquiries', 'app_settings', 'admins', 'admin_sessions', 'audit_log', 'content_draft',
    'content_versions', 'site_state', 'posts', 'post_revisions', 'media', 'demo_queue', 'connections', 'connection_payments',
  ]) assert.ok(names.includes(t), t);
  assert.equal(db.prepare('pragma user_version').get().user_version, 2);
});

test('tx rolls back on error', () => {
  const db = makeDb();
  assert.throws(() => tx(db, () => {
    db.prepare("insert into site_state(key, value) values ('a', '1')").run();
    throw new Error('boom');
  }));
  assert.equal(db.prepare('select count(*) c from site_state').get().c, 0);
});

test('json helpers', () => {
  assert.equal(j({ a: 1 }), '{"a":1}');
  assert.deepEqual(pj('{"a":1}', null), { a: 1 });
  assert.equal(pj('not json', 'fb'), 'fb');
  assert.equal(pj(null, 'fb'), 'fb');
});
