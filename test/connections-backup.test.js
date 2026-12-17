// 연결 요금 표 둘(connections·connection_payments)의 백업·되돌리기, 그리고 되돌리기에서도 지키는 규칙 "요금이 꺼져 있으면 연결 전인 줄이 없다"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildBackup, restoreBackup } from '../server/services/backup.js';
import { createMatch, findMatch } from '../server/services/matching.js';
import { getSetting, setSetting } from '../server/services/settings.js';
import { connectionView, pressConnect } from '../server/services/connections.js';
import { getDraft, saveDraft } from '../server/services/cms.js';
import { seeded, makeUser, enableFee, FIXED_NOW, failOnceOnQuery, startApp, adminLogin } from './helpers.js';

const T0 = FIXED_NOW;
const DAY = 86400000;
const F = { gender: 'F', seeking: 'M' };
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'sumbada-conn-bk-'));
  for (const sub of ['uploads/media', 'uploads/profile', 'backups']) mkdirSync(join(d, sub), { recursive: true });
  return { uploadsDir: join(d, 'uploads'), backupsDir: join(d, 'backups') };
};
const rows = (db, table) => db.prepare(`select * from ${table} order by rowid`).all().map((r) => ({ ...r }));
const count = (db, table) => db.prepare(`select count(*) c from ${table}`).get().c;
const press = (db, m, userId, now) => {
  const v = connectionView(db, m, userId, now);
  return pressConnect(db, m, userId, { status: v.status, pressed: v.pressed, quote: v.quote }, now);
};
const statusOf = (db, matchId) => db.prepare('select status from connections where match_id=?').get(matchId)?.status;
const heroTitle = (db) => getDraft(db).doc.sections.find((s) => s.type === 'hero').data.title;

/** 요금을 켠 DB 에 세 가지 줄을 만든다: 연결됨(장부 2줄), 기다림(a 가 누름), 닫힘. now 기준으로 기다림 줄은 아직 열려 있다. */
function threeRows(db, now) {
  const a = makeUser(db); const b = makeUser(db, F); const c = makeUser(db, F); const d = makeUser(db, F);
  const connected = createMatch(db, a, b, now);
  press(db, findMatch(db, a, b), a, now); press(db, findMatch(db, a, b), b, now);
  const waiting = createMatch(db, a, c, now);
  press(db, findMatch(db, a, c), a, now);
  const expired = createMatch(db, a, d, now - 3 * DAY);
  connectionView(db, findMatch(db, a, d), a, now); // 마감을 적용해 줄을 expired 로
  assert.deepEqual([statusOf(db, connected), statusOf(db, waiting), statusOf(db, expired)], ['connected', 'waiting', 'expired']);
  return { a, b, c, d, connected, waiting, expired };
}

test('a member backup carries both tables after matches, and restoring it brings their rows back', async () => {
  const db = await seeded(); enableFee(db);
  const { uploadsDir, backupsDir } = tmp();
  threeRows(db, T0);
  const before = { connections: rows(db, 'connections'), payments: rows(db, 'connection_payments') };
  const full = buildBackup(db, { includeMembers: true, uploadsDir }, T0);
  const keys = Object.keys(full.tables);
  const [m, c, p] = ['matches', 'connections', 'connection_payments'].map((k) => keys.indexOf(k));
  assert.ok(m >= 0 && c >= 0 && p >= 0 && m < c && c < p, keys.join(','));
  assert.equal(full.tables.connections.length, 3);
  assert.equal(full.tables.connection_payments.length, 2);
  assert.equal(buildBackup(db, { includeMembers: false, uploadsDir }, T0).tables.connections, undefined, 'a content-only backup has no connection table');
  db.prepare('delete from connection_payments').run();
  db.prepare("update connections set status='expired'").run();
  const r = restoreBackup(db, full, { uploadsDir, backupsDir }, T0 + 1000);
  assert.ok(r.restoredTables.includes('connections') && r.restoredTables.includes('connection_payments'));
  assert.deepEqual(rows(db, 'connections'), before.connections);
  assert.deepEqual(rows(db, 'connection_payments'), before.payments);
  assert.equal(r.opened, 0);
});

test('an older member backup without the two tables is accepted; both tables are empty afterwards and no row of another pair ends up on a restored match number', async () => {
  const db = await seeded(); enableFee(db);
  const { uploadsDir, backupsDir } = tmp();
  const { connected } = threeRows(db, T0);
  const c2 = makeUser(db); const d2 = makeUser(db, F);
  const full = buildBackup(db, { includeMembers: true, uploadsDir }, T0);
  delete full.tables.connections;
  delete full.tables.connection_payments;
  // 옛 백업에서는 같은 매칭 번호가 다른 쌍의 매칭이다
  const m = full.tables.matches.find((x) => x.id === connected);
  Object.assign(m, { user_a: Math.min(c2, d2), user_b: Math.max(c2, d2) });
  const r = restoreBackup(db, full, { uploadsDir, backupsDir }, T0 + 1000);
  assert.ok(!r.restoredTables.includes('connections') && !r.restoredTables.includes('connection_payments'));
  assert.equal(count(db, 'connections'), 0);
  assert.equal(count(db, 'connection_payments'), 0);
  const restored = findMatch(db, c2, d2);
  assert.equal(restored.id, connected);
  assert.equal(connectionView(db, restored, c2, T0 + 2000), null, 'the restored match has no connection row (an open room)');
});

