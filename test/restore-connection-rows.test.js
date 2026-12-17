// 회원 포함 백업 되돌리기의 연결 줄·장부 줄 검사 (확정 전).
// 거절 (400, 연결·장부·회원·매칭 줄은 그대로): 장부가 연결 줄에서 계산한 장부와 다름, 견적 금액이 0 이상의 정수가 아님 또는 free 인데 0 이 아님,
// waiting 줄에서 누른 쪽의 견적 (종류·금액) 이 비어 있음, connected 가 아닌 줄에 두 누름이 다 있음 (백업의 설정에서 요금이 꺼져 있어도),
// 누름 수가 0 이상의 정수가 아님, 회차가 1 이상의 정수가 아님, 마감·만든 시각이 정수가 아님, 누른 시각·연결 시각이 비었거나 정수인 것이 아님.
// 거절 (400 '표 내용이 깨진', 회원·연결·장부 줄은 그대로): 회원의 is_demo 가 정수 0·1 이 아님 ('', 'x', 2, 1.5. null·true 는 넣을 때 실패해 400).
// 거절 (400 '읽을 수 없는 행', DB 그대로, 그 뒤 백업 만들기와 되돌리기가 됨): node:sqlite 가 다시 읽지 못하는 정수 (2^53) 가 든 연결 줄·장부 줄·매칭 줄,
// 회원 정보가 없는 백업의 홈페이지 판 줄.
// 받아들임: 앱의 길 (createMatch·pressConnect·cancelConnect·요금 끄기·회원 정지) 로 만든 DB 의 회원 포함 백업, 누름 수 열이 없는 연결 줄 (0 으로 들어감),
// 되돌린 뒤 앱의 길 (마감·누르기·취소·다시 열기·설정 저장과 같은 두 쓰기로 요금 끄기·요금이 꺼진 내용 백업 되돌리기) 을 거친 상태의 회원 포함 백업.
// [소스 확인] 연결 줄 검사를 외래 키 검사 뒤와 요금 끄기 규칙 뒤에 한 번씩 부르고, 그 뒤에 넣은 표를 읽어 보며, 데이터 표시 갱신·이미지 파일 쓰기·확정은 그 뒤다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildBackup, restoreBackup } from '../server/services/backup.js';
import { createMatch, findMatch } from '../server/services/matching.js';
import { setSetting } from '../server/services/settings.js';
import { connectionView, pressConnect, cancelConnect, openAllOnFeeOff, enforceFeeOffRule } from '../server/services/connections.js';
import { seeded, makeUser, enableFee, FIXED_NOW } from './helpers.js';

const T0 = FIXED_NOW;
const DAY = 86400000;
const F = { gender: 'F', seeking: 'M' };
const BROKEN_CONNECTION = '연결 기록이 어긋난 백업이라 되돌리지 않았어요.';
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'sumbada-conn-rows-'));
  for (const sub of ['uploads/media', 'uploads/profile', 'backups']) mkdirSync(join(d, sub), { recursive: true });
  return { uploadsDir: join(d, 'uploads'), backupsDir: join(d, 'backups') };
};
const rows = (db, table) => db.prepare(`select * from ${table} order by rowid`).all().map((r) => ({ ...r }));
const rowOf = (db, matchId) => ({ ...db.prepare('select * from connections where match_id=?').get(matchId) });
const press = (db, m, userId, now) => {
  const v = connectionView(db, m, userId, now);
  return pressConnect(db, m, userId, { status: v.status, pressed: v.pressed, quote: v.quote }, now);
};
const cancel = (db, m, userId, now) => {
  const v = connectionView(db, m, userId, now);
  return cancelConnect(db, m, userId, { status: v.status, pressed: v.pressed, pressSeq: v.pressSeq }, now);
};

/**
 * 요금을 켠 DB 를 앱의 길로 만든다:
 * 요금을 꺼서 열린 줄 (그 전에 한쪽이 누름, 장부 없음), 연결됨 (장부 2줄), 기다림 (user_a 쪽이 누름 / user_b 쪽이 누름), 닫힘,
 * 가상 상대와의 체험 연결 (장부 1줄, trial=1), 다시 연 회차 (회차 2, 한쪽이 누름), 다시 연 사람이 취소한 회차 2 줄 (누름 없음),
 * 누른 뒤 상대가 정지된 기다림 줄.
 */
