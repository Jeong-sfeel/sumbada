// 고침 12차-e: '처리 완료 후 1년이 지난 문의는 (되돌린 직후) 지운다' 는 문장을 코드가 지킨다.
// ① 이미 완료인 문의를 같은 상태로 다시 저장해도 아무것도 쓰지 않는다 (updated_at 이 올라가 1년 기준이 밀리지 않는다).
// ② 되돌린 뒤의 정리는 되돌리기 거래 안에서 한다: 정리가 실패하면 되돌리기 전체가 취소된다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildBackup, restoreBackup } from '../server/services/backup.js';
import { purgeOldInquiries } from '../server/services/inquiries.js';
import { startApp, adminLogin, FIXED_NOW } from './helpers.js';

const DAY = 24 * 3600 * 1000;
const add = (db, status, updatedAt) => Number(db.prepare("insert into inquiries(name, contact, message, status, created_at, updated_at) values ('n','c','m',?,?,?)")
  .run(status, updatedAt - 1000, updatedAt).lastInsertRowid);
const row = (db, id) => db.prepare('select status, updated_at from inquiries where id=?').get(id);
const auditCount = (db, action) => db.prepare('select count(*) c from audit_log where action=?').get(action).c;
const put = (c, id, status, base) => c.json('PUT', `/api/admin/inquiries/${id}`, { status, baseUpdatedAt: base });

async function setup() {
  const s = await startApp({ now: () => FIXED_NOW });
  const owner = s.client();
  await adminLogin(owner, 'owner');
  return { ...s, owner };
}

test('[12차-e] a done inquiry from 10 days ago saved as done again writes nothing (updated_at stays, no audit record, the answer carries that updatedAt); saving it as in_progress does write (new updated_at, one audit record)', async () => {
  const s = await setup();
  try {
    const t0 = FIXED_NOW - 10 * DAY;
    const id = add(s.db, 'done', t0);
    const before = auditCount(s.db, 'inquiry.update');
    const r = await put(s.owner, id, 'done', t0);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual({ ok: r.body.ok, updatedAt: r.body.updatedAt }, { ok: true, updatedAt: t0 });
    assert.equal(row(s.db, id).updated_at, t0);
    assert.equal(auditCount(s.db, 'inquiry.update'), before, '같은 상태라 기록이 늘지 않는다');
    // 다른 상태로 바꾸면 전과 같이 쓴다
    const r2 = await put(s.owner, id, 'in_progress', t0);
    assert.equal(r2.status, 200);
    assert.ok(r2.body.updatedAt > t0);
    assert.equal(row(s.db, id).status, 'in_progress');
    assert.equal(auditCount(s.db, 'inquiry.update'), before + 1);
  } finally { await s.close(); }
});

test('[12차-e] a done inquiry completed 366 days ago and saved as done again at the current time of the test keeps its 366-day-old updated_at, so a purge at that current time still deletes it', async () => {
  const s = await setup();
  try {
    const t0 = FIXED_NOW - 366 * DAY;
    const id = add(s.db, 'done', t0);
    assert.equal((await put(s.owner, id, 'done', t0)).status, 200);
    assert.equal(row(s.db, id).updated_at, t0);
    assert.equal(purgeOldInquiries(s.db, FIXED_NOW), 1);
    assert.equal(row(s.db, id), undefined);
  } finally { await s.close(); }
});

test('[12차-e] a done inquiry from 366 days ago, saved as in_progress and then as done again: updated_at becomes the current time of the test or later, so a purge at the current time deletes nothing and it stays done', async () => {
  const s = await setup();
  try {
    const t0 = FIXED_NOW - 366 * DAY;
    const id = add(s.db, 'done', t0);
    const a = await put(s.owner, id, 'in_progress', t0);
    assert.equal(a.status, 200);
    const b = await put(s.owner, id, 'done', a.body.updatedAt);
    assert.equal(b.status, 200);
    assert.ok(row(s.db, id).updated_at >= FIXED_NOW);
    assert.equal(purgeOldInquiries(s.db, FIXED_NOW), 0);
    assert.equal(row(s.db, id).status, 'done');
  } finally { await s.close(); }
});

