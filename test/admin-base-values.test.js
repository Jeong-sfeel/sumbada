// [8b-S1·S2] 장소 수정·삭제, 신고 처리, 문의 상태 변경은 화면이 본 기준값(baseUpdatedAt)을 함께 받는다.
// 없으면 400 base_required, 지금 줄의 updated_at 과 다르면 409 (venue_changed / report_changed / inquiry_changed).
// 신고를 다시 저장해도 정지가 다시 걸리지 않는다 (조치가 이번 저장에서 'suspend' 로 바뀔 때만 정지한다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, adminLogin, makeUser, FIXED_NOW } from './helpers.js';

const CHANGED = '그 사이 다른 곳에서 바뀌었어요. 다시 확인해 주세요.';

const venueBody = (v, patch = {}) => ({ name: v.name, district: v.district, kind: v.kind, lat: v.lat, lng: v.lng, description: v.description, isPublic: v.isPublic, visible: v.visible, baseUpdatedAt: v.updatedAt, ...patch });
const firstVenue = async (ed) => (await ed.json('GET', '/api/admin/venues')).body.items[0];

// ------------------------------------------------------------------ 장소

test('[8b-S2] venue PUT without baseUpdatedAt is 400 base_required and changes nothing', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const v = await firstVenue(ed);
    const { baseUpdatedAt, ...noBase } = venueBody(v, { name: '기준값 없는 저장' });
    const r = await ed.json('PUT', `/api/admin/venues/${v.id}`, noBase);
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'base_required');
    for (const bad of ['', null, 'abc']) assert.equal((await ed.json('PUT', `/api/admin/venues/${v.id}`, { ...noBase, baseUpdatedAt: bad })).status, 400, `base ${JSON.stringify(bad)}`);
    assert.equal(db.prepare('select name from venues where id=?').get(v.id).name, v.name);
  } finally { await close(); }
});

test('[8b-S2] venue PUT: the second window with the old base gets 409 venue_changed and the first admin\'s change survives', async () => {
  const { client, close, db } = await startApp();
  try {
    const a = await adminLogin(client(), 'editor');
    const b = await adminLogin(client(), 'publisher');
    const opened = await firstVenue(a); // 두 사람이 같은 장소를 같은 때 열어 둔다
    const first = await a.json('PUT', `/api/admin/venues/${opened.id}`, venueBody(opened, { name: 'A 가 고친 이름' }));
    assert.equal(first.status, 200);
    const second = await b.json('PUT', `/api/admin/venues/${opened.id}`, venueBody(opened, { description: 'B 가 고친 설명' }));
    assert.equal(second.status, 409);
    assert.equal(second.body.error, 'venue_changed');
    assert.equal(second.body.message, CHANGED);
    const row = db.prepare('select name, description from venues where id=?').get(opened.id);
    assert.equal(row.name, 'A 가 고친 이름', 'A\'s name is not lost');
    assert.equal(row.description, opened.description, 'B\'s stale description was not written');
    // 다시 읽은 값으로는 저장된다
    const fresh = await firstVenue(b);
    assert.equal(fresh.id, opened.id);
    assert.equal((await b.json('PUT', `/api/admin/venues/${opened.id}`, venueBody(fresh, { description: 'B 가 고친 설명' }))).status, 200);
  } finally { await close(); }
});

test('[8b-S2] venue PUT: every write gets a larger updatedAt than before, even twice in the same millisecond', async () => {
  const { client, close } = await startApp({ now: () => FIXED_NOW });
  try {
    const ed = await adminLogin(client(), 'editor');
    let v = await firstVenue(ed);
    const seen = [v.updatedAt];
    for (let i = 0; i < 3; i++) {
      const r = await ed.json('PUT', `/api/admin/venues/${v.id}`, venueBody(v, { description: `설명 ${i}` }));
      assert.equal(r.status, 200);
      v = r.body.venue;
      seen.push(v.updatedAt);
    }
    for (let i = 1; i < seen.length; i++) assert.ok(seen[i] > seen[i - 1], `updatedAt must increase: ${seen.join(', ')}`);
    // 같은 값으로 다시 보내도 (기준값이 지난 것이므로) 거절된다
    assert.equal((await ed.json('PUT', `/api/admin/venues/${v.id}`, venueBody(v, { baseUpdatedAt: seen[1] }))).status, 409);
  } finally { await close(); }
});