test('a member backup with only one of the two tables is refused (400 invalid_backup) before anything changes', async () => {
  const db = await seeded(); enableFee(db);
  const { uploadsDir, backupsDir } = tmp();
  threeRows(db, T0);
  const full = buildBackup(db, { includeMembers: true, uploadsDir }, T0);
  const before = JSON.stringify([rows(db, 'connections'), rows(db, 'connection_payments'), count(db, 'users')]);
  for (const missing of ['connections', 'connection_payments']) {
    const b = { ...full, tables: { ...full.tables } };
    delete b.tables[missing];
    assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir }, T0 + 1000),
      (e) => e.status === 400 && e.code === 'invalid_backup' && /회원 정보가 일부만 든 백업/.test(e.message), missing);
  }
  assert.equal(JSON.stringify([rows(db, 'connections'), rows(db, 'connection_payments'), count(db, 'users')]), before);
  assert.deepEqual(readdirSync(backupsDir), [], 'no pre-restore backup is made for a refused file');
});

test('a backup without member tables that carries a connection table is refused (400 invalid_backup) before anything changes', async () => {
  const db = await seeded(); enableFee(db);
  const { uploadsDir, backupsDir } = tmp();
  const { waiting } = threeRows(db, T0);
  const content = buildBackup(db, { includeMembers: false, uploadsDir }, T0);
  for (const extra of [{ connections: [] }, { connection_payments: [] }, { connections: [], connection_payments: [] }]) {
    const b = { ...content, tables: { ...content.tables, ...extra } };
    assert.throws(() => restoreBackup(db, b, { uploadsDir, backupsDir }, T0 + 1000), (e) => e.status === 400 && e.code === 'invalid_backup', JSON.stringify(Object.keys(extra)));
  }
  assert.equal(statusOf(db, waiting), 'waiting');
  assert.deepEqual(readdirSync(backupsDir), []);
});

test('content-only restore whose settings keep the fee on leaves both tables as they are', async () => {
  const db = await seeded(); enableFee(db);
  const { uploadsDir, backupsDir } = tmp();
  threeRows(db, T0);
  const content = buildBackup(db, { includeMembers: false, uploadsDir }, T0); // 요금을 켠 뒤에 만든 백업
  const before = JSON.stringify([rows(db, 'connections'), rows(db, 'connection_payments')]);
  const r = restoreBackup(db, content, { uploadsDir, backupsDir }, T0 + 1000);
  assert.equal(r.opened, 0);
  assert.equal(getSetting(db, 'connection_fee_enabled'), true);
  assert.equal(JSON.stringify([rows(db, 'connections'), rows(db, 'connection_payments')]), before);
});

test('content-only restore whose settings have the fee off (no setting row, or false) connects the waiting and closed rows without payment rows and counts them', async () => {
  for (const variant of ['no row', 'false']) {
    const db = await seeded();
    const { uploadsDir, backupsDir } = tmp();
    if (variant === 'false') setSetting(db, 'connection_fee_enabled', false);
    const content = buildBackup(db, { includeMembers: false, uploadsDir }, T0); // 요금이 꺼져 있을 때 (이 기능 이전 백업과 같다: 요금 설정 줄이 없다)
    assert.equal(content.tables.app_settings.some((s) => s.key === 'connection_fee_enabled'), variant === 'false', variant);
    enableFee(db);
    const { connected, waiting, expired } = threeRows(db, T0);
    const payments = rows(db, 'connection_payments');
    const r = restoreBackup(db, content, { uploadsDir, backupsDir }, T0 + 1000);
    assert.equal(r.opened, 2, variant);
    assert.equal(getSetting(db, 'connection_fee_enabled'), false, variant);
    for (const id of [connected, waiting, expired]) assert.equal(statusOf(db, id), 'connected', `${variant} ${id}`);
    assert.equal(db.prepare('select connected_at from connections where match_id=?').get(waiting).connected_at, T0 + 1000);
    assert.deepEqual(rows(db, 'connection_payments'), payments, `${variant}: no payment row is written`);
  }
});

