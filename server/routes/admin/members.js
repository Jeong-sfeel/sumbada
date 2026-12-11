// 회원·신고·문의·인증 코드 API (운영자)
import { Router } from 'express';
import { HttpError, int, str, oneOf } from '../../lib/http.js';
import { requireAdmin } from '../../auth/middleware.js';
import { maskPhone, listPendingCodes, effectiveVerifyMode } from '../../services/verification.js';
import { hydrateUser, ageOf } from '../../services/features.js';
import { getSetting } from '../../services/settings.js';
import { audit } from './index.js';

const maskName = (n) => {
  const s = [...String(n || '')];
  if (s.length <= 1) return s.join('');
  if (s.length === 2) return `${s[0]}*`;
  return `${s[0]}${'*'.repeat(s.length - 2)}${s.at(-1)}`;
};

function memberRow(u) {
  return {
    id: u.id, nickname: u.nickname, realName: maskName(u.real_name), phone: u.phone ? maskPhone(u.phone) : null, gender: u.gender,
    age: ageOf(u.birth_year), district: u.district, jobType: u.job_type, badge: u.badge_verified ? u.badge_type : null, isDemo: Boolean(u.is_demo),
    status: u.status, suspendReason: u.suspend_reason, interviewDone: Boolean(u.interview_done), createdAt: u.created_at, lastActiveAt: u.last_active_at,
  };
}

function suspend(db, id, reason) {
  const r = db.prepare("update users set status='suspended', suspend_reason=? where id=?").run(reason, id);
  if (!r.changes) throw new HttpError(404, 'user_not_found', '회원을 찾을 수 없어요.');
  // 세션은 지우지 않습니다: 다음 요청에서 '이용 정지' 안내가 바로 보이도록 (requireUser 가 차단)
}

export function membersRouter() {
  const r = Router();

  r.get('/users', requireAdmin('members.view'), (req, res) => {
    const { db } = req.app.locals.ctx;
    const q = req.query;
    const where = ['1=1'];
    const args = [];
    if (q.q) { where.push('(nickname like ? or district like ?)'); args.push(`%${q.q}%`, `%${q.q}%`); }
    if (q.status) { where.push('status=?'); args.push(q.status); }
    if (q.demo === '1') where.push('is_demo=1');
    if (q.demo === '0') where.push('is_demo=0');
    const w = where.join(' and ');
    const page = Math.max(1, Number(q.page) || 1);
    const sort = { recent: 'created_at desc', active: 'last_active_at desc', name: 'nickname asc' }[q.sort] || 'created_at desc';
    const total = db.prepare(`select count(*) c from users where ${w}`).get(...args).c;
    const items = db.prepare(`select * from users where ${w} order by ${sort}, id desc limit 20 offset ?`).all(...args, (page - 1) * 20).map(memberRow);
    res.json({ items, total, page, pageSize: 20 });
  });

  r.get('/users/:id', requireAdmin('members.view'), (req, res) => {
    const { db } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    const u = db.prepare('select * from users where id=?').get(id);
    if (!u) throw new HttpError(404, 'user_not_found', '회원을 찾을 수 없어요.');
    const h = hydrateUser(u);
    const one = (sql) => db.prepare(sql).get(id, id)?.c ?? 0;
    res.json({
      user: { ...memberRow(u), intro: h.intro, keywords: h.keywords, idealType: h.ideal_type },
      counts: {
        matches: one('select count(*) c from matches where user_a=? or user_b=?'),
        reportsAgainst: db.prepare('select count(*) c from reports where target_id=?').get(id).c,
        decisions: db.prepare('select count(*) c from decisions where from_id=?').get(id).c,
        appointments: one("select count(*) c from appointments a join matches m on m.id=a.match_id where (m.user_a=? or m.user_b=?) and a.status!='cancelled'"),
      },
      reports: db.prepare(`select r.id, r.reason, r.detail, r.status, r.created_at, u.nickname as reporter from reports r left join users u on u.id=r.reporter_id
        where r.target_id=? order by r.id desc limit 20`).all(id),
    });
  });

  r.post('/users/:id/suspend', requireAdmin('members.manage'), (req, res) => {
    const id = int(req.params.id, { min: 1, field: 'id' });
    const reason = str(req.body?.reason, { min: 1, max: 200, field: 'reason' });
    suspend(req.app.locals.ctx.db, id, reason);
    audit(req, 'member.suspend', 'user', id, { reason });
    res.json({ ok: true });
  });

  r.post('/users/:id/unsuspend', requireAdmin('members.manage'), (req, res) => {
    const id = int(req.params.id, { min: 1, field: 'id' });
    req.app.locals.ctx.db.prepare("update users set status='active', suspend_reason=null where id=?").run(id);
    audit(req, 'member.unsuspend', 'user', id);
    res.json({ ok: true });
  });

  r.get('/reports', requireAdmin('reports.view'), (req, res) => {
    const { db } = req.app.locals.ctx;
    const status = ['received', 'in_progress', 'done'].includes(req.query.status) ? req.query.status : null;
    const items = db.prepare(`select r.*, a.nickname as reporter, b.nickname as target, b.status as target_status from reports r
      left join users a on a.id=r.reporter_id left join users b on b.id=r.target_id
      ${status ? 'where r.status=?' : ''} order by r.id desc limit 200`).all(...(status ? [status] : []));
    res.json({ items });
  });

  r.put('/reports/:id', requireAdmin('reports.manage'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    const row = db.prepare('select * from reports where id=?').get(id);
    if (!row) throw new HttpError(404, 'report_not_found', '신고를 찾을 수 없어요.');
    const status = oneOf(req.body?.status, ['received', 'in_progress', 'done'], 'status');
    const action = req.body?.action ? oneOf(req.body.action, ['warn', 'suspend', 'dismiss'], 'action') : null;
    const note = str(req.body?.note, { max: 300, field: 'note', optional: true });
    db.prepare('update reports set status=?, action=?, admin_note=?, handled_by=?, updated_at=? where id=?').run(status, action, note, req.admin.id, now(), id);
    if (action === 'suspend') suspend(db, row.target_id, `신고 #${id} 처리: ${note || '이용 정지'}`);
    audit(req, 'report.update', 'report', id, { status, action });
    res.json({ report: db.prepare('select * from reports where id=?').get(id) });
  });

  r.get('/inquiries', requireAdmin('inquiries.view'), (req, res) => {
    res.json({ items: req.app.locals.ctx.db.prepare('select * from inquiries order by id desc limit 300').all() });
  });

  r.put('/inquiries/:id', requireAdmin('inquiries.manage'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    const status = oneOf(req.body?.status, ['new', 'in_progress', 'done'], 'status');
    if (!db.prepare('update inquiries set status=?, updated_at=? where id=?').run(status, now(), id).changes) throw new HttpError(404, 'inquiry_not_found', '문의를 찾을 수 없어요.');
    audit(req, 'inquiry.update', 'inquiry', id, { status });
    res.json({ ok: true });
  });

  r.get('/verification-codes', requireAdmin('codes.view'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    res.json({ mode: effectiveVerifyMode(db), items: listPendingCodes(db, now()) });
  });

  return r;
}