test('[8b-S2] venue PUT: a venue hidden by delete stays hidden when an older window saves it (409), not switched back on', async () => {
  const { client, close, db } = await startApp();
  try {
    const a = await adminLogin(client(), 'editor');
    const b = await adminLogin(client(), 'publisher');
    const v = db.prepare('select * from venues where is_public=1 and visible=1 order by id limit 1').get();
    const user1 = makeUser(db);
    const user2 = makeUser(db);
    const matchId = Number(db.prepare('insert into matches(user_a, user_b, created_at) values (?,?,?)').run(Math.min(user1, user2), Math.max(user1, user2), FIXED_NOW).lastInsertRowid);
    db.prepare(`insert into appointments(match_id, slot_key, starts_at, venue_id, reason, status, proposed_by, confirmed_a, confirmed_b, created_at, updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?)`).run(matchId, '2026-11-21|lunch', FIXED_NOW + 86400000, v.id, '', 'done', user1, 1, 1, FIXED_NOW, FIXED_NOW); // 끝난 약속이 있는 장소는 지우지 않고 숨긴다
    const opened = (await a.json('GET', '/api/admin/venues')).body.items.find((x) => x.id === v.id);
    const hid = await b.json('DELETE', `/api/admin/venues/${v.id}?baseUpdatedAt=${opened.updatedAt}`);
    assert.equal(hid.status, 200);
    assert.equal(hid.body.hidden, true);
    assert.equal(db.prepare('select visible from venues where id=?').get(v.id).visible, 0);
    const saved = await a.json('PUT', `/api/admin/venues/${v.id}`, venueBody(opened, { description: '옛 창의 저장' }));
    assert.equal(saved.status, 409);
    assert.equal(saved.body.error, 'venue_changed');
    assert.equal(db.prepare('select visible, description from venues where id=?').get(v.id).visible, 0, 'still hidden');
  } finally { await close(); }
});

test('[8b-S2] venue DELETE needs the base value in the address: missing 400, old 409, current ok', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const created = (await ed.json('POST', '/api/admin/venues', { name: '지울 장소', district: '수영구', kind: '카페', lat: 35.15, lng: 129.11, description: '', isPublic: true, visible: true })).body.venue;
    assert.ok(Number.isFinite(created.updatedAt));
    const none = await ed.json('DELETE', `/api/admin/venues/${created.id}`);
    assert.equal(none.status, 400);
    assert.equal(none.body.error, 'base_required');
    const edited = (await ed.json('PUT', `/api/admin/venues/${created.id}`, venueBody(created, { description: '바뀜' }))).body.venue;
    const old = await ed.json('DELETE', `/api/admin/venues/${created.id}?baseUpdatedAt=${created.updatedAt}`);
    assert.equal(old.status, 409);
    assert.equal(old.body.error, 'venue_changed');
    assert.equal(db.prepare('select count(*) c from venues where id=?').get(created.id).c, 1, 'not deleted by the old window');
    const ok = await ed.json('DELETE', `/api/admin/venues/${created.id}?baseUpdatedAt=${edited.updatedAt}`);
    assert.equal(ok.status, 200);
    assert.equal(db.prepare('select count(*) c from venues where id=?').get(created.id).c, 0);
    assert.equal((await ed.json('DELETE', `/api/admin/venues/${created.id}?baseUpdatedAt=${edited.updatedAt}`)).status, 404, 'already gone');
  } finally { await close(); }
});

