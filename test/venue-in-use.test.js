// 진행 중인 약속(proposed·confirmed)에 쓰이는 장소는 이름·구·종류·위치를 바꿀 수 없다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, adminLogin, makeUser, FIXED_NOW } from './helpers.js';

function venueWithAppointment(db, status) {
  const venue = db.prepare('select * from venues where is_public=1 and visible=1 order by id limit 1').get();
  const a = makeUser(db);
  const b = makeUser(db);
  const matchId = Number(db.prepare('insert into matches(user_a, user_b, created_at) values (?,?,?)').run(Math.min(a, b), Math.max(a, b), FIXED_NOW).lastInsertRowid);
  db.prepare(`insert into appointments(match_id, slot_key, starts_at, venue_id, reason, status, proposed_by, confirmed_a, confirmed_b, created_at, updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?)`).run(matchId, '2026-11-21|lunch', FIXED_NOW + 86400000, venue.id, '', status, a, 1, status === 'confirmed' ? 1 : 0, FIXED_NOW, FIXED_NOW);
  return venue;
}
// 화면이 하는 대로 기준값(baseUpdatedAt)을 함께 보낸다 (고침 8차-b: 없으면 400). 시험이 바꾸는 줄의 updated_at 은 늘 DB 에서 읽은 그대로다.
const body = (v, patch = {}) => ({ name: v.name, district: v.district, kind: v.kind, lat: v.lat, lng: v.lng, description: v.description, isPublic: Boolean(v.is_public), visible: Boolean(v.visible), baseUpdatedAt: v.updated_at, ...patch });

for (const status of ['proposed', 'confirmed']) {
  test(`venue used by a ${status} appointment: name, district, kind and position cannot change (409 venue_in_use)`, async () => {
    const { client, close, db } = await startApp();
    try {
      const ed = await adminLogin(client(), 'editor');
      const v = venueWithAppointment(db, status);
      const other = v.district === '수영구' ? '해운대구' : '수영구';
      const otherKind = v.kind === '카페' ? '식당' : '카페';
      const changes = { name: `${v.name} 바뀜`, district: other, kind: otherKind, lat: v.lat + 0.001, lng: v.lng + 0.001 };
      for (const [field, value] of Object.entries(changes)) {
        const r = await ed.json('PUT', `/api/admin/venues/${v.id}`, body(v, { [field]: value }));
        assert.equal(r.status, 409, field);
        assert.equal(r.body.error, 'venue_in_use', field);
        assert.equal(r.body.message, '진행 중인 약속에 쓰이는 장소라 이름·지역·종류·위치는 바꿀 수 없어요. 새 장소를 만들어 주세요.');
      }
      const after = db.prepare('select * from venues where id=?').get(v.id);
      assert.deepEqual({ name: after.name, district: after.district, kind: after.kind, lat: after.lat, lng: after.lng }, { name: v.name, district: v.district, kind: v.kind, lat: v.lat, lng: v.lng });
    } finally { await close(); }
  });

  test(`venue used by a ${status} appointment: description, public flag and hidden flag can still change, and same values pass`, async () => {
    const { client, close, db } = await startApp();
    try {
      const ed = await adminLogin(client(), 'editor');
      const v = venueWithAppointment(db, status);
      const same = await ed.json('PUT', `/api/admin/venues/${v.id}`, body(v));
      assert.equal(same.status, 200, 'same values must pass');
      const r = await ed.json('PUT', `/api/admin/venues/${v.id}`, body(v, { description: '새 설명', isPublic: false, visible: false, baseUpdatedAt: same.body.venue.updatedAt }));
      assert.equal(r.status, 200);
      assert.deepEqual({ d: r.body.venue.description, p: r.body.venue.isPublic, v: r.body.venue.visible }, { d: '새 설명', p: false, v: false });
    } finally { await close(); }
  });
}

test('venue whose appointments are all done or cancelled can change freely; unknown venue is still 404', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const v = venueWithAppointment(db, 'done');
    db.prepare("insert into appointments(match_id, slot_key, starts_at, venue_id, status, proposed_by, created_at, updated_at) select match_id, slot_key, starts_at, venue_id, 'cancelled', proposed_by, created_at, updated_at from appointments limit 1").run();
    assert.equal((await ed.json('PUT', `/api/admin/venues/${v.id}`, body(v, { name: '이름 바꿈' }))).status, 200);
    assert.equal((await ed.json('PUT', '/api/admin/venues/999999', body(v, { name: '없는 장소' }))).status, 404);
  } finally { await close(); }
});

test('deleting a venue used by an appointment only hides it, so an active appointment keeps its venue', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const v = venueWithAppointment(db, 'confirmed');
    const r = await ed.json('DELETE', `/api/admin/venues/${v.id}?baseUpdatedAt=${v.updated_at}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.hidden, true);
    const row = db.prepare('select name, visible from venues where id=?').get(v.id);
    assert.equal(row.name, v.name);
    assert.equal(row.visible, 0);
  } finally { await close(); }
});