async function mixed() {
  const db = await seeded(); enableFee(db);
  const dirs = tmp();
  const a = makeUser(db); const b = makeUser(db, F); const c = makeUser(db, F); const d = makeUser(db, F); const e = makeUser(db, F);
  const f = makeUser(db, F); const g = makeUser(db); const h = makeUser(db, F); const i = makeUser(db, F); const k = makeUser(db, F);
  const demo = makeUser(db, { ...F, is_demo: 1 });
  const opened = createMatch(db, a, e, T0 - DAY);
  press(db, findMatch(db, a, e), a, T0 - DAY);
  setSetting(db, 'connection_fee_enabled', false); openAllOnFeeOff(db, T0 - DAY + 1); setSetting(db, 'connection_fee_enabled', true);
  const connected = createMatch(db, a, b, T0);
  press(db, findMatch(db, a, b), a, T0); press(db, findMatch(db, a, b), b, T0);
  const waiting = createMatch(db, a, c, T0);
  press(db, findMatch(db, a, c), a, T0);
  const waitingOther = createMatch(db, a, f, T0);
  press(db, findMatch(db, a, f), f, T0);
  const expired = createMatch(db, a, d, T0 - 3 * DAY);
  const trial = createMatch(db, a, demo, T0);
  press(db, findMatch(db, a, demo), a, T0);
  connectionView(db, findMatch(db, a, d), a, T0); // 마감을 적용해 닫힘으로
  const reopened = createMatch(db, g, h, T0 - 3 * DAY);
  press(db, findMatch(db, g, h), g, T0); // 닫힌 줄을 다시 연다 (회차 2)
  const reopenCancelled = createMatch(db, g, i, T0 - 4 * DAY);
  press(db, findMatch(db, g, i), g, T0);
  cancel(db, findMatch(db, g, i), g, T0 + 1);
  const suspended = createMatch(db, a, k, T0);
  press(db, findMatch(db, a, k), a, T0);
  db.prepare("update users set status='suspended', suspend_reason='시험' where id=?").run(k); // 관리자 정지와 같은 쓰기
  const st = (id) => { const r = rowOf(db, id); return [r.status, r.round, r.a_pressed_at !== null, r.b_pressed_at !== null, r.a_press_seq, r.b_press_seq]; };
  assert.deepEqual(
    [opened, connected, waiting, waitingOther, expired, trial, reopened, reopenCancelled, suspended].map(st),
    [['connected', 1, true, false, 1, 0], ['connected', 1, true, true, 1, 1], ['waiting', 1, true, false, 1, 0], ['waiting', 1, false, true, 0, 1], ['expired', 1, false, false, 0, 0],
      ['connected', 1, true, true, 1, 1], ['waiting', 2, true, false, 1, 0], ['waiting', 2, false, false, 1, 0], ['waiting', 1, true, false, 1, 0]],
  );
  const full = buildBackup(db, { includeMembers: true, uploadsDir: dirs.uploadsDir }, T0 + 2);
  return { db, ...dirs, full, a, b, c, d, e, f, g, h, i, demo, opened, connected, waiting, waitingOther, expired, trial, reopened, reopenCancelled };
}

const clone = (v) => JSON.parse(JSON.stringify(v));
/** 백업의 설정에서 연결 요금을 끈다. */
const feeOff = (b) => { b.tables.app_settings.find((r) => r.key === 'connection_fee_enabled').value = 'false'; };
const sideOf = (backup, matchId, userId) => (backup.tables.matches.find((m) => m.id === matchId).user_a === userId ? 'a' : 'b');

test('a member backup of a database made through the app paths (fee-off-opened, connected, waiting on either side, expired, trial, reopened round, reopened then cancelled, a suspended partner) is restored with its connection and payment rows as they were', async () => {
  const s = await mixed();
  const before = { connections: rows(s.db, 'connections'), payments: rows(s.db, 'connection_payments') };
  assert.equal(before.payments.length, 3);
  s.db.prepare('delete from connection_payments').run();
  const r = restoreBackup(s.db, s.full, { uploadsDir: s.uploadsDir, backupsDir: s.backupsDir }, T0 + 1000);
  assert.ok(r.restoredTables.includes('connection_payments'));
  assert.deepEqual(rows(s.db, 'connections'), before.connections);
  assert.deepEqual(rows(s.db, 'connection_payments'), before.payments);
});

