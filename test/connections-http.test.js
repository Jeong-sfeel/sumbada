// 연결 요금 (모의 결제) HTTP: 연결 전 관문(403), 매칭 응답의 connection 과 가림, 누르기·취소 길(400·409·403), 내 연결 내역, 요금이 꺼진 설정 저장의 열기와 감사 기록
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, signupViaHttp, adminLogin, saveSettingsHttp, enableFee } from './helpers.js';
import { createMatch } from '../server/services/matching.js';
import { setSetting } from '../server/services/settings.js';

const BASE_REQUIRED = '화면을 새로 고친 뒤 다시 눌러 주세요.';
const CHANGED = '그 사이 연결 상태나 요금이 바뀌었어요. 다시 확인해 주세요.';
const REQUIRED = '아직 연결되지 않은 대화방이에요.';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const baseOf = (v) => ({ status: v.status, pressed: v.pressed, quote: v.quote });
const cancelBaseOf = (v) => ({ status: v.status, pressed: v.pressed, pressSeq: v.pressSeq });
const count = (db, table) => db.prepare(`select count(*) c from ${table}`).get().c;

/** 실제 회원 둘을 HTTP 로 가입시키고, 서로 수락한 것으로 (결정 두 줄 + createMatch) 매칭을 만든다. fee 가 참이면 매칭 전에 요금을 켠다. */
async function twoMatched({ fee = true, overrides = {} } = {}) {
  const made = await startApp();
  const { client, db } = made;
  if (fee) enableFee(db, overrides);
  const ca = client();
  await signupViaHttp(ca, { phone: '01077774444', nickname: '연결가' });
  const cb = client();
  await signupViaHttp(cb, { phone: '01088884444', nickname: '연결나', gender: 'F', seeking: 'M' });
  const a = (await ca.json('GET', '/api/app/me')).body.user.id;
  const b = (await cb.json('GET', '/api/app/me')).body.user.id;
  const now = Date.now();
  for (const [from, to] of [[a, b], [b, a]]) {
    db.prepare("insert into decisions(from_id, to_id, kind, day_key, created_at) values (?,?,'accept','2026-12-17',?)").run(from, to, now);
  }
  const matchId = createMatch(db, a, b, now);
  return { ...made, ca, cb, a, b, matchId };
}
const viewOf = async (c, matchId) => (await c.json('GET', `/api/app/matches/${matchId}`)).body.connection;

test('gate: before connecting, messages/coordinate/appointment routes return 403 connection_required; GET /matches/:id and the list show the connection with nothing from the room', async () => {
  const s = await twoMatched();
  try {
    const { ca, db, matchId, b } = s;
    for (const [method, path, body] of [
      ['GET', `/api/app/matches/${matchId}/messages`],
      ['POST', `/api/app/matches/${matchId}/messages`, { body: '안녕하세요' }],
      ['POST', `/api/app/matches/${matchId}/coordinate`, {}],
    ]) {
      const r = await ca.json(method, path, body);
      assert.equal(r.status, 403, `${method} ${path}`);
      assert.equal(r.body.error, 'connection_required', `${method} ${path}`);
      assert.equal(r.body.message, REQUIRED, `${method} ${path}`);
    }
    assert.equal(count(db, 'messages'), 0);
    // 연결 전에는 생길 수 없는 대화·약속 줄을 직접 넣어, 응답이 방 안의 것을 가리는지와 약속 길의 관문을 본다
    const now = Date.now();
    db.prepare('insert into messages(match_id, sender_id, body, created_at) values (?,?,?,?)').run(matchId, b, '넣어 둔 메시지', now);
    const appt = Number(db.prepare(`insert into appointments(match_id, slot_key, starts_at, status, proposed_by, confirmed_a, confirmed_b, created_at, updated_at)
      values (?, '2999-01-01|lunch', ?, 'confirmed', ?, 1, 1, ?, ?)`).run(matchId, Date.parse('2999-01-01T03:00:00Z'), b, now, now).lastInsertRowid);
    for (const action of ['confirm', 'met', 'feedback']) {
      const r = await ca.json('POST', `/api/app/appointments/${appt}/${action}`, action === 'feedback' ? { rating: 5 } : {});
      assert.equal(r.status, 403, action);
      assert.equal(r.body.error, 'connection_required', action);
    }
    assert.equal(db.prepare('select status from appointments where id=?').get(appt).status, 'confirmed');
    assert.equal(count(db, 'feedback'), 0);
    const d = await ca.json('GET', `/api/app/matches/${matchId}`);
    assert.equal(d.status, 200);
    assert.equal(d.body.connection.status, 'waiting');
    assert.equal(d.body.connection.pressed, false);
    assert.deepEqual(d.body.connection.quote, { kind: 'free', amount: 0 });
    assert.deepEqual(d.body.messages, []);
    assert.equal(d.body.appointment, null);
    assert.equal(db.prepare('select read_at from messages where match_id=?').get(matchId).read_at, null, 'the hidden message is not marked as read');
    const item = (await ca.json('GET', '/api/app/matches')).body.items.find((i) => i.id === matchId);
    assert.equal(item.connection.status, 'waiting');
    assert.equal(item.lastMessage, null);
    assert.equal(item.unread, 0);
    assert.equal(item.appointment, null);
  } finally { await s.close(); }
});