test('[12차-e] a stale base value (5 ms off) with the same status is 409 inquiry_changed and nothing is written (updated_at and audit count unchanged); a missing inquiry id is 404', async () => {
  const s = await setup();
  try {
    const t0 = FIXED_NOW - 10 * DAY;
    const id = add(s.db, 'done', t0);
    const before = auditCount(s.db, 'inquiry.update');
    const r = await put(s.owner, id, 'done', t0 - 5);
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'inquiry_changed');
    assert.equal(row(s.db, id).updated_at, t0);
    assert.equal(auditCount(s.db, 'inquiry.update'), before);
    assert.equal((await put(s.owner, 999999, 'done', t0)).status, 404);
  } finally { await s.close(); }
});

const dirs = () => { const d = mkdtempSync(join(tmpdir(), 'sumbada-inq-')); return { uploadsDir: join(d, 'uploads'), backupsDir: join(d, 'backups') }; };

test('[12차-e] the purge after a restore runs inside the restore transaction: when it fails, the restore throws that error and the venue name, the inquiries rows, the data marker and the purge audit count (0) stay as before the restore; without the failure the same restore deletes the 400-day-old done inquiry, keeps the 5-day-old one and writes one purge record', async () => {
  const s = await setup();
  try {
    const d = dirs();
    const old = add(s.db, 'done', FIXED_NOW - 400 * DAY);
    const fresh = add(s.db, 'done', FIXED_NOW - 5 * DAY);
    const backup = JSON.parse(JSON.stringify(buildBackup(s.db, { includeMembers: true, uploadsDir: d.uploadsDir }, FIXED_NOW)));
    // 백업을 뜬 뒤 DB 를 달리해 둔다: 되돌리기가 성공했다면 이 변경은 사라진다
    s.db.prepare('update venues set name=? where id=(select min(id) from venues)').run('되돌리기 전의 장소');
    s.db.prepare('delete from inquiries where id=?').run(old);
    const marker = () => s.db.prepare("select value from site_state where key='data_marker'").get()?.value;
    const markerBefore = marker();
    const inquiriesBefore = JSON.stringify(s.db.prepare('select * from inquiries order by id').all());
    // 정리가 감사 기록을 쓰는 순간 실패하게 만든다 (운영 코드에 이음매 없이: 감사 기록 표의 트리거)
    s.db.exec("create trigger fail_purge before insert on audit_log when new.action='inquiry.purge' begin select raise(abort, '정리 실패 흉내'); end");
    assert.throws(() => restoreBackup(s.db, backup, d, FIXED_NOW + 1000), (e) => /정리 실패 흉내/.test(e.message));
    assert.equal(s.db.prepare('select name from venues where id=(select min(id) from venues)').get().name, '되돌리기 전의 장소', '되돌리기 전 그대로다');
    assert.equal(JSON.stringify(s.db.prepare('select * from inquiries order by id').all()), inquiriesBefore);
    assert.equal(marker(), markerBefore);
    assert.equal(auditCount(s.db, 'inquiry.purge'), 0);
    // 트리거를 없애면 같은 되돌리기가 성공하고, 1년 넘은 문의는 지워지고 기록이 남는다 (정리는 확정과 함께)
    s.db.exec('drop trigger fail_purge');
    restoreBackup(s.db, backup, d, FIXED_NOW + 2000);
    assert.equal(row(s.db, old), undefined);
    assert.ok(row(s.db, fresh));
    assert.equal(auditCount(s.db, 'inquiry.purge'), 1);
  } finally { await s.close(); }
});

test('[소스 확인][12차-e] restoreBackup calls the purge between BEGIN and COMMIT and has no catch line that logs the purge failure', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../server/services/backup.js', import.meta.url), 'utf8');
  const start = src.indexOf('export function restoreBackup');
  const end = src.indexOf('export function autoBackup');
  assert.ok(start >= 0 && end > start, 'restoreBackup and the function after it are found');
  const body = src.slice(start, end);
  const begin = body.indexOf("db.exec('BEGIN')");
  const purge = body.indexOf('purgeOldInquiries(db, now)');
  const commit = body.indexOf("db.exec('COMMIT')");
  // 셋 다 찾은 뒤에만 순서를 비교한다 (찾지 못한 -1 이 비교를 참으로 만들지 않게)
  assert.ok(begin >= 0 && purge >= 0 && commit >= 0, `BEGIN ${begin}, purge ${purge}, COMMIT ${commit}`);
  assert.ok(begin < purge && purge < commit);
  assert.ok(!/catch[^\n]*문의 정리 실패/.test(body));
});