test('restore refuses (400 invalid_backup) payments that differ from those computed from the connection rows, a quote amount that is not a whole number of 0 or more (or not 0 for free), and a waiting press without its quote (either side), with the fee on or off in the backup settings; the connection, payment, user and match rows stay as they were', async () => {
  const s = await mixed();
  const payOf = (b, matchId, userId) => b.tables.connection_payments.find((p) => p.match_id === matchId && p.user_id === userId);
  const connRow = (b, matchId) => b.tables.connections.find((c) => c.match_id === matchId);
  const cases = {
    'a payment of a member who is not in that match': (b) => { payOf(b, s.connected, s.a).user_id = s.c; },
    'a payment on a waiting match': (b) => { payOf(b, s.connected, s.a).match_id = s.waiting; },
    'a payment on an expired match': (b) => { payOf(b, s.connected, s.a).match_id = s.expired; },
    'a payment on a match without a connection row': (b) => { b.tables.connections = b.tables.connections.filter((c) => c.match_id !== s.connected); },
    'a payment on the fee-off-opened match': (b) => { payOf(b, s.connected, s.a).match_id = s.opened; },
    'a payment of a demo profile': (b) => {
      const id = Math.max(...b.tables.connection_payments.map((p) => p.id)) + 1;
      b.tables.connection_payments.push({ id, match_id: s.trial, user_id: s.demo, kind: 'free', amount: 0, trial: 0, mock: 1, created_at: T0 });
    },
    'trial=1 on a payment whose partner is a real member': (b) => { payOf(b, s.connected, s.a).trial = 1; },
    'trial=0 on a payment whose partner is a demo profile': (b) => { payOf(b, s.trial, s.a).trial = 0; },
    'mock=0 on a payment': (b) => { payOf(b, s.connected, s.a).mock = 0; },
    'a connected pair of real members with only one payment': (b) => { b.tables.connection_payments = b.tables.connection_payments.filter((p) => !(p.match_id === s.connected && p.user_id === s.b)); },
    'a connected trial with no payment': (b) => { b.tables.connection_payments = b.tables.connection_payments.filter((p) => p.match_id !== s.trial); },
    'a payment whose kind and amount differ from that side\'s quote': (b) => { Object.assign(payOf(b, s.connected, s.a), { kind: 'paid', amount: 4900 }); },
    'a payment whose amount alone differs from that side\'s quote': (b) => {
      const side = sideOf(b, s.connected, s.a);
      Object.assign(connRow(b, s.connected), { [`${side}_quote_kind`]: 'paid', [`${side}_quote_amount`]: 4900 });
      Object.assign(payOf(b, s.connected, s.a), { kind: 'paid', amount: 3900 });
    },
    'a quote and payment amount below 0': (b) => {
      const side = sideOf(b, s.connected, s.a);
      Object.assign(connRow(b, s.connected), { [`${side}_quote_kind`]: 'paid', [`${side}_quote_amount`]: -100 });
      Object.assign(payOf(b, s.connected, s.a), { kind: 'paid', amount: -100 });
    },
    'a quote amount that is not a whole number': (b) => { connRow(b, s.waiting)[`${sideOf(b, s.waiting, s.a)}_quote_amount`] = 4900.5; },
    'a quote amount that is text': (b) => { connRow(b, s.waiting)[`${sideOf(b, s.waiting, s.a)}_quote_amount`] = 'x'; },
    'a free quote with an amount other than 0': (b) => { Object.assign(connRow(b, s.waiting), { [`${sideOf(b, s.waiting, s.a)}_quote_kind`]: 'free', [`${sideOf(b, s.waiting, s.a)}_quote_amount`]: 4900 }); },
    'a waiting press without a quote kind': (b) => { connRow(b, s.waiting)[`${sideOf(b, s.waiting, s.a)}_quote_kind`] = null; },
    'a waiting press without a quote amount': (b) => { connRow(b, s.waiting)[`${sideOf(b, s.waiting, s.a)}_quote_amount`] = null; },
    'a waiting press on the other side without a quote': (b) => {
      const row = connRow(b, s.waiting);
      const mine = sideOf(b, s.waiting, s.a); const other = mine === 'a' ? 'b' : 'a';
      Object.assign(row, { [`${other}_pressed_at`]: row[`${mine}_pressed_at`], [`${mine}_pressed_at`]: null, [`${mine}_quote_kind`]: null, [`${mine}_quote_amount`]: null });
    },
  };
  const state = () => JSON.stringify([rows(s.db, 'connections'), rows(s.db, 'connection_payments'), rows(s.db, 'users').length, rows(s.db, 'matches').length]);
  s.db.prepare("update connections set status='expired' where match_id=?").run(s.waiting); // 지금 DB 를 백업과 다르게 해 둔다 (되돌려졌으면 드러난다)
  const before = state();
  const accepted = [];
  for (const [label, edit] of Object.entries(cases).flatMap(([l, e]) => [[l, e], [`${l} (fee off)`, (b) => { e(b); feeOff(b); }]])) {
    const b = clone(s.full);
    edit(b);
    try {
      restoreBackup(s.db, b, { uploadsDir: s.uploadsDir, backupsDir: s.backupsDir }, T0 + 1000);
      accepted.push(label);
      // 받아들여졌으면 처음 백업으로 되돌려 다음 경우를 같은 DB 에서 본다
      restoreBackup(s.db, s.full, { uploadsDir: s.uploadsDir, backupsDir: s.backupsDir }, T0 + 1000);
      s.db.prepare("update connections set status='expired' where match_id=?").run(s.waiting);
    } catch (e) {
      assert.ok(e.status === 400 && e.code === 'invalid_backup' && e.message === BROKEN_CONNECTION, `${label}: ${e.status} ${e.message}`);
      assert.equal(state(), before, `${label}: the connection, payment, user and match rows are unchanged`);
    }
  }
  assert.deepEqual(accepted, [], 'every case is refused');
});