test('member restore whose settings have the fee off connects the restored waiting and closed rows after inserting them, and keeps the backup payment rows as they are', async () => {
  const db = await seeded(); enableFee(db);
  const { uploadsDir, backupsDir } = tmp();
  const { connected, waiting, expired } = threeRows(db, T0);
  const full = buildBackup(db, { includeMembers: true, uploadsDir }, T0);
  full.tables.app_settings = full.tables.app_settings.filter((s) => s.key !== 'connection_fee_enabled'); // 요금 설정 줄이 없는 백업 = 꺼짐
  const payments = rows(db, 'connection_payments');
  const r = restoreBackup(db, full, { uploadsDir, backupsDir }, T0 + 1000);
  assert.equal(r.opened, 2);
  assert.equal(getSetting(db, 'connection_fee_enabled'), false);
  for (const id of [connected, waiting, expired]) assert.equal(statusOf(db, id), 'connected', String(id));
  assert.equal(db.prepare('select connected_at from connections where match_id=?').get(expired).connected_at, T0 + 1000);
  assert.deepEqual(rows(db, 'connection_payments'), payments);
});

test('restore whose settings turn the fee on (off before, on after) makes no connection row', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const a = makeUser(db); const b = makeUser(db, F);
  createMatch(db, a, b, T0); // 요금이 꺼져 있을 때 생긴 매칭: 줄 없음
  enableFee(db);
  const content = buildBackup(db, { includeMembers: false, uploadsDir }, T0); // 요금이 켜진 설정
  setSetting(db, 'connection_fee_enabled', false);
  const r = restoreBackup(db, content, { uploadsDir, backupsDir }, T0 + 1000);
  assert.equal(r.opened, 0);
  assert.equal(getSetting(db, 'connection_fee_enabled'), true);
  assert.equal(count(db, 'connections'), 0);
  assert.equal(connectionView(db, findMatch(db, a, b), a, T0 + 2000), null);
});

test('opening the rooms is part of the restore transaction: if it fails, the settings, the content and the rows stay as they were', async () => {
  const db = await seeded();
  const { uploadsDir, backupsDir } = tmp();
  const content = buildBackup(db, { includeMembers: false, uploadsDir }, T0); // 요금 끔
  enableFee(db);
  const { waiting } = threeRows(db, T0);
  const doc = getDraft(db).doc;
  doc.sections.find((s) => s.type === 'hero').data.title = '되돌리기 전 제목';
  saveDraft(db, 3, doc, T0);
  failOnceOnQuery(db, /update connections set status='connected'/);
  assert.throws(() => restoreBackup(db, content, { uploadsDir, backupsDir }, T0 + 1000));
  assert.equal(getSetting(db, 'connection_fee_enabled'), true);
  assert.equal(statusOf(db, waiting), 'waiting');
  assert.equal(heroTitle(db), '되돌리기 전 제목');
  // 다시 하면 함께 일어난다
  assert.equal(restoreBackup(db, content, { uploadsDir, backupsDir }, T0 + 2000).opened, 2);
  assert.equal(statusOf(db, waiting), 'connected');
  assert.notEqual(heroTitle(db), '되돌리기 전 제목');
});

test('emptying the two tables is part of the member restore transaction: if it fails, members and rows stay as they were', async () => {
  const db = await seeded(); enableFee(db);
  const { uploadsDir, backupsDir } = tmp();
  const full = buildBackup(db, { includeMembers: true, uploadsDir }, T0); // 회원·연결 줄이 생기기 전
  threeRows(db, T0);
  const before = JSON.stringify([rows(db, 'connections'), rows(db, 'connection_payments'), count(db, 'users')]);
  failOnceOnQuery(db, /delete from connection_payments/);
  assert.throws(() => restoreBackup(db, full, { uploadsDir, backupsDir }, T0 + 1000));
  assert.equal(JSON.stringify([rows(db, 'connections'), rows(db, 'connection_payments'), count(db, 'users')]), before);
  restoreBackup(db, full, { uploadsDir, backupsDir }, T0 + 2000);
  assert.equal(count(db, 'connections'), 0);
  assert.equal(count(db, 'connection_payments'), 0);
});

test('restore over HTTP: the response carries opened, and the backup.restore audit entry carries it only when rows were opened', async () => {
  const s = await startApp();
  try {
    const { db, client } = s;
    const owner = await adminLogin(client(), 'owner');
    const backup = await owner.json('GET', '/api/admin/backup'); // 회원 없는 백업, 요금 끔
    assert.equal(backup.status, 200);
    const text = JSON.stringify(backup.body);
    enableFee(db);
    const a = makeUser(db); const b = makeUser(db, F);
    const id = createMatch(db, a, b, Date.now());
    const restore = async () => {
      const form = new FormData();
      form.append('file', new Blob([text], { type: 'application/json' }), 'backup.json');
      const r = await owner.raw('POST', '/api/admin/backup/restore', { form });
      return { status: r.status, body: await r.json() };
    };
    const lastAudit = () => JSON.parse(db.prepare("select detail from audit_log where action='backup.restore' order by id desc limit 1").get().detail);
    const first = await restore();
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.opened, 1);
    assert.equal(lastAudit().opened, 1);
    assert.equal(statusOf(db, id), 'connected');
    const second = await restore();
    assert.equal(second.status, 200);
    assert.equal(second.body.opened, 0);
    assert.equal('opened' in lastAudit(), false);
  } finally { await s.close(); }
});
