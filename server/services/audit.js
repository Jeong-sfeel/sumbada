// 감사 로그 — 누가·언제·무엇을 바꿨는지
import { j, pj } from '../db.js';

export function logAudit(db, { actorType = 'admin', actorId = null, actorName = null, action, targetType = null, targetId = null, detail = {}, ip = null }, now = Date.now()) {
  db.prepare(`insert into audit_log(actor_type, actor_id, actor_name, action, target_type, target_id, detail, ip, created_at)
    values (?,?,?,?,?,?,?,?,?)`).run(actorType, actorId, actorName, action, targetType, targetId === null ? null : String(targetId), j(detail || {}), ip, now);
}

export function queryAudit(db, { q = '', actorId = null, action = '', page = 1, pageSize = 30 } = {}) {
  const where = ['1=1'];
  const args = [];
  if (actorId) { where.push('actor_id=?'); args.push(Number(actorId)); }
  if (action) { where.push('action=?'); args.push(action); }
  if (q) { where.push('(action like ? or actor_name like ? or target_type like ? or target_id like ? or detail like ?)'); args.push(...Array(5).fill(`%${q}%`)); }
  const w = where.join(' and ');
  const total = db.prepare(`select count(*) c from audit_log where ${w}`).get(...args).c;
  const p = Math.max(1, Number(page) || 1);
  const items = db.prepare(`select * from audit_log where ${w} order by id desc limit ? offset ?`).all(...args, pageSize, (p - 1) * pageSize)
    .map((r) => ({ id: r.id, actorType: r.actor_type, actorId: r.actor_id, actorName: r.actor_name, action: r.action, targetType: r.target_type, targetId: r.target_id, detail: pj(r.detail, {}), ip: r.ip, createdAt: r.created_at }));
  return { items, total, page: p, pageSize };
}
