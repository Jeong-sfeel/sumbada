// 관리자 API 묶음 (/api/admin)
import { Router } from 'express';
import { adminAuthRouter } from './auth.js';
import { contentRouter } from './content.js';
import { postsRouter } from './posts.js';
import { mediaRouter } from './media.js';
import { venuesRouter } from './venues.js';
import { membersRouter } from './members.js';
import { systemRouter } from './system.js';
import { logAudit } from '../../services/audit.js';

/** 관리자 쓰기 작업 뒤에 한 번 부르는 감사 로그 도우미 */
export function audit(req, action, targetType = null, targetId = null, detail = {}) {
  const { db, now } = req.app.locals.ctx;
  logAudit(db, {
    actorType: 'admin', actorId: req.admin?.id ?? null, actorName: req.admin?.username ?? null, action, targetType, targetId, detail, ip: req.ip,
  }, now());
}

export function adminRouter() {
  const r = Router();
  r.use('/auth', adminAuthRouter());
  r.use(contentRouter());
  r.use(postsRouter());
  r.use(mediaRouter());
  r.use(venuesRouter());
  r.use(membersRouter());
  r.use(systemRouter());
  return r;
}