test('[8b-S2] venue PUT: an unknown venue is 404 (with a base value), and the stale check comes before venue_in_use', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const v = await firstVenue(ed);
    assert.equal((await ed.json('PUT', '/api/admin/venues/999999', venueBody(v, { baseUpdatedAt: 1 }))).status, 404);
    const u1 = makeUser(db);
    const u2 = makeUser(db);
    const matchId = Number(db.prepare('insert into matches(user_a, user_b, created_at) values (?,?,?)').run(Math.min(u1, u2), Math.max(u1, u2), FIXED_NOW).lastInsertRowid);
    db.prepare(`insert into appointments(match_id, slot_key, starts_at, venue_id, reason, status, proposed_by, confirmed_a, confirmed_b, created_at, updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?)`).run(matchId, '2026-11-21|lunch', FIXED_NOW + 86400000, v.id, '', 'proposed', u1, 1, 0, FIXED_NOW, FIXED_NOW);
    const stale = await ed.json('PUT', `/api/admin/venues/${v.id}`, venueBody(v, { name: '바뀐 이름', baseUpdatedAt: v.updatedAt - 1 }));
    assert.equal(stale.body.error, 'venue_changed', 'a window that is out of date is told to re-read first');
    const fresh = await ed.json('PUT', `/api/admin/venues/${v.id}`, venueBody(v, { name: '바뀐 이름' }));
    assert.equal(fresh.status, 409);
    assert.equal(fresh.body.error, 'venue_in_use');
  } finally { await close(); }
});

// ------------------------------------------------------------------ 신고

function makeReport(db, { reporter, target, action = null, status = 'received' } = {}) {
  const rid = Number(db.prepare(`insert into reports(reporter_id, target_id, reason, detail, status, action, created_at, updated_at) values (?,?,?,?,?,?,?,?)`)
    .run(reporter, target, 'harassment', '', status, action, FIXED_NOW, FIXED_NOW).lastInsertRowid);
  return rid;
}
const listReport = async (mod, id) => (await mod.json('GET', '/api/admin/reports?status=')).body.items.find((x) => x.id === id);
const saveReport = (mod, r, patch = {}) => mod.json('PUT', `/api/admin/reports/${r.id}`, { status: r.status, action: r.action, note: r.admin_note || '', baseUpdatedAt: r.updated_at, ...patch });
const auditDetails = (db, action) => db.prepare('select detail from audit_log where action=? order by id').all(action).map((x) => JSON.parse(x.detail));

test('[8b-S2] report PUT without baseUpdatedAt is 400 base_required; the old window after another admin\'s save gets 409 report_changed', async () => {
  const { client, close, db } = await startApp({ now: () => FIXED_NOW });
  try {
    const a = await adminLogin(client(), 'moderator');
    const b = await adminLogin(client(), 'owner');
    const reporter = makeUser(db);
    const target = makeUser(db);
    const id = makeReport(db, { reporter, target });
    const opened = await listReport(a, id);
    assert.ok(Number.isFinite(opened.updated_at));
    const none = await a.json('PUT', `/api/admin/reports/${id}`, { status: 'done', action: 'dismiss', note: '' });
    assert.equal(none.status, 400);
    assert.equal(none.body.error, 'base_required');
    // A 가 '이용 정지' 와 메모를 저장한 뒤, 먼저 열어 둔 B 창이 '무혐의' 로 저장한다
    const first = await saveReport(a, opened, { status: 'done', action: 'suspend', note: 'A 의 메모' });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(db.prepare('select status from users where id=?').get(target).status, 'suspended');
    const second = await saveReport(b, opened, { status: 'done', action: 'dismiss', note: '' });
    assert.equal(second.status, 409);
    assert.equal(second.body.error, 'report_changed');
    assert.equal(second.body.message, CHANGED);
    const row = db.prepare('select status, action, admin_note from reports where id=?').get(id);
    assert.deepEqual({ ...row }, { status: 'done', action: 'suspend', admin_note: 'A 의 메모' }, 'A\'s result is kept, the member is still suspended');
    assert.equal(db.prepare('select status from users where id=?').get(target).status, 'suspended');
  } finally { await close(); }
});

