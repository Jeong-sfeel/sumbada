// 관리자 대시보드 통계
import { dayKey, addDays } from '../lib/time.js';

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
  };
}
