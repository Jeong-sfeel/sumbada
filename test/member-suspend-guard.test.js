// [9차-B] 회원 정지·해제는 화면이 본 상태(이용 중 / 정지)를 기준으로 한다: 화면은 이용 중인 회원에게만 [정지], 정지된 회원에게만 [정지 해제] 를 보여 준다.
// 그 사이 다른 관리자가 이미 바꿨으면 (이미 정지된 회원에게 다시 정지 = 앞 관리자의 정지 이유를 덮음) 쓰지 않고 409.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, adminLogin, makeUser, FIXED_NOW } from './helpers.js';

const status = (db, id) => ({ ...db.prepare('select status, suspend_reason from users where id=?').get(id) });

test('[9차-B] suspend: an already suspended member is 409 already_suspended and the first reason stays; unsuspend of an active member is 409 already_active; a missing member is 404', async () => {
  const { client, close, db } = await startApp({ now: () => FIXED_NOW });
  try {
    const a = await adminLogin(client(), 'moderator');
    const b = await adminLogin(client(), 'owner');
    const target = makeUser(db);
    assert.equal((await a.json('POST', `/api/admin/users/${target}/suspend`, { reason: '첫 관리자의 이유' })).status, 200);
    const again = await b.json('POST', `/api/admin/users/${target}/suspend`, { reason: '두 번째 관리자의 이유' });
    assert.equal(again.status, 409);
    assert.equal(again.body.error, 'already_suspended');
    assert.equal(again.body.message, '그 사이 이미 정지된 회원이에요. 목록을 새로 읽어 주세요.');
    assert.deepEqual(status(db, target), { status: 'suspended', suspend_reason: '첫 관리자의 이유' });
    assert.equal((await a.json('POST', `/api/admin/users/${target}/unsuspend`)).status, 200);
    const twice = await b.json('POST', `/api/admin/users/${target}/unsuspend`);
    assert.equal(twice.status, 409);
    assert.equal(twice.body.error, 'already_active');
    assert.equal(twice.body.message, '그 사이 이미 정지가 풀린 회원이에요. 목록을 새로 읽어 주세요.');
    assert.deepEqual(status(db, target), { status: 'active', suspend_reason: null });
    // 다시 정지는 된다
    assert.equal((await a.json('POST', `/api/admin/users/${target}/suspend`, { reason: '새 이유' })).status, 200);
    assert.equal((await a.json('POST', '/api/admin/users/99999/suspend', { reason: 'x' })).status, 404);
    assert.equal((await a.json('POST', '/api/admin/users/99999/unsuspend')).status, 404);
    const audits = db.prepare("select action from audit_log where action like 'member.%'").all().map((x) => x.action);
    assert.deepEqual(audits, ['member.suspend', 'member.unsuspend', 'member.suspend'], '거절된 요청은 감사 기록도 남기지 않는다');
  } finally { await close(); }
});

test('[9차-B] a report saved with action suspend still works when the member was suspended directly in between (the report is the thing being saved)', async () => {
  const { client, close, db } = await startApp({ now: () => FIXED_NOW });
  try {
    const mod = await adminLogin(client(), 'moderator');
    const reporter = makeUser(db);
    const target = makeUser(db);
    const rid = Number(db.prepare("insert into reports(reporter_id, target_id, reason, detail, status, created_at, updated_at) values (?,?,?,?,?,?,?)").run(reporter, target, 'abuse', '', 'received', FIXED_NOW, FIXED_NOW).lastInsertRowid);
    assert.equal((await mod.json('POST', `/api/admin/users/${target}/suspend`, { reason: '직접 정지' })).status, 200);
    const row = db.prepare('select * from reports where id=?').get(rid);
    const saved = await mod.json('PUT', `/api/admin/reports/${rid}`, { status: 'done', action: 'suspend', note: '처리', baseUpdatedAt: row.updated_at });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(db.prepare('select status from reports where id=?').get(rid).status, 'done');
  } finally { await close(); }
});

test('[9차-c] a report saved with action suspend does not overwrite the suspend reason of a member who is already suspended (the audit log says so); an active member is suspended with the report reason', async () => {
  const { client, close, db } = await startApp({ now: () => FIXED_NOW });
  try {
    const mod = await adminLogin(client(), 'moderator');
    const reporter = makeUser(db);
    const target = makeUser(db);
    const other = makeUser(db);
    const newReport = (t) => Number(db.prepare('insert into reports(reporter_id, target_id, reason, detail, status, created_at, updated_at) values (?,?,?,?,?,?,?)').run(reporter, t, 'abuse', '', 'received', FIXED_NOW, FIXED_NOW).lastInsertRowid);
    const save = (rid) => mod.json('PUT', `/api/admin/reports/${rid}`, { status: 'done', action: 'suspend', note: '신고 처리', baseUpdatedAt: db.prepare('select updated_at from reports where id=?').get(rid).updated_at });
    const audit = (rid) => JSON.parse(db.prepare("select detail from audit_log where action='report.update' and target_id=? order by id desc").get(String(rid)).detail);
    // 이미 정지된 회원: 사유가 그대로다
    const rid = newReport(target);
    assert.equal((await mod.json('POST', `/api/admin/users/${target}/suspend`, { reason: '직접 정지' })).status, 200);
    assert.equal((await save(rid)).status, 200);
    assert.deepEqual(status(db, target), { status: 'suspended', suspend_reason: '직접 정지' });
    assert.equal(db.prepare('select status from reports where id=?').get(rid).status, 'done', '신고 저장은 된다');
    const logged = audit(rid);
    assert.equal(logged.alreadySuspended, true);
    assert.equal(logged.suspended, undefined, '이번에 정지를 건 것이 아니다');
    assert.equal(logged.memberId, target);
    // 이용 중인 회원: 신고 사유로 정지된다
    const rid2 = newReport(other);
    assert.equal((await save(rid2)).status, 200);
    assert.deepEqual(status(db, other), { status: 'suspended', suspend_reason: `신고 #${rid2} 처리: 신고 처리` });
    const logged2 = audit(rid2);
    assert.equal(logged2.suspended, true);
    assert.equal(logged2.alreadySuspended, undefined);
  } finally { await close(); }
});