test('connect flow over HTTP: base required, both press, then messages work; B\'s match response is the same before and after A presses; GET /me/payments lists my row', async () => {
  const s = await twoMatched();
  try {
    const { ca, cb, matchId, db } = s;
    const noBase = await ca.json('POST', `/api/app/matches/${matchId}/connect`, {});
    assert.equal(noBase.status, 400);
    assert.equal(noBase.body.error, 'base_required');
    assert.equal(noBase.body.message, BASE_REQUIRED);
    const bBefore = (await cb.json('GET', `/api/app/matches/${matchId}`)).body;
    const pa = await ca.json('POST', `/api/app/matches/${matchId}/connect`, { base: baseOf(await viewOf(ca, matchId)) });
    assert.equal(pa.status, 200, JSON.stringify(pa.body));
    assert.equal(pa.body.connection.pressed, true);
    assert.equal(pa.body.connection.status, 'waiting');
    assert.deepEqual((await cb.json('GET', `/api/app/matches/${matchId}`)).body, bBefore);
    assert.equal(count(db, 'connection_payments'), 0);
    const pb = await cb.json('POST', `/api/app/matches/${matchId}/connect`, { base: baseOf(await viewOf(cb, matchId)) });
    assert.equal(pb.status, 200, JSON.stringify(pb.body));
    assert.equal(pb.body.connection.status, 'connected');
    assert.deepEqual(pb.body.connection.payment, { kind: 'free', amount: 0 });
    assert.equal((await cb.json('POST', `/api/app/matches/${matchId}/messages`, { body: '반가워요' })).status, 200);
    assert.equal((await ca.json('GET', `/api/app/matches/${matchId}/messages`)).status, 200);
    const pay = await ca.json('GET', '/api/app/me/payments');
    assert.equal(pay.status, 200);
    assert.equal(pay.body.items.length, 1);
    const [item] = pay.body.items;
    assert.equal(typeof item.id, 'number');
    assert.equal(typeof item.createdAt, 'number');
    assert.deepEqual({ ...item, id: 0, createdAt: 0 }, { id: 0, matchId, partnerNickname: '연결나', kind: 'free', amount: 0, trial: false, createdAt: 0 });
  } finally { await s.close(); }
});

test('presses sent at the same time (A, B, and A again with the same base): one payment row per member, A gets one 200 and one 409', async () => {
  const s = await twoMatched();
  try {
    const { ca, cb, matchId, db, a, b } = s;
    const path = `/api/app/matches/${matchId}/connect`;
    const baseA = baseOf(await viewOf(ca, matchId));
    const baseB = baseOf(await viewOf(cb, matchId));
    const [a1, b1, a2] = await Promise.all([ca.json('POST', path, { base: baseA }), cb.json('POST', path, { base: baseB }), ca.json('POST', path, { base: baseA })]);
    assert.equal(b1.status, 200, JSON.stringify(b1.body));
    assert.deepEqual([a1.status, a2.status].sort(), [200, 409]);
    assert.equal(db.prepare('select status from connections where match_id=?').get(matchId).status, 'connected');
    assert.deepEqual(db.prepare('select user_id from connection_payments where match_id=? order by user_id').all(matchId).map((r) => r.user_id), [a, b].sort((x, y) => x - y));
  } finally { await s.close(); }
});