test('[8b-S2] report PUT: every save gets a larger updated_at, even in the same millisecond', async () => {
  const { client, close, db } = await startApp({ now: () => FIXED_NOW });
  try {
    const mod = await adminLogin(client(), 'moderator');
    const id = makeReport(db, { reporter: makeUser(db), target: makeUser(db) });
    let r = await listReport(mod, id);
    const seen = [r.updated_at];
    for (let i = 0; i < 3; i++) {
      const res = await saveReport(mod, r, { status: 'in_progress', note: `메모 ${i}` });
      assert.equal(res.status, 200);
      r = res.body.report;
      seen.push(r.updated_at);
    }
    for (let i = 1; i < seen.length; i++) assert.ok(seen[i] > seen[i - 1], seen.join(', '));
  } finally { await close(); }
});

test('[8b-S1] saving a report again with action suspend does not suspend the member again (suspension lifted in between stays lifted)', async () => {
  const { client, close, db } = await startApp();
  try {
    const mod = await adminLogin(client(), 'moderator');
    const target = makeUser(db);
    const id = makeReport(db, { reporter: makeUser(db), target });
    let r = await listReport(mod, id);
    const first = await saveReport(mod, r, { status: 'done', action: 'suspend', note: '첫 처리' });
    assert.equal(first.status, 200);
    assert.equal(db.prepare('select status from users where id=?').get(target).status, 'suspended');
    assert.equal((await mod.json('POST', `/api/admin/users/${target}/unsuspend`)).status, 200);
    assert.equal(db.prepare('select status from users where id=?').get(target).status, 'active');
    // 메모만 고쳐 저장한다 (창은 '이용 정지' 가 골라진 채 열린다)
    r = await listReport(mod, id);
    assert.equal(r.action, 'suspend');
    const again = await saveReport(mod, r, { note: '메모만 고침' });
    assert.equal(again.status, 200);
    const user = db.prepare('select status, suspend_reason from users where id=?').get(target);
    assert.equal(user.status, 'active', 'the member must stay unsuspended');
    assert.equal(user.suspend_reason, null);
    assert.equal(db.prepare('select admin_note from reports where id=?').get(id).admin_note, '메모만 고침');
  } finally { await close(); }
});

test('[8b-S1] saving a report again does not overwrite a suspend reason that was set directly in between', async () => {
  const { client, close, db } = await startApp();
  try {
    const mod = await adminLogin(client(), 'moderator');
    const target = makeUser(db);
    const id = makeReport(db, { reporter: makeUser(db), target });
    let r = await listReport(mod, id);
    await saveReport(mod, r, { status: 'done', action: 'suspend', note: '첫 처리' });
    await mod.json('POST', `/api/admin/users/${target}/unsuspend`);
    assert.equal((await mod.json('POST', `/api/admin/users/${target}/suspend`, { reason: '다른 이유로 직접 정지' })).status, 200);
    r = await listReport(mod, id);
    assert.equal((await saveReport(mod, r, { note: '메모만 고침' })).status, 200);
    assert.equal(db.prepare('select suspend_reason from users where id=?').get(target).suspend_reason, '다른 이유로 직접 정지');
  } finally { await close(); }
});

test('[8b-S1] the action changing to suspend suspends (first time, and again after warn); the audit entry says so only when it really suspended', async () => {
  const { client, close, db } = await startApp();
  try {
    const mod = await adminLogin(client(), 'moderator');
    const target = makeUser(db);
    const id = makeReport(db, { reporter: makeUser(db), target });
    let r = await listReport(mod, id);
    await saveReport(mod, r, { status: 'in_progress', action: 'warn', note: '경고' });
    assert.equal(db.prepare('select status from users where id=?').get(target).status, 'active');
    r = await listReport(mod, id);
    await saveReport(mod, r, { status: 'done', action: 'suspend', note: '정지' });
    const user = db.prepare('select status, suspend_reason from users where id=?').get(target);
    assert.equal(user.status, 'suspended');
    assert.equal(user.suspend_reason, `신고 #${id} 처리: 정지`);
    // 풀어 준 뒤 경고 → 다시 정지로 바꾸면 이번 저장에서 suspend 로 바뀐 것이라 정지한다
    await mod.json('POST', `/api/admin/users/${target}/unsuspend`);
    r = await listReport(mod, id);
    await saveReport(mod, r, { action: 'warn' });
    assert.equal(db.prepare('select status from users where id=?').get(target).status, 'active');
    r = await listReport(mod, id);
    await saveReport(mod, r, { action: 'suspend', note: '다시 정지' });
    assert.equal(db.prepare('select status from users where id=?').get(target).status, 'suspended');
    // 메모만 다시 저장
    r = await listReport(mod, id);
    await saveReport(mod, r, { note: '메모만' });
    const details = auditDetails(db, 'report.update');
    assert.deepEqual(details.map((d) => d.action), ['warn', 'suspend', 'warn', 'suspend', 'suspend']);
    assert.deepEqual(details.map((d) => d.suspended === true), [false, true, false, true, false], JSON.stringify(details));
  } finally { await close(); }
});