test('restore refuses two presses on a row that is not connected (waiting with the fee on, waiting or expired with the fee off in the backup settings, expired), a press count that is not a whole number of 0 or more, a round that is not a whole number of 1 or more, a deadline or created time that is not a whole number, and a press or connected time that is neither empty nor a whole number; the rows and settings stay as they were', async () => {
  const s = await mixed();
  const connRow = (b, matchId) => b.tables.connections.find((c) => c.match_id === matchId);
  const bothPressed = (b, matchId) => {
    const row = connRow(b, matchId);
    for (const side of ['a', 'b']) Object.assign(row, { [`${side}_pressed_at`]: T0, [`${side}_quote_kind`]: 'free', [`${side}_quote_amount`]: 0, [`${side}_press_seq`]: 1 });
  };
  const cases = {
    'two presses with both quotes on a waiting row (fee on)': (b) => bothPressed(b, s.waiting),
    'two presses with both quotes on a waiting row (fee off in the backup settings)': (b) => { bothPressed(b, s.waiting); feeOff(b); },
    'two presses on an expired row (fee on)': (b) => bothPressed(b, s.expired),
    'two presses on an expired row (fee off in the backup settings)': (b) => { bothPressed(b, s.expired); feeOff(b); },
    'a press count that is not a whole number': (b) => { connRow(b, s.waiting).a_press_seq = 1.5; },
    'a press count that is text': (b) => { connRow(b, s.waiting).b_press_seq = 'x'; },
    'a press count below 0': (b) => { connRow(b, s.connected).b_press_seq = -1; },
    'a round of 0': (b) => { connRow(b, s.waiting).round = 0; },
    'a round that is text': (b) => { connRow(b, s.waiting).round = 'x'; },
    'a round that is not a whole number': (b) => { connRow(b, s.waiting).round = 1.5; },
    'a deadline that is text': (b) => { connRow(b, s.waiting).deadline_at = 'x'; },
    'a deadline that is not a whole number': (b) => { connRow(b, s.waiting).deadline_at = T0 + 0.5; },
    'a created time that is text': (b) => { connRow(b, s.expired).created_at = 'x'; },
    'a created time that is not a whole number': (b) => { connRow(b, s.expired).created_at = T0 + 0.5; },
    'a press time that is text': (b) => { connRow(b, s.waiting)[`${sideOf(b, s.waiting, s.a)}_pressed_at`] = 'x'; },
    'a press time that is not a whole number': (b) => { connRow(b, s.waiting)[`${sideOf(b, s.waiting, s.a)}_pressed_at`] = T0 + 0.5; },
    'a connected time that is text': (b) => { connRow(b, s.connected).connected_at = 'x'; },
    'a connected time that is not a whole number': (b) => { connRow(b, s.connected).connected_at = T0 + 0.5; },
  };
  const state = () => JSON.stringify([rows(s.db, 'connections'), rows(s.db, 'connection_payments'), rows(s.db, 'app_settings'), rows(s.db, 'users').length, rows(s.db, 'matches').length]);
  s.db.prepare("update connections set status='expired' where match_id=?").run(s.waiting); // 지금 DB 를 백업과 다르게 해 둔다 (되돌려졌으면 드러난다)
  const before = state();
  const accepted = [];
  for (const [label, edit] of Object.entries(cases)) {
    const b = clone(s.full);
    edit(b);
    try {
      restoreBackup(s.db, b, { uploadsDir: s.uploadsDir, backupsDir: s.backupsDir }, T0 + 1000);
      accepted.push(label);
      restoreBackup(s.db, s.full, { uploadsDir: s.uploadsDir, backupsDir: s.backupsDir }, T0 + 1000);
      s.db.prepare("update connections set status='expired' where match_id=?").run(s.waiting);
    } catch (e) {
      assert.ok(e.status === 400 && e.code === 'invalid_backup' && e.message === BROKEN_CONNECTION, `${label}: ${e.status} ${e.message}`);
      assert.equal(state(), before, `${label}: the connection, payment, settings, user and match rows are unchanged`);
    }
  }
  assert.deepEqual(accepted, [], 'every case is refused');
});

