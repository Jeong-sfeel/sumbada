// 관리자 대시보드 통계
import { dayKey, addDays } from '../lib/time.js';
import { tx } from '../db.js';
import { getSetting } from './settings.js';
import { expireDue } from './connections.js';

const KST = 9 * 3600000;
const keyOf = (ms) => new Date(ms + KST).toISOString().slice(0, 10);

function daily(rows, days) {
  const counts = Object.fromEntries(days.map((d) => [d, 0]));
  for (const r of rows) {
    const k = keyOf(r.t);
    if (k in counts) counts[k] += 1;
  }
  return days.map((day) => ({ day, count: counts[day] }));
}

/**
 * 연결 요금 묶음. 마감을 적용한 뒤 (expireDue) 같은 트랜잭션에서 센다.
 * 줄 상태: connected → 연결됨, expired → 닫힘, waiting 회차 1 → 기다림, waiting 회차 2 이상은 누름이 하나라도 있으면 기다림이고
 * 둘 다 없으면 닫힘 (다시 연 사람이 취소한 줄: 두 사람 모두에게 닫힘으로 보인다).
 * real / demo: 그 매칭의 두 사람 가운데 가상 프로필이 있으면 demo. 결제는 장부 줄 (사람마다 한 줄) 을 센다:
 * paid = kind 'paid' 이고 trial 0, trialPaid = kind 'paid' 이고 trial 1, free = kind 'free' 를 trial 0 (real) 과 1 (trial) 로 나눠 센 줄 수.
 */
function connectionStats(db, now) {
  return tx(db, () => {
    expireDue(db, now);
    const out = { enabled: getSetting(db, 'connection_fee_enabled') === true, waiting: { real: 0, demo: 0 }, connected: { real: 0, demo: 0 }, expired: { real: 0, demo: 0 } };
    const rows = db.prepare(`select case
        when c.status = 'connected' then 'connected'
        when c.status = 'expired' then 'expired'
        when c.round = 1 or c.a_pressed_at is not null or c.b_pressed_at is not null then 'waiting'
        else 'expired' end as shown,
      (ua.is_demo = 1 or ub.is_demo = 1) as demo, count(*) as n
      from connections c join matches m on m.id = c.match_id join users ua on ua.id = m.user_a join users ub on ub.id = m.user_b
      group by shown, demo`).all();
    for (const r of rows) out[r.shown][r.demo ? 'demo' : 'real'] += r.n;
    const pay = (where) => db.prepare(`select count(*) c, coalesce(sum(amount), 0) s from connection_payments where ${where}`).get();
    const paid = pay("kind = 'paid' and trial = 0");
    const trialPaid = pay("kind = 'paid' and trial = 1");
    out.paid = { count: paid.c, sum: paid.s };
    out.trialPaid = { count: trialPaid.c, sum: trialPaid.s };
    out.free = { real: pay("kind = 'free' and trial = 0").c, trial: pay("kind = 'free' and trial = 1").c };
    return out;
  });
}

export function getStats(db, now = Date.now()) {
  const today = dayKey(now);
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
  const since = Date.parse(`${days[0]}T00:00:00Z`) - KST;
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const avg = one('select avg(rating) a from feedback').a;
  const draftPending = one("select status from content_draft where id=1")?.status === 'pending' ? 1 : 0;
  const fb = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [String(n), 0]));
  for (const r of db.prepare('select rating, count(*) c from feedback group by rating').all()) fb[String(r.rating)] = r.c;
  const dec = { accept: 0, pass: 0, interest: 0 };
  for (const r of db.prepare('select kind, count(*) c from decisions d join users u on u.id = d.from_id where u.is_demo = 0 group by kind').all()) dec[r.kind] = r.c;
  return {
    kpis: {
      members: one('select count(*) c from users where is_demo=0').c,
      demoMembers: one('select count(*) c from users where is_demo=1').c,
      todayPicks: one('select count(*) c from daily_picks where day_key=?', today).c,
      matches: one('select count(*) c from matches').c,
      confirmed: one("select count(*) c from appointments where status in ('confirmed','done')").c,
      avgFeedback: avg === null ? null : Math.round(avg * 10) / 10,
      pendingReports: one("select count(*) c from reports where status != 'done'").c,
      pendingApprovals: draftPending + one("select count(*) c from posts where status='pending'").c,
      newInquiries: one("select count(*) c from inquiries where status='new'").c,
    },
    series: {
      signups: daily(db.prepare('select created_at t from users where is_demo=0 and created_at>=?').all(since), days),
      matches: daily(db.prepare('select created_at t from matches where created_at>=?').all(since), days),
    },
    decisions: dec,
    feedback: fb,
    connections: connectionStats(db, now),
  };
}
