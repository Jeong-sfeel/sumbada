// 데모 상대 응답 대기열 — 혼자 테스트해도 매칭·답장·약속 확정이 일어나게 합니다
import { registerPositive } from './matching.js';
import { hydrateUser, featureVector } from './features.js';
import { getModel, score } from './learning.js';
import { getSetting } from './settings.js';
import { mulberry32, hashSeed } from '../lib/rng.js';
import { dayKey } from '../lib/time.js';

const handlers = {};

export function registerHandler(kind, fn) {
  handlers[kind] = fn;
}

export function enqueue(db, kind, demoId, targetId, refId, dueAt) {
  db.prepare('insert into demo_queue(kind, demo_id, target_id, ref_id, due_at) values (?,?,?,?,?)').run(kind, demoId, targetId, refId, dueAt);
}

/** 기한이 된 데모 작업을 처리하고, 처리한 개수를 돌려줍니다. */
export function processDue(db, now = Date.now(), ctx = {}) {
  const rows = db.prepare('select * from demo_queue where done=0 and due_at<=? order by id').all(now);
  let count = 0;
  for (const row of rows) {
    db.prepare('update demo_queue set done=1 where id=?').run(row.id);
    const fn = handlers[row.kind];
    if (!fn) continue;
    try {
      fn(db, row, now, ctx);
      count++;
    } catch (err) {
      console.error(`[데모 상대] ${row.kind} 처리 실패:`, err.message);
    }
  }
  return count;
}

function isBlockedEither(db, a, b) {
  return Boolean(db.prepare('select 1 from blocks where (user_id=? and target_id=?) or (user_id=? and target_id=?)').get(a, b, b, a));
}

// 수락/관심을 받은 데모 상대가 결정합니다.
registerHandler('respond', (db, row, now) => {
  const { demo_id: demoId, target_id: targetId } = row;
  if (isBlockedEither(db, demoId, targetId)) return;
  // 응답을 기다리는 사이 어느 쪽이든 정지됐으면 결정 줄도 매칭도 만들지 않는다 (차단과 같은 방식).
  if (db.prepare("select count(*) c from users where id in (?,?) and status='active'").get(demoId, targetId).c !== 2) return;
  const decided = db.prepare("select 1 from decisions where from_id=? and to_id=? and kind in ('accept','pass')").get(demoId, targetId);
  if (decided) return;
  const demo = hydrateUser(db.prepare('select * from users where id=?').get(demoId));
  const target = hydrateUser(db.prepare('select * from users where id=?').get(targetId));
  if (!demo || !target) return;
  const year = Number(dayKey(now).slice(0, 4));
  const p = Math.max(getSetting(db, 'demo_accept_rate'), score(getModel(db, demoId), featureVector(demo, target, year)));
  const rng = mulberry32(hashSeed(`${demoId}:${targetId}`));
  const kind = rng() < p ? 'accept' : 'pass';
  db.prepare('insert or ignore into decisions(from_id, to_id, kind, day_key, created_at) values (?,?,?,?,?)')
    .run(demoId, targetId, kind, dayKey(now), now);
  if (kind === 'accept') registerPositive(db, demoId, targetId, now);
});
