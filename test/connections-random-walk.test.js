// 연결 요금과 회원 포함 백업의 무작위 걸음: 씨앗을 고정한 작은 난수 생성기로 앱의 동작을 섞고, 몇 걸음마다
// 회원 포함 백업 만들기 → 되돌리기 (성공) → 연결·장부 줄 비교 → 다시 백업 → 다시 되돌리기 (성공) 를 본다.
// 동작: 누르기 (닫힌 줄이면 다시 열기), 취소, 시각 넘기기 (마감 지남 포함), 연결 상태 읽기 (마감 적용), 요금 끄기 (설정 저장과 같은 두 쓰기) ·켜기,
// 금액·무료 횟수 바꾸기, 새 매칭 만들기. 회원: 실제 회원 다섯, 가상 프로필 하나, 매칭 뒤 정지된 상대 하나.
// 비교: 연결 줄은 모든 열, 장부 줄은 id 를 뺀 모든 열. 되돌린 설정에서 요금이 꺼져 있으면 되돌리기가 연결되지 않은 줄을 연결됨으로 바꾸므로,
// 그런 줄은 status 를 'connected', connected_at 을 되돌린 시각으로 바꿔 놓고 견준다 (이 걸음에서 요금은 설정 저장의 두 쓰기로만 끄므로 실제로는 바뀌는 줄이 없다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tx } from '../server/db.js';
import { buildBackup, restoreBackup } from '../server/services/backup.js';
import { createMatch, findMatch } from '../server/services/matching.js';
import { getSetting, setSetting } from '../server/services/settings.js';
import { connectionView, pressConnect, cancelConnect, enforceFeeOffRule } from '../server/services/connections.js';
import { seeded, makeUser, enableFee, FIXED_NOW } from './helpers.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const SEEDS = [1, 7, 42, 2026];
const STEPS = 120;
const CHECK_EVERY = 8;