const BROKEN_TABLE = '표 내용이 깨진 백업이라 되돌리지 않았어요.';

test('restore refuses a member whose is_demo is not the whole number 0 or 1 (\'\', \'x\', 2, 1.5 with the table-content message; null and true fail on insert); 0 and 1 pass; the user, connection and payment rows stay as they were', async () => {
  const s = await mixed();
  const dirs = { uploadsDir: s.uploadsDir, backupsDir: s.backupsDir };
  // 매칭이 없는 회원: 값을 바꿔도 연결 줄·장부 계산이 달라지지 않는다 (지금 규칙이 다른 까닭으로 거절하지 않게)
  const loneOf = (b) => b.tables.users.find((u) => !b.tables.matches.some((m) => m.user_a === u.id || m.user_b === u.id));
  const state = () => JSON.stringify(['users', 'connections', 'connection_payments'].map((t) => rows(s.db, t)));
  const before = state();
  const outcomes = {};
  const expected = {};
  for (const [label, value, want] of [["''", '', BROKEN_TABLE], ["'x'", 'x', BROKEN_TABLE], ['2', 2, BROKEN_TABLE], ['1.5', 1.5, BROKEN_TABLE], ['null', null, 'any'], ['true', true, 'any'], ['0', 0, 'accepted'], ['1', 1, 'accepted']]) {
    const b = clone(s.full);
    loneOf(b).is_demo = value;
    expected[label] = want;
    try {
      restoreBackup(s.db, b, dirs, T0 + 1000);
      outcomes[label] = 'accepted';
      restoreBackup(s.db, s.full, dirs, T0 + 1000); // 받아들여졌으면 처음 백업으로 되돌려 다음 값을 같은 DB 에서 본다
      assert.equal(state(), before, `${label}: back to the first backup`);
    } catch (e) {
      outcomes[label] = e.status === 400 && e.code === 'invalid_backup' ? (want === 'any' ? 'any' : e.message) : `${e.status} ${e.message}`;
      assert.equal(state(), before, `${label}: the user, connection and payment rows are unchanged`);
    }
  }
  assert.deepEqual(outcomes, expected);
});

const UNREADABLE_ROW = '읽을 수 없는 행이 든 백업이라 되돌리지 않았어요.';
// 자바스크립트 수로는 2^53 과 같다 (JSON 의 9007199254740993 도 이 값으로 읽힌다). node:sqlite 는 2^53 - 1 보다 큰 정수를 읽지 못한다.
const TOO_BIG = 2 ** 53 + 1;

