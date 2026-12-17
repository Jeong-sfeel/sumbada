// 만남 장소 관리 API (승인 없이 바로 반영, 감사 로그 기록)
import { Router } from 'express';
import { HttpError, int, str, oneOf } from '../../lib/http.js';
import { nextStamp } from '../../lib/stamp.js';
import { tx } from '../../db.js';
import { requireAdmin } from '../../auth/middleware.js';
import { requireBase } from '../../services/cms.js';
import { DISTRICT_NAMES } from '../../lib/geo.js';
import { VENUE_SAME_KEYS } from '../../services/backup.js';
import { audit } from './index.js';

const toVenue = (v) => ({ id: v.id, name: v.name, district: v.district, kind: v.kind, lat: v.lat, lng: v.lng, description: v.description, isPublic: Boolean(v.is_public), visible: Boolean(v.visible), updatedAt: v.updated_at });

const CHANGED_MESSAGE = '그 사이 다른 곳에서 바뀌었어요. 다시 확인해 주세요.';

/** 화면이 본 장소의 기준 시각(baseUpdatedAt)이 지금 줄과 같은지 본다. 다르면 쓰지 않고 409 venue_changed (읽고-확인하고-쓰는 일은 한 트랜잭션 안에서 부른다). */
function assertVenueSeen(row, base) {
  if (Number(row.updated_at) !== base) throw new HttpError(409, 'venue_changed', CHANGED_MESSAGE);
}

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
    const base = requireBase(req.body?.baseUpdatedAt); // 값 없이 통째로 덮어쓰지 않는다 (400 base_required)
    // 읽기·확인·쓰기는 한 트랜잭션이다. 순서: 줄이 없으면 404 → 화면이 옛 상태면 409 venue_changed → 진행 중인 약속에 쓰이는 장소면 409 venue_in_use.
    const venue = tx(db, () => {
      const current = db.prepare('select * from venues where id=?').get(id);
      if (!current) throw new HttpError(404, 'venue_not_found', '장소를 찾을 수 없어요.');
      assertVenueSeen(current, base);
      // 진행 중인 약속(제안·확정)에 쓰이는 장소는 약속이 가리키는 이름·지역·종류·위치를 바꿀 수 없다 (설명·공개 여부·숨김은 바꿀 수 있다).
      if (VENUE_SAME_KEYS.some((k) => current[k] !== v[k])
        && db.prepare("select 1 from appointments where venue_id=? and status in ('proposed','confirmed')").get(id)) {
        throw new HttpError(409, 'venue_in_use', '진행 중인 약속에 쓰이는 장소라 이름·지역·종류·위치는 바꿀 수 없어요. 새 장소를 만들어 주세요.');
      }
      db.prepare('update venues set name=?, district=?, kind=?, lat=?, lng=?, description=?, is_public=?, visible=?, updated_at=? where id=?')
        .run(v.name, v.district, v.kind, v.lat, v.lng, v.description, v.is_public, v.visible, nextStamp(current, now()), id);
      return toVenue(db.prepare('select * from venues where id=?').get(id));
    });
    audit(req, 'venue.update', 'venue', id, { name: v.name });
    res.json({ venue });
  });
  r.delete('/venues/:id', requireAdmin('venues.edit'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    const base = requireBase(req.query.baseUpdatedAt); // DELETE 는 본문 대신 주소에 싣는다. 지우는·숨기는 줄이 화면이 본 그대로인지 (없으면 400, 다르면 409)
    const out = tx(db, () => {
      const current = db.prepare('select * from venues where id=?').get(id);
      if (!current) throw new HttpError(404, 'venue_not_found', '장소를 찾을 수 없어요.');
      assertVenueSeen(current, base);
      if (db.prepare('select 1 from appointments where venue_id=?').get(id)) {
        db.prepare('update venues set visible=0, updated_at=? where id=?').run(nextStamp(current, now()), id);
        return { hidden: true };
      }
      db.prepare('delete from venues where id=?').run(id);
      return { hidden: false };
    });
    if (out.hidden) {
      audit(req, 'venue.hide', 'venue', id);
      return res.json({ ok: true, hidden: true, message: '약속에 쓰인 장소라 지우지 않고 숨김으로 바꿨어요.' });
    }
    audit(req, 'venue.delete', 'venue', id);
    res.json({ ok: true });
  });
  return r;
}