test('409 connection_changed carries the current connection (the amount changed after the screen read it) and records no press', async () => {
  const s = await twoMatched({ overrides: { connection_free_count: 0 } });
  try {
    const { ca, client, matchId, db, a } = s;
    const seen = await viewOf(ca, matchId);
    assert.deepEqual(seen.quote, { kind: 'paid', amount: 4900 });
    const owner = await adminLogin(client(), 'owner');
    assert.equal((await saveSettingsHttp(owner, { connection_fee_amount: 3900 })).status, 200);
    const r = await ca.json('POST', `/api/app/matches/${matchId}/connect`, { base: baseOf(seen) });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'connection_changed');
    assert.equal(r.body.message, CHANGED);
    assert.equal(r.body.connection.quote.amount, 3900);
    assert.equal(r.body.connection.pressed, false);
    const side = db.prepare('select user_a from matches where id=?').get(matchId).user_a === a ? 'a' : 'b';
    assert.equal(db.prepare(`select ${side}_pressed_at p from connections where match_id=?`).get(matchId).p, null);
  } finally { await s.close(); }
});

test('cancel: DELETE connect needs base (with pressSeq), clears my press, is 409 when there is nothing to cancel, and after connected it is refused', async () => {
  const s = await twoMatched();
  try {
    const { ca, cb, matchId, db } = s;
    const path = `/api/app/matches/${matchId}/connect`;
    const noBase = await ca.json('DELETE', path, {});
    assert.equal(noBase.status, 400);
    assert.equal(noBase.body.error, 'base_required');
    const pressed = await ca.json('POST', path, { base: baseOf(await viewOf(ca, matchId)) });
    const withoutSeq = await ca.json('DELETE', path, { base: { status: 'waiting', pressed: true } });
    assert.equal(withoutSeq.status, 400, 'a cancel base without pressSeq');
    assert.equal(withoutSeq.body.error, 'base_required');
    const cancelled = await ca.json('DELETE', path, { base: cancelBaseOf(pressed.body.connection) });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body.connection.pressed, false);
    const again = await ca.json('DELETE', path, { base: cancelBaseOf(pressed.body.connection) });
    assert.equal(again.status, 409);
    assert.equal(again.body.error, 'connection_changed');
    assert.equal(again.body.connection.pressed, false);
    await ca.json('POST', path, { base: baseOf(await viewOf(ca, matchId)) });
    await cb.json('POST', path, { base: baseOf(await viewOf(cb, matchId)) });
    const late = await ca.json('DELETE', path, { base: { status: 'connected', pressed: true, pressSeq: null } });
    assert.equal(late.status, 409);
    assert.equal(late.body.connection.status, 'connected');
    assert.equal(db.prepare('select status from connections where match_id=?').get(matchId).status, 'connected');
    assert.equal(count(db, 'connection_payments'), 2);
  } finally { await s.close(); }
});