test('restore refuses (400 invalid_backup, the unreadable-row message) a backup with an integer node:sqlite cannot read back (2^53) in a press count, a waiting quote amount, a deadline, a payment amount with the same quote, a match time, or a homepage version time in a backup without members; the rows stay as they were and a new backup is made and restored after it', async () => {
  const outcomes = {};
  const cases = {
    'a press count': (s, b) => { b.tables.connections.find((c) => c.match_id === s.waiting).b_press_seq = TOO_BIG; },
    'a quote amount on a waiting press': (s, b) => {
      Object.assign(b.tables.connections.find((c) => c.match_id === s.waiting), { [`${sideOf(b, s.waiting, s.a)}_quote_kind`]: 'paid', [`${sideOf(b, s.waiting, s.a)}_quote_amount`]: TOO_BIG });
    },
    'a deadline': (s, b) => { b.tables.connections.find((c) => c.match_id === s.waiting).deadline_at = TOO_BIG; },
    'a payment amount with the same quote on the connected row': (s, b) => {
      Object.assign(b.tables.connections.find((c) => c.match_id === s.connected), { [`${sideOf(b, s.connected, s.a)}_quote_kind`]: 'paid', [`${sideOf(b, s.connected, s.a)}_quote_amount`]: TOO_BIG });
      Object.assign(b.tables.connection_payments.find((p) => p.match_id === s.connected && p.user_id === s.a), { kind: 'paid', amount: TOO_BIG });
    },
    'a match time': (s, b) => { b.tables.matches.find((m) => m.id === s.connected).created_at = TOO_BIG; },
    'a homepage version time in a backup without members': (s, b) => {
      for (const t of Object.keys(b.tables)) if (!['content_draft', 'content_versions', 'site_state', 'venues', 'app_settings', 'media', 'posts', 'post_revisions'].includes(t)) delete b.tables[t];
      b.tables.content_versions[0].created_at = TOO_BIG;
    },
  };
  for (const [label, edit] of Object.entries(cases)) {
    const s = await mixed();
    const dirs = { uploadsDir: s.uploadsDir, backupsDir: s.backupsDir };
    const state = () => JSON.stringify(['connections', 'connection_payments', 'matches', 'content_versions'].map((t) => rows(s.db, t)));
    const before = state();
    const b = clone(s.full);
    edit(s, b);
    try {
      restoreBackup(s.db, b, dirs, T0 + 1000);
      outcomes[label] = 'accepted';
      continue;
    } catch (e) {
      if (!(e.status === 400 && e.code === 'invalid_backup' && e.message === UNREADABLE_ROW)) { outcomes[label] = `${e.status} ${e.message}`; continue; }
    }
    assert.equal(state(), before, `${label}: the rows are unchanged`);
    const fresh = buildBackup(s.db, { includeMembers: true, uploadsDir: s.uploadsDir }, T0 + 2000);
    restoreBackup(s.db, fresh, dirs, T0 + 3000);
    assert.equal(state(), before, `${label}: a backup made after the refusal restores`);
    outcomes[label] = 'refused';
  }
  assert.deepEqual(outcomes, Object.fromEntries(Object.keys(cases).map((l) => [l, 'refused'])));
});

test('connection rows without the press count columns are restored with both counts 0 and every other value as it was', async () => {
  const s = await mixed();
  const b = clone(s.full);
  for (const row of b.tables.connections) { delete row.a_press_seq; delete row.b_press_seq; }
  restoreBackup(s.db, b, { uploadsDir: s.uploadsDir, backupsDir: s.backupsDir }, T0 + 1000);
  const after = rows(s.db, 'connections');
  assert.equal(after.length, s.full.tables.connections.length);
  assert.deepEqual(after.map((r) => [r.a_press_seq, r.b_press_seq]), after.map(() => [0, 0]));
  assert.deepEqual(after.map(({ a_press_seq, b_press_seq, ...rest }) => rest), b.tables.connections);
});