test('[8b-S1] the report update and the suspension are one transaction: if the member is gone, the report is not changed', async () => {
  const { client, close, db } = await startApp();
  try {
    const mod = await adminLogin(client(), 'moderator');
    const target = makeUser(db);
    const id = makeReport(db, { reporter: makeUser(db), target });
    const r = await listReport(mod, id);
    db.prepare('delete from users where id=?').run(target);
    const res = await saveReport(mod, r, { status: 'done', action: 'suspend', note: '없는 회원' });
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'user_not_found');
    const row = db.prepare('select status, action, admin_note, updated_at from reports where id=?').get(id);
    assert.deepEqual({ ...row }, { status: 'received', action: null, admin_note: null, updated_at: FIXED_NOW }, 'rolled back');
    assert.equal(db.prepare("select count(*) c from audit_log where action='report.update'").get().c, 0);
  } finally { await close(); }
});

// ------------------------------------------------------------------ 문의

function makeInquiry(db) {
  return Number(db.prepare("insert into inquiries(name, contact, message, status, created_at, updated_at) values ('문의자','test@example.com','안녕하세요','new',?,?)").run(FIXED_NOW, FIXED_NOW).lastInsertRowid);
}
const listInquiry = async (mod, id) => (await mod.json('GET', '/api/admin/inquiries')).body.items.find((x) => x.id === id);

test('[8b-S2] inquiry PUT: base value required (400), old window gets 409 inquiry_changed, current one passes and returns the new updatedAt', async () => {
  const { client, close, db } = await startApp({ now: () => FIXED_NOW });
  try {
    const a = await adminLogin(client(), 'moderator');
    const b = await adminLogin(client(), 'owner');
    const id = makeInquiry(db);
    const opened = await listInquiry(a, id);
    assert.ok(Number.isFinite(opened.updated_at));
    const none = await a.json('PUT', `/api/admin/inquiries/${id}`, { status: 'in_progress' });
    assert.equal(none.status, 400);
    assert.equal(none.body.error, 'base_required');
    const first = await a.json('PUT', `/api/admin/inquiries/${id}`, { status: 'in_progress', baseUpdatedAt: opened.updated_at });
    assert.equal(first.status, 200);
    assert.ok(first.body.updatedAt > opened.updated_at, 'the response carries the new base value');
    const second = await b.json('PUT', `/api/admin/inquiries/${id}`, { status: 'done', baseUpdatedAt: opened.updated_at });
    assert.equal(second.status, 409);
    assert.equal(second.body.error, 'inquiry_changed');
    assert.equal(second.body.message, CHANGED);
    assert.equal(db.prepare('select status from inquiries where id=?').get(id).status, 'in_progress');
    // 응답으로 받은 값을 쓰면 같은 창에서 이어서 바꿀 수 있다 (같은 밀리초여도 값이 커진다)
    const third = await a.json('PUT', `/api/admin/inquiries/${id}`, { status: 'done', baseUpdatedAt: first.body.updatedAt });
    assert.equal(third.status, 200);
    assert.ok(third.body.updatedAt > first.body.updatedAt);
    assert.equal((await a.json('PUT', '/api/admin/inquiries/999999', { status: 'done', baseUpdatedAt: 1 })).status, 404);
  } finally { await close(); }
});