/** 씨앗을 고정한 32비트 난수 생성기 (mulberry32). 0 이상 1 미만의 수를 돌려준다. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rows = (db, sql) => db.prepare(sql).all().map((r) => ({ ...r }));
const connRows = (db) => rows(db, 'select * from connections order by match_id');
const payRows = (db) => rows(db, 'select match_id, user_id, kind, amount, trial, mock, created_at from connection_payments order by match_id, user_id');

async function walk(seed) {
  const rand = rng(seed);
  const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const d = mkdtempSync(join(tmpdir(), 'sumbada-walk-'));
  for (const sub of ['uploads/media', 'uploads/profile', 'backups']) mkdirSync(join(d, sub), { recursive: true });
  const dirs = { uploadsDir: join(d, 'uploads'), backupsDir: join(d, 'backups') };
  const db = await seeded();
  enableFee(db);
  let now = FIXED_NOW;
  const reals = [makeUser(db), makeUser(db, { gender: 'F', seeking: 'M' }), makeUser(db), makeUser(db, { gender: 'F', seeking: 'M' }), makeUser(db)];
  const demo = makeUser(db, { gender: 'F', seeking: 'M', is_demo: 1 });
  const held = makeUser(db, { gender: 'F', seeking: 'M' });
  const people = [...reals, demo, held];
  createMatch(db, reals[0], demo, now);
  createMatch(db, reals[1], held, now);
  createMatch(db, reals[0], reals[1], now);
  db.prepare("update users set status='suspended', suspend_reason='시험' where id=?").run(held);
  const log = [];
  const matches = () => db.prepare('select * from matches').all();
  const sides = (m) => [m.user_a, m.user_b].filter((u) => u !== demo); // 가상 프로필은 스스로 누르지 않는다
  const expected = (e) => e.status === 403 && e.code === 'member_inactive'; // 정지된 상대와의 누르기만 거절이 정상

  const actions = {
    press() {
      const m = pick(matches());
      const u = pick(sides(m));
      const v = connectionView(db, m, u, now);
      if (!v || v.status === 'connected' || v.pressed) return `press ${m.id}/${u} skip`;
      try {
        const out = pressConnect(db, m, u, { status: v.status, pressed: v.pressed, quote: v.quote }, now);
        return `press ${m.id}/${u} ${v.status}→${out.status}`;
      } catch (e) {
        if (expected(e)) return `press ${m.id}/${u} 403`;
        throw e;
      }
    },
    cancel() {
      const m = pick(matches());
      const u = pick(sides(m));
      const v = connectionView(db, m, u, now);
      if (!v || v.status !== 'waiting' || !v.pressed) return `cancel ${m.id}/${u} skip`;
      cancelConnect(db, m, u, { status: v.status, pressed: v.pressed, pressSeq: v.pressSeq }, now);
      return `cancel ${m.id}/${u}`;
    },
    time() {
      const step = rand() < 0.5 ? int(1, 12) * HOUR : int(1, 5) * DAY;
      now += step;
      return `time +${Math.round(step / HOUR)}h`;
    },
    look() {
      const m = pick(matches());
      connectionView(db, m, pick(sides(m)), now);
      return `look ${m.id}`;
    },
    feeToggle() {
      const on = getSetting(db, 'connection_fee_enabled') === true;
      // 관리자 설정 저장과 같은 두 쓰기를 한 거래에서
      const opened = tx(db, () => { setSetting(db, 'connection_fee_enabled', !on); return enforceFeeOffRule(db, now); });
      return on ? `fee off (opened ${opened})` : 'fee on';
    },
    amount() {
      const v = pick([0, 900, 4900, 9900, 100000]);
      setSetting(db, 'connection_fee_amount', v);
      return `amount ${v}`;
    },
    freeCount() {
      const v = int(0, 3);
      setSetting(db, 'connection_free_count', v);
      return `free ${v}`;
    },
    newMatch() {
      const x = pick(people); const y = pick(people);
      if (x === y || findMatch(db, x, y) || (x === demo && y === held) || (x === held && y === demo)) return 'match skip';
      const id = createMatch(db, x, y, now);
      return `match ${id} (${x},${y})`;
    },
  };
  const weights = [['press', 6], ['cancel', 3], ['time', 3], ['look', 2], ['feeToggle', 1], ['amount', 1], ['freeCount', 1], ['newMatch', 2]];
  const total = weights.reduce((n, [, w]) => n + w, 0);
  const choose = () => { let r = rand() * total; for (const [name, w] of weights) { if ((r -= w) < 0) return name; } return 'look'; };

  const roundTrip = (step) => {
    const before = { conn: connRows(db), pay: payRows(db) };
    const restoreAt = now + 1;
    const restored = restoreBackup(db, buildBackup(db, { includeMembers: true, uploadsDir: dirs.uploadsDir }, now), dirs, restoreAt);
    const feeOff = getSetting(db, 'connection_fee_enabled') !== true;
    const want = before.conn.map((r) => (feeOff && r.status !== 'connected' ? { ...r, status: 'connected', connected_at: restoreAt } : r));
    assert.deepEqual(connRows(db), want, 'connection rows after the restore');
    assert.deepEqual(payRows(db), before.pay, 'payment rows after the restore');
    assert.equal(restored.opened, want.filter((r, i) => r !== before.conn[i]).length, 'rows the restore opened');
    const again = { conn: connRows(db), pay: payRows(db) };
    restoreBackup(db, buildBackup(db, { includeMembers: true, uploadsDir: dirs.uploadsDir }, now + 2), dirs, now + 3);
    assert.deepEqual({ conn: connRows(db), pay: payRows(db) }, again, `rows after the second restore (step ${step})`);
  };

  let checks = 0;
  for (let step = 1; step <= STEPS; step += 1) {
    const name = choose();
    try {
      log.push(`${step}:${actions[name]()}`);
      if (step % CHECK_EVERY === 0) { roundTrip(step); checks += 1; log.push(`${step}:round trip`); }
    } catch (e) {
      assert.fail(`seed ${seed}, step ${step} (${name}): ${e.status ?? ''} ${e.code ?? ''} ${e.message}\nactions: ${log.join(' | ')}`);
    }
  }
  return { checks, rows: connRows(db).length, payments: payRows(db).length, log };
}

test(`random walk (seeds ${SEEDS.join(', ')}, ${STEPS} steps each, a round trip every ${CHECK_EVERY} steps): every member backup made after app actions restores, the connection and payment rows come back as they were, and the backup made after that restores again; the walks press into a connection, reopen a closed row, cancel, refuse a suspended partner and turn the fee off`, async () => {
  const seen = { connect: 0, reopen: 0, cancel: 0, refused: 0, feeOff: 0, payments: 0 };
  for (const seed of SEEDS) {
    const r = await walk(seed);
    assert.equal(r.checks, Math.floor(STEPS / CHECK_EVERY), `seed ${seed}: round trips`);
    const has = (re) => r.log.filter((l) => re.test(l)).length;
    seen.connect += has(/→connected$/);
    seen.reopen += has(/press \S+ expired→waiting$/);
    seen.cancel += has(/cancel \d+\/\d+$/);
    seen.refused += has(/press \S+ 403$/);
    seen.feeOff += has(/fee off/);
    seen.payments += r.payments;
  }
  for (const [k, n] of Object.entries(seen)) assert.ok(n > 0, `the walks never did: ${k} (${JSON.stringify(seen)})`);
});