test('cancel from an old tab after cancelling and pressing again in another tab is 409 and keeps the new press; the partner never gets my press count (match, list, 409 body)', async () => {
  const s = await twoMatched();
  try {
    const { ca, cb, matchId, db, a } = s;
    const path = `/api/app/matches/${matchId}/connect`;
    const first = (await ca.json('POST', path, { base: baseOf(await viewOf(ca, matchId)) })).body.connection;
    assert.equal(first.pressSeq, 1);
    const oldTab = cancelBaseOf(await viewOf(ca, matchId)); // 탭 1 이 취소 확인창을 띄운 때 읽은 값
    assert.equal((await ca.json('DELETE', path, { base: oldTab })).status, 200); // 탭 2 가 취소하고
    const second = (await ca.json('POST', path, { base: baseOf(await viewOf(ca, matchId)) })).body.connection; // 탭 2 가 다시 신청한다
    assert.deepEqual(second.quote, first.quote);
    assert.equal(second.pressSeq, 2);
    const stale = await ca.json('DELETE', path, { base: oldTab });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'connection_changed');
    assert.equal(stale.body.connection.pressSeq, 2);
    const side = db.prepare('select user_a from matches where id=?').get(matchId).user_a === a ? 'a' : 'b';
    const row = db.prepare(`select ${side}_pressed_at p, ${side}_press_seq n from connections where match_id=?`).get(matchId);
    assert.equal(typeof row.p, 'number', 'the new press stays');
    assert.equal(row.n, 2);
    // 상대에게는 내 누름 수가 실리지 않는다 (상대는 누르지 않았다)
    assert.equal((await viewOf(cb, matchId)).pressSeq, null);
    assert.equal((await cb.json('GET', '/api/app/matches')).body.items.find((i) => i.id === matchId).connection.pressSeq, null);
    const partnerCancel = await cb.json('DELETE', path, { base: { status: 'waiting', pressed: true, pressSeq: 2 } });
    assert.equal(partnerCancel.status, 409);
    assert.equal(partnerCancel.body.connection.pressSeq, null);
    // 맞는 값이면 취소된다
    const ok = await ca.json('DELETE', path, { base: cancelBaseOf(stale.body.connection) });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.connection.pressSeq, null);
  } finally { await s.close(); }
});

test('a cancel from a screen opened before a member restore (same press count 1 in the restored row): with the old login it is 401 login_required, after logging in again it is 409 data_restored (the screen\'s account header carries the old data marker), and the restored press stays', async () => {
  const s = await twoMatched();
  try {
    const { ca, client, matchId, db, a } = s;
    const path = `/api/app/matches/${matchId}/connect`;
    // 화면처럼: /api/auth/me 가 준 계정 표시를 받아 두고 (app/main.js), 그 뒤 모든 요청에 X-Sumbada-Actor 로 싣는다 (common/api.js)
    const actor = (await ca.json('GET', '/api/auth/me')).body.actor;
    assert.equal(typeof actor, 'string');
    const send = async (method, p, body) => {
      const res = await ca.raw(method, p, { body, headers: { 'X-Sumbada-Actor': actor } });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };
    const seen = (await send('GET', `/api/app/matches/${matchId}`)).body.connection;
    const pressed = await send('POST', path, { base: baseOf(seen) });
    assert.equal(pressed.status, 200, JSON.stringify(pressed.body));
    assert.equal(pressed.body.connection.pressSeq, 1);
    const owner = await adminLogin(client(), 'owner');
    const backupText = await (await owner.raw('GET', '/api/admin/backup?members=1')).text(); // 누름 수 1 인 상태의 회원 포함 백업
    const oldBase = cancelBaseOf((await send('GET', `/api/app/matches/${matchId}`)).body.connection); // 화면이 취소 확인창을 띄운 때 읽은 값
    assert.deepEqual(oldBase, { status: 'waiting', pressed: true, pressSeq: 1 });
    const form = new FormData();
    form.append('file', new Blob([backupText], { type: 'application/json' }), 'backup.json');
    assert.equal((await owner.raw('POST', '/api/admin/backup/restore', { form })).status, 200);
    const side = db.prepare('select user_a from matches where id=?').get(matchId).user_a === a ? 'a' : 'b';
    const rowAfter = () => ({ ...db.prepare(`select ${side}_pressed_at p, ${side}_press_seq n from connections where match_id=?`).get(matchId) });
    const restored = rowAfter();
    assert.equal(typeof restored.p, 'number');
    assert.equal(restored.n, 1, 'the restored row has my press with the same count');
    const oldLogin = await send('DELETE', path, { base: oldBase });
    assert.equal(oldLogin.status, 401, JSON.stringify(oldLogin.body));
    assert.equal(oldLogin.body.error, 'login_required');
    assert.equal((await ca.json('POST', '/api/auth/login', { phone: '01077774444', password: 'pass1234!' })).status, 200); // 같은 브라우저 (같은 쿠키) 에서 다시 로그인
    const stale = await send('DELETE', path, { base: oldBase });
    assert.equal(stale.status, 409, JSON.stringify(stale.body));
    assert.equal(stale.body.error, 'data_restored');
    assert.deepEqual(rowAfter(), restored, 'the restored press stays');
  } finally { await s.close(); }
});

