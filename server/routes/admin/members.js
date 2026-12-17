// 회원·신고·문의·인증 코드 API (운영자)
import { Router } from 'express';
import { HttpError, int, str, oneOf } from '../../lib/http.js';
import { nextStamp } from '../../lib/stamp.js';
import { tx } from '../../db.js';
import { requireAdmin } from '../../auth/middleware.js';
import { requireBase } from '../../services/cms.js';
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

const CHANGED_MESSAGE = '그 사이 다른 곳에서 바뀌었어요. 다시 확인해 주세요.';

/** 화면이 본 줄의 기준 시각(baseUpdatedAt)이 지금 줄과 같은지 본다. 다르면 쓰지 않고 409 (읽고-확인하고-쓰는 일은 한 트랜잭션 안에서 부른다). */
function assertSeen(row, base, code) {
  if (Number(row.updated_at) !== base) throw new HttpError(409, code, CHANGED_MESSAGE);
}

/** 신고 처리가 거는 정지. 이미 정지된 회원이면 정지 사유를 건드리지 않고 { already: true } 를 돌려준다 (먼저 정지한 관리자의 사유를 덮지 않는다). 없는 회원은 404. */
function suspend(db, id, reason) {
  const current = db.prepare('select status from users where id=?').get(id);
  if (!current) throw new HttpError(404, 'user_not_found', '회원을 찾을 수 없어요.');
  if (current.status === 'suspended') return { already: true };
  db.prepare("update users set status='suspended', suspend_reason=? where id=?").run(reason, id);
  return { already: false };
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
    // 화면은 이용 중인 회원에게만 [정지] 를 보여 준다. 읽기·확인·쓰기는 한 트랜잭션: 그 사이 다른 관리자가 이미 정지했으면 앞 관리자의 이유를 덮지 않고 409.
    tx(req.app.locals.ctx.db, () => {
      const current = req.app.locals.ctx.db.prepare('select status from users where id=?').get(id);
      if (!current) throw new HttpError(404, 'user_not_found', '회원을 찾을 수 없어요.');
      if (current.status !== 'active') throw new HttpError(409, 'already_suspended', '그 사이 이미 정지된 회원이에요. 목록을 새로 읽어 주세요.');
      suspend(req.app.locals.ctx.db, id, reason);
    });
    audit(req, 'member.suspend', 'user', id, { reason });
    res.json({ ok: true });
  });

  r.post('/users/:id/unsuspend', requireAdmin('members.manage'), (req, res) => {
    const id = int(req.params.id, { min: 1, field: 'id' });
    // 화면은 정지된 회원에게만 [정지 해제] 를 보여 준다 (그 사이 이미 풀렸으면 409).
    const { db } = req.app.locals.ctx;
    tx(db, () => {
      const current = db.prepare('select status from users where id=?').get(id);
      if (!current) throw new HttpError(404, 'user_not_found', '회원을 찾을 수 없어요.');
      if (current.status === 'active') throw new HttpError(409, 'already_active', '그 사이 이미 정지가 풀린 회원이에요. 목록을 새로 읽어 주세요.');
      db.prepare("update users set status='active', suspend_reason=null where id=?").run(id);
    });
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
    const status = oneOf(req.body?.status, ['received', 'in_progress', 'done'], 'status');
    const action = req.body?.action ? oneOf(req.body.action, ['warn', 'suspend', 'dismiss'], 'action') : null;
    const note = str(req.body?.note, { max: 300, field: 'note', optional: true });
    const base = requireBase(req.body?.baseUpdatedAt); // 값 없이 통째로 덮어쓰지 않는다 (400 base_required)
    // 읽기·확인·쓰기·정지는 한 트랜잭션이다 (회원이 없어 정지가 실패하면 신고도 바뀌지 않는다).
    // 정지는 이번 저장에서 조치가 'suspend' 로 바뀔 때만 건다: 이미 'suspend' 로 처리된 신고의 메모만 고쳐 저장해도 풀어 준 정지가 다시 걸리지 않고, 그 사이 직접 정지한 이유도 덮이지 않는다.
    const { report, suspended, alreadySuspended } = tx(db, () => {
      const current = db.prepare('select * from reports where id=?').get(id);
      if (!current) throw new HttpError(404, 'report_not_found', '신고를 찾을 수 없어요.');
      assertSeen(current, base, 'report_changed');
      db.prepare('update reports set status=?, action=?, admin_note=?, handled_by=?, updated_at=? where id=?').run(status, action, note, req.admin.id, nextStamp(current, now()), id);
      const becameSuspend = action === 'suspend' && current.action !== 'suspend';
      const result = becameSuspend ? suspend(db, current.target_id, `신고 #${id} 처리: ${note || '이용 정지'}`) : null;
      return { report: db.prepare('select * from reports where id=?').get(id), suspended: Boolean(result) && !result.already, alreadySuspended: Boolean(result?.already) };
    });
    // 정지를 실제로 건 경우에는 suspended, 이미 정지 상태라 사유를 건드리지 않은 경우에는 alreadySuspended 와 회원 번호가 기록에 남는다.
    audit(req, 'report.update', 'report', id, { status, action, ...(suspended ? { suspended: true, memberId: report.target_id } : {}), ...(alreadySuspended ? { alreadySuspended: true, memberId: report.target_id } : {}) });
    res.json({ report });
  });

  r.get('/inquiries', requireAdmin('inquiries.view'), (req, res) => {
    res.json({ items: req.app.locals.ctx.db.prepare('select * from inquiries order by id desc limit 300').all() });
  });

  r.put('/inquiries/:id', requireAdmin('inquiries.manage'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const id = int(req.params.id, { min: 1, field: 'id' });
    const status = oneOf(req.body?.status, ['new', 'in_progress', 'done'], 'status');
    const base = requireBase(req.body?.baseUpdatedAt); // 값 없이 덮어쓰지 않는다 (400 base_required)
    const { updatedAt, changed } = tx(db, () => {
      const current = db.prepare('select * from inquiries where id=?').get(id);
      if (!current) throw new HttpError(404, 'inquiry_not_found', '문의를 찾을 수 없어요.');
      assertSeen(current, base, 'inquiry_changed');
      // 같은 상태로 다시 저장하면 아무것도 쓰지 않는다. updated_at 이 올라가면 '처리 완료 후 1년' 의 기준이 밀려, 완료한 지 1년이 넘은 문의가 남을 수 있다.
      // (기준값 확인은 위에서 먼저 한다: 낡은 기준값이면 같은 상태여도 409.)
      if (current.status === status) return { updatedAt: Number(current.updated_at), changed: false };
      const at = nextStamp(current, now());
      db.prepare('update inquiries set status=?, updated_at=? where id=?').run(status, at, id);
      return { updatedAt: at, changed: true };
    });
    if (changed) audit(req, 'inquiry.update', 'inquiry', id, { status });
    res.json({ ok: true, updatedAt }); // 화면은 이 값을 다음 변경의 기준값으로 쓴다
  });

  r.get('/verification-codes', requireAdmin('codes.view'), (req, res) => {
    const { db, now } = req.app.locals.ctx;
    res.json({ mode: effectiveVerifyMode(db), items: listPendingCodes(db, now()) });
  });

  return r;
}
