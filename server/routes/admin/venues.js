// 만남 장소 관리 API (승인 없이 바로 반영, 감사 로그 기록)
import { Router } from 'express';
import { HttpError, int, str, oneOf } from '../../lib/http.js';
import { requireAdmin } from '../../auth/middleware.js';
import { DISTRICT_NAMES } from '../../lib/geo.js';
import { audit } from './index.js';

const toVenue = (v) => ({ id: v.id, name: v.name, district: v.district, kind: v.kind, lat: v.lat, lng: v.lng, description: v.description, isPublic: Boolean(v.is_public), visible: Boolean(v.visible), updatedAt: v.updated_at });

function clean(b = {}) {
  const lat = Number(b.lat);
  const lng = Number(b.lng);
  if (!(lat >= 34.8 && lat <= 35.5) || !(lng >= 128.7 && lng <= 129.4)) throw new HttpError(400, 'invalid_coords', '부산 안의 좌표를 입력해 주세요.');
  return {
    name: str(b.name, { min: 1, max: 40, field: 'name' }), district: oneOf(b.district, DISTRICT_NAMES, 'district'),
    kind: oneOf(b.kind, ['카페', '식당', '산책'], 'kind'), lat, lng, description: str(b.description, { max: 200, field: 'description', optional: true }),
    is_public: b.isPublic === false ? 0 : 1, visible: b.visible === false ? 0 : 1,
  };
}

export function venuesRouter() {
  const r = Router();
  r.get('/venues', requireAdmin('venues.edit'), (req, res) => {
    res.json({ items: req.app.locals.ctx.db.prepare('select * from venues order by district, name').all().map(toVenue) });
  });
  r.post('/venues', requireAdmin('venues.edit'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const v = clean(req.body);
    const id = db.prepare('insert into venues(name, district, kind, lat, lng, description, is_public, visible, created_at, updated_at) values (?,?,?,?,?,?,?,?,?,?)')
      .run(v.name, v.district, v.kind, v.lat, v.lng, v.description, v.is_public, v.visible, now(), now()).lastInsertRowid;
    audit(req, 'venue.create', 'venue', Number(id), { name: v.name });
    res.status(201).json({ venue: toVenue(db.prepare('select * from venues where id=?').get(id)) });
  });
  r.put('/venues/:id', requireAdmin('venues.edit'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    const v = clean(req.body);
    const ch = db.prepare('update venues set name=?, district=?, kind=?, lat=?, lng=?, description=?, is_public=?, visible=?, updated_at=? where id=?')
      .run(v.name, v.district, v.kind, v.lat, v.lng, v.description, v.is_public, v.visible, now(), id).changes;
    if (!ch) throw new HttpError(404, 'venue_not_found', '장소를 찾을 수 없어요.');
    audit(req, 'venue.update', 'venue', id, { name: v.name });
    res.json({ venue: toVenue(db.prepare('select * from venues where id=?').get(id)) });
  });
  r.delete('/venues/:id', requireAdmin('venues.edit'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    if (db.prepare('select 1 from appointments where venue_id=?').get(id)) {
      db.prepare('update venues set visible=0, updated_at=? where id=?').run(now(), id);
      audit(req, 'venue.hide', 'venue', id);
      return res.json({ ok: true, hidden: true, message: '약속에 쓰인 장소라 지우지 않고 숨김으로 바꿨어요.' });
    }
    db.prepare('delete from venues where id=?').run(id);
    audit(req, 'venue.delete', 'venue', id);
    res.json({ ok: true });
  });
  return r;
}