test('blocked partner: connect → 403 blocked; suspended partner → 403 member_inactive; no press and no payment rows', async () => {
  const s = await twoMatched();
  try {
    const { ca, matchId, db, a, b } = s;
    const base = baseOf(await viewOf(ca, matchId));
    const path = `/api/app/matches/${matchId}/connect`;
    db.prepare('insert into blocks(user_id, target_id, created_at) values (?,?,?)').run(b, a, Date.now());
    const blocked = await ca.json('POST', path, { base });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.error, 'blocked');
    db.prepare('delete from blocks').run();
    db.prepare("update users set status='suspended' where id=?").run(b);
    const inactive = await ca.json('POST', path, { base });
    assert.equal(inactive.status, 403);
    assert.equal(inactive.body.error, 'member_inactive');
    const row = db.prepare('select a_pressed_at, b_pressed_at from connections where match_id=?').get(matchId);
    assert.equal(row.a_pressed_at, null);
    assert.equal(row.b_pressed_at, null);
    assert.equal(count(db, 'connection_payments'), 0);
  } finally { await s.close(); }
});

test('turning the fee off opens waiting rooms in the same save; the audit entry records how many; turning it on again keeps them open', async () => {
  const s = await twoMatched();
  try {
    const { ca, client, matchId, db } = s;
    await ca.json('POST', `/api/app/matches/${matchId}/connect`, { base: baseOf(await viewOf(ca, matchId)) });
    const owner = await adminLogin(client(), 'owner');
    const lastAudit = () => JSON.parse(db.prepare("select detail from audit_log where action='settings.update' order by id desc limit 1").get().detail);
    assert.equal((await saveSettingsHttp(owner, { connection_fee_enabled: false })).status, 200);
    assert.deepEqual(lastAudit(), { connection_fee_enabled: false, opened: 1 });
    assert.equal(db.prepare('select status from connections where match_id=?').get(matchId).status, 'connected');
    assert.equal((await ca.json('GET', `/api/app/matches/${matchId}/messages`)).status, 200);
    assert.equal((await ca.json('POST', `/api/app/matches/${matchId}/messages`, { body: '이제 열렸어요' })).status, 200);
    assert.equal(count(db, 'connection_payments'), 0);
    assert.equal((await saveSettingsHttp(owner, { connection_fee_enabled: true })).status, 200);
    assert.deepEqual(lastAudit(), { connection_fee_enabled: true }, 'a save that turns the fee on opens nothing and records no opened');
    assert.equal((await ca.json('GET', `/api/app/matches/${matchId}/messages`)).status, 200);
    assert.equal((await viewOf(ca, matchId)).status, 'connected');
  } finally { await s.close(); }
});

test('any settings save with the fee off opens a row that is not connected and records opened; with nothing to open it records no opened', async () => {
  const s = await twoMatched();
  try {
    const { client, matchId, db } = s;
    const owner = await adminLogin(client(), 'owner');
    const lastAudit = () => JSON.parse(db.prepare("select detail from audit_log where action='settings.update' order by id desc limit 1").get().detail);
    setSetting(db, 'connection_fee_enabled', false); // 설정 저장을 거치지 않고 끈 상태: 연결 전 줄이 남아 있다
    assert.equal(db.prepare('select status from connections where match_id=?').get(matchId).status, 'waiting');
    assert.equal((await saveSettingsHttp(owner, { interest_daily_limit: 5 })).status, 200);
    assert.deepEqual(lastAudit(), { interest_daily_limit: 5, opened: 1 });
    assert.equal(db.prepare('select status from connections where match_id=?').get(matchId).status, 'connected');
    assert.equal(count(db, 'connection_payments'), 0);
    assert.equal((await saveSettingsHttp(owner, { interest_daily_limit: 6 })).status, 200);
    assert.deepEqual(lastAudit(), { interest_daily_limit: 6 });
  } finally { await s.close(); }
});