test('after restoring, app actions (expiry, press, cancel, reopen, turning the fee off with setSetting + enforceFeeOffRule in one transaction, a fee-off content restore) and a member backup with the fee off each leave a state whose member backup restores again with the same connection and payment rows', async () => {
  const s = await mixed();
  const db = s.db;
  const dirs = { uploadsDir: s.uploadsDir, backupsDir: s.backupsDir };
  const m = (x, y) => findMatch(db, x, y);
  const roundTrip = (label, now) => {
    const bk = buildBackup(db, { includeMembers: true, uploadsDir: s.uploadsDir }, now);
    const before = [rows(db, 'connections'), rows(db, 'connection_payments')];
    restoreBackup(db, bk, dirs, now + 1);
    assert.deepEqual([rows(db, 'connections'), rows(db, 'connection_payments')], before, label);
  };
  restoreBackup(db, s.full, dirs, T0 + 10);
  roundTrip('right after the restore', T0 + 20);
  press(db, m(s.a, s.c), s.c, T0 + 30); // 한쪽이 눌러 둔 기다림 줄에 상대가 누른다 → 연결 + 장부
  assert.equal(rowOf(db, s.waiting).status, 'connected');
  roundTrip('after a press that connects', T0 + 40);
  cancel(db, m(s.a, s.f), s.f, T0 + 50);
  press(db, m(s.g, s.i), s.i, T0 + 60); // 다시 연 사람이 취소한 줄을 상대가 다시 연다 (회차 3)
  assert.equal(rowOf(db, s.reopenCancelled).round, 3);
  roundTrip('after a cancel and a reopen', T0 + 70);
  connectionView(db, m(s.a, s.d), s.a, T0 + 10 * DAY); // 마감: 기다리는 줄이 모두 닫힌다
  assert.equal(rowOf(db, s.reopened).status, 'expired');
  press(db, m(s.a, s.d), s.a, T0 + 10 * DAY); // 닫힌 줄을 다시 연다
  roundTrip('after the expiry and a reopen', T0 + 10 * DAY + 10);
  // 설정 저장으로 요금을 끈다 (관리자 설정 저장과 같은 두 쓰기를 같은 거래에서)
  db.exec('BEGIN');
  setSetting(db, 'connection_fee_enabled', false);
  assert.ok(enforceFeeOffRule(db, T0 + 10 * DAY + 20) > 0);
  db.exec('COMMIT');
  roundTrip('after turning the fee off with setSetting + enforceFeeOffRule', T0 + 10 * DAY + 30);
  // 요금을 다시 켜고 기다림·닫힘 줄을 새로 만든 뒤, 요금이 꺼진 내용 백업을 되돌린다
  setSetting(db, 'connection_fee_enabled', true);
  const offContent = buildBackup(db, { includeMembers: false, uploadsDir: s.uploadsDir }, T0 + 10 * DAY + 40);
  feeOff(offContent);
  const n1 = makeUser(db); const n2 = makeUser(db, F); const n3 = makeUser(db, F);
  createMatch(db, n1, n2, T0 + 10 * DAY + 50);
  press(db, m(n1, n2), n1, T0 + 10 * DAY + 50);
  createMatch(db, n1, n3, T0 + 6 * DAY);
  connectionView(db, m(n1, n3), n1, T0 + 10 * DAY + 60);
  assert.deepEqual([rowOf(db, m(n1, n2).id).status, rowOf(db, m(n1, n3).id).status], ['waiting', 'expired']);
  restoreBackup(db, offContent, dirs, T0 + 10 * DAY + 70);
  assert.deepEqual([rowOf(db, m(n1, n2).id).status, rowOf(db, m(n1, n3).id).status], ['connected', 'connected']);
  roundTrip('after a fee-off content restore', T0 + 10 * DAY + 80);
  // 요금이 꺼진 설정이 든 회원 포함 백업: 되돌리면 연결 전 줄이 열리고, 그 상태의 백업도 되돌려진다
  const offFull = clone(s.full);
  feeOff(offFull);
  restoreBackup(db, offFull, dirs, T0 + 10 * DAY + 90);
  assert.deepEqual(rows(db, 'connections').filter((r) => r.status !== 'connected'), []);
  roundTrip('after a member restore with the fee off', T0 + 10 * DAY + 100);
});

test('[소스 확인] restoreBackup checks the connection rows after the foreign key check and again after the fee-off rule, then reads the restored tables, before renewing the data marker, writing image files and committing', () => {
  const src = readFileSync(new URL('../server/services/backup.js', import.meta.url), 'utf8');
  const start = src.indexOf('export function restoreBackup');
  assert.ok(start >= 0, 'restoreBackup is found');
  const body = src.slice(start);
  const at = (needle, from) => { const i = body.indexOf(needle, from); assert.ok(i >= 0, `${needle} after ${from}`); return i; };
  const fk = at('PRAGMA foreign_key_check', 0);
  const first = at('checkRestoredConnections(db)', fk);
  const fee = at('enforceFeeOffRule(db, now)', first);
  const second = at('checkRestoredConnections(db)', fee);
  const read = at('checkReadable(db, order)', second);
  const marker = at('renewDataMarker(db', read);
  const write = at('writeRestoredFiles(', marker);
  at("db.exec('COMMIT')", write);
});
