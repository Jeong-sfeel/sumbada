// 조율 결과 다시 확인: 저장 직전에 (가) 고른 시간이 지금도 두 사람의 가능 시간에 들어 있는지 (나) 장소가 조율이 본 것과 같은지 본다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, signupViaHttp, onceAfterQuery, saveAvailabilityHttp } from './helpers.js';
import { setSetting } from '../server/services/settings.js';

const VENUE_SEARCH = /from venues where visible=1 and is_public=1/;

async function readyToCoordinate() {
  const app = await startApp();
  const { client, db } = app;
  const c = client();
  await signupViaHttp(c);
  setSetting(db, 'demo_accept_rate', 1);
  const pick = (await c.json('GET', '/api/app/today')).body.pick.candidate.id;
  await c.json('POST', '/api/app/today/decide', { candidateId: pick, decision: 'accept' });
  const matchId = (await c.json('GET', '/api/app/matches')).body.items[0].id;
  const partnerPattern = JSON.parse(db.prepare('select availability from users where id=?').get(pick).availability);
  assert.equal((await saveAvailabilityHttp(c, partnerPattern)).status, 200);
  return { ...app, c, pick, matchId };
}
const apptRows = (db) => db.prepare('select id, status from appointments order by id').all().map((r) => ({ ...r }));

test('(가) if the chosen time is no longer in both availabilities when the proposal is saved, it is refused with 409 coordinate_changed and nothing is saved', async () => {
  const { c, db, close, pick, matchId } = await readyToCoordinate();
  try {
    const old = Number(db.prepare(`insert into appointments(match_id, slot_key, starts_at, venue_id, reason, status, proposed_by, confirmed_a, confirmed_b, created_at, updated_at)
      values (?,?,?,?,?,'proposed',?,1,0,?,?)`).run(matchId, '2999-01-01|lunch', Date.parse('2999-01-01T03:00:00Z'), 1, '', pick, Date.now(), Date.now()).lastInsertRowid);
    // 조율이 시간과 장소를 고른 직후 (저장하기 전) 상대가 가능 시간을 모두 지운다
    onceAfterQuery(db, VENUE_SEARCH, () => db.prepare("update users set availability='{}' where id=?").run(pick));
    const r = await c.json('POST', `/api/app/matches/${matchId}/coordinate`);
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.error, 'coordinate_changed');
    assert.equal(r.body.message, '그 사이 가능 시간이나 장소가 바뀌었어요. 다시 요청해 주세요.');
    assert.deepEqual(apptRows(db), [{ id: old, status: 'proposed' }], 'the old proposal was cancelled or a new one was saved');
  } finally { await close(); }
});

test('(나) if the venue is a different place when the proposal is saved (name, district, kind or coordinates changed), it is refused with 409 coordinate_changed', async () => {
  for (const change of ["name = name || '(바뀜)'", "district = '기장군'", "kind = '산책'", 'lat = lat + 0.01', 'lng = lng + 0.01']) {
    const { c, db, close, matchId } = await readyToCoordinate();
    try {
      onceAfterQuery(db, VENUE_SEARCH, () => db.prepare(`update venues set ${change}`).run());
      const r = await c.json('POST', `/api/app/matches/${matchId}/coordinate`);
      assert.equal(r.status, 409, `${change}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error, 'coordinate_changed');
      assert.deepEqual(apptRows(db), [], 'an appointment was saved');
    } finally { await close(); }
  }
});

test('if nothing changes meanwhile, the coordinate still saves the proposal; changes that do not matter (description, order) do not block it', async () => {
  const { c, db, close, matchId } = await readyToCoordinate();
  try {
    onceAfterQuery(db, VENUE_SEARCH, () => db.prepare("update venues set description = description || ' 수정'").run());
    const r = await c.json('POST', `/api/app/matches/${matchId}/coordinate`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.proposal);
    assert.equal(r.body.appointment.status, 'proposed');
    // 응답으로 나가는 조율 결과에는 확인용 장소 값(좌표)이 섞여 나가지 않는다
    assert.ok(!('venueCheck' in r.body));
    assert.ok(!JSON.stringify(r.body.proposal).includes('lat'));
  } finally { await close(); }
});

test('a coordinate result that has a proposal but no venue snapshot is refused with 409 coordinate_changed (the place cannot be compared)', async () => {
  const { c, db, close, app, matchId } = await readyToCoordinate();
  try {
    const real = app.locals.ctx.agent;
    app.locals.ctx.agent = { ...real, async coordinate(...args) { const r = await real.coordinate(...args); delete r.venueCheck; return r; } };
    const r = await c.json('POST', `/api/app/matches/${matchId}/coordinate`);
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.error, 'coordinate_changed');
    assert.deepEqual(apptRows(db), []);
  } finally { await close(); }
});