test('fee off by default: a new match has no connection row, connection is null and the chat works without connecting', async () => {
  const s = await twoMatched({ fee: false });
  try {
    const { ca, matchId, db } = s;
    assert.equal(count(db, 'connections'), 0);
    assert.equal(await viewOf(ca, matchId), null);
    assert.equal((await ca.json('GET', '/api/app/matches')).body.items.find((i) => i.id === matchId).connection, null);
    assert.equal((await ca.json('POST', `/api/app/matches/${matchId}/messages`, { body: '안녕하세요' })).status, 200);
  } finally { await s.close(); }
});

test('demo partner with the fee on: due demo work before connecting adds no message, appointment or queued reply; one press connects with a trial payment', async () => {
  const s = await startApp();
  try {
    const { client, db } = s;
    enableFee(db);
    setSetting(db, 'demo_accept_rate', 1);
    const c = client();
    await signupViaHttp(c, { phone: '01099994444', nickname: '체험가' });
    const pick = (await c.json('GET', '/api/app/today')).body.pick.candidate.id;
    await c.json('POST', '/api/app/today/decide', { candidateId: pick, decision: 'accept' });
    const item = (await c.json('GET', '/api/app/matches')).body.items[0]; // 이 요청이 데모 상대의 응답(매칭)을 처리한다
    assert.equal(item.partner.id, pick);
    assert.equal(item.connection.status, 'waiting');
    assert.equal(item.connection.trial, true);
    await c.json('GET', '/api/app/pulse?since=0'); // 기한이 된 데모 작업을 한 번 더 처리한다
    assert.equal(count(db, 'messages'), 0);
    assert.equal(count(db, 'appointments'), 0);
    assert.deepEqual(db.prepare('select distinct kind from demo_queue').all().map((r) => r.kind), ['respond']);
    assert.equal((await c.json('POST', `/api/app/matches/${item.id}/messages`, { body: '안녕하세요' })).status, 403);
    const r = await c.json('POST', `/api/app/matches/${item.id}/connect`, { base: baseOf(item.connection) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.connection.status, 'connected');
    const pay = (await c.json('GET', '/api/app/me/payments')).body.items;
    assert.equal(pay.length, 1);
    assert.equal(pay[0].trial, true);
    assert.equal(count(db, 'connection_payments'), 1);
  } finally { await s.close(); }
});

test('[소스 확인] the messages and coordinate routes go through openRoom, and the three appointment routes call assertAppointmentConnected before their service', () => {
  const src = read('server/routes/match.js');
  const block = (sig) => {
    const start = src.indexOf(sig);
    assert.ok(start > -1, `route not found: ${sig}`);
    const end = src.indexOf('\n  r.', start + sig.length);
    return src.slice(start, end > -1 ? end : undefined);
  };
  const roomStart = src.indexOf('function openRoom');
  const roomEnd = src.indexOf('export function matchRouter');
  assert.ok(roomStart >= 0 && roomEnd > roomStart, 'openRoom is found before matchRouter');
  const openRoom = src.slice(roomStart, roomEnd);
  assert.ok(openRoom.includes('openMatch(') && openRoom.includes('assertConnected('), 'openRoom = openMatch + assertConnected');
  for (const sig of ["r.get('/matches/:id/messages'", "r.post('/matches/:id/messages'", "r.post('/matches/:id/coordinate'"]) {
    const b = block(sig);
    assert.ok(b.includes('openRoom(') && !b.includes('openMatch('), sig);
  }
  const co = block("r.post('/matches/:id/coordinate'");
  const gateAt = co.indexOf('openRoom(');
  const waitAt = co.indexOf('await agent.coordinate');
  assert.ok(gateAt >= 0 && waitAt >= 0 && gateAt < waitAt, 'the gate comes before the wait');
  for (const [action, service] of [['confirm', 'confirmAppointment('], ['met', 'markMet('], ['feedback', 'submitFeedback(']]) {
    const b = block(`r.post('/appointments/:id/${action}'`);
    const gate = b.indexOf('assertAppointmentConnected(');
    const call = b.indexOf(service);
    assert.ok(gate >= 0 && call >= 0 && gate < call, action);
  }
});
