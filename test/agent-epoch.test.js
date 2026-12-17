// 조율 도구와 되돌리기: 도구가 DB 를 읽기 직전마다 세대 번호를 확인한다. 달라졌으면 더 읽지 않고 409 data_changed 로 끝낸다 (되돌린 뒤의 다른 회원 정보가 외부 AI 대화로 나가지 않게).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dbEpoch, bumpDbEpoch } from '../server/db.js';
import { createAgent } from '../server/ai/agent.js';
import { runTool } from '../server/ai/tools.js';
import { setSetting } from '../server/services/settings.js';
import { getTodayPick, decide } from '../server/services/recommend.js';
import { processDue } from '../server/services/counterpart.js';
import { startApp, signupViaHttp, seeded, makeUser, FIXED_NOW } from './helpers.js';

async function matched(db) {
  setSetting(db, 'demo_accept_rate', 1);
  const u = makeUser(db);
  const pick = getTodayPick(db, u, FIXED_NOW).pick;
  decide(db, u, pick.candidateId, 'accept', null, FIXED_NOW, { delayMs: 0 });
  processDue(db, FIXED_NOW + 1, {});
  db.prepare('update users set availability=? where id in (?,?)').run(JSON.stringify({ sat: ['afternoon'], sun: ['evening'] }), u, pick.candidateId);
  return { u, matchId: db.prepare('select id from matches').get().id, partner: pick.candidateId };
}

/** 이 뒤로 만들어지는 SQL 문을 모은다 (도구가 되돌린 뒤에 DB 를 읽었는지 보려고). */
function recordQueries(db) {
  const seen = [];
  const original = db.prepare;
  db.prepare = function prepare(sql) { seen.push(sql); return original.call(this, sql); };
  return { seen, stop: () => { delete db.prepare; } };
}

/** 가짜 Claude 클라이언트: toolRunner 가 도구를 차례로 부른다. 도구가 던진 오류는 삼키고 계속 간다 (실제 도구 실행기가 오류를 모델에게 돌려주고 계속 도는 경우). */
function fakeClient(beforeTools) {
  return {
    beta: {
      messages: {
        async toolRunner({ tools }) {
          await beforeTools?.();
          const out = {};
          for (const t of tools) {
            try { out[t.name] = await t.run(t.name === 'propose_meeting' ? { slot_key: '2026-11-21|afternoon', venue_id: 1, message: '제안' } : {}); } catch (e) { out[t.name] = `오류: ${e.message}`; }
          }
          return { stop_reason: 'end_turn', content: [], out };
        },
      },
    },
  };
}

test('runTool with an epoch that no longer matches reads nothing and throws 409 data_changed (all four tools)', async () => {
  const db = await seeded();
  const { u, matchId } = await matched(db);
  const epoch = dbEpoch(db);
  bumpDbEpoch(db);
  const rec = recordQueries(db);
  try {
    for (const [name, input] of [['search_candidates', {}], ['explain_recommendation', { candidate_id: 1 }], ['compare_schedules', {}], ['search_places', {}]]) {
      assert.throws(() => runTool(db, name, input, { userId: u, matchId, now: FIXED_NOW, epoch }), (e) => e.status === 409 && e.code === 'data_changed', name);
    }
    assert.deepEqual(rec.seen, [], 'a tool read the database after the restore');
  } finally { rec.stop(); }
});

test('runTool works as before without an epoch, and with a matching one', async () => {
  const db = await seeded();
  const { u, matchId } = await matched(db);
  assert.ok(Array.isArray(runTool(db, 'compare_schedules', {}, { userId: u, matchId, now: FIXED_NOW }).slots));
  assert.ok(Array.isArray(runTool(db, 'compare_schedules', {}, { userId: u, matchId, now: FIXED_NOW, epoch: dbEpoch(db) }).slots));
});

test('Claude coordinate: a restore while the model is working ends with 409 data_changed (not a basic-mode answer), and no tool reads the database afterwards', async () => {
  const db = await seeded();
  const { u, matchId } = await matched(db);
  let rec = null;
  const agent = createAgent({ db, apiKey: 'test-key', client: fakeClient(() => { bumpDbEpoch(db); rec = recordQueries(db); }) });
  try {
    await assert.rejects(agent.coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) }), (e) => e.status === 409 && e.code === 'data_changed');
    assert.deepEqual(rec.seen, [], `a tool read the database after the restore: ${rec.seen.join(' | ')}`);
  } finally { rec?.stop(); }
});

test('Claude coordinate: a restore in the middle of the tool calls stops the later tools from reading', async () => {
  const db = await seeded();
  const { u, matchId } = await matched(db);
  let rec = null;
  let calls = 0;
  const client = {
    beta: { messages: { async toolRunner({ tools }) {
      const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
      await byName.compare_schedules.run({}); // 첫 도구는 되돌리기 전
      bumpDbEpoch(db);
      rec = recordQueries(db);
      calls += 1;
      try { await byName.search_places.run({}); } catch { /* 실행기가 삼킨다 */ }
      return { stop_reason: 'end_turn', content: [] };
    } } },
  };
  const agent = createAgent({ db, apiKey: 'test-key', client });
  try {
    await assert.rejects(agent.coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) }), (e) => e.code === 'data_changed');
    assert.equal(calls, 1);
    assert.deepEqual(rec.seen, []);
  } finally { rec?.stop(); }
});

test('Claude coordinate without a restore still works, with or without the epoch option', async () => {
  const db = await seeded();
  const { u, matchId } = await matched(db);
  const agent = createAgent({ db, apiKey: 'test-key', client: fakeClient() });
  const a = await agent.coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) });
  const b = await agent.coordinate(matchId, u, FIXED_NOW);
  for (const r of [a, b]) assert.ok(r.proposal || r.mode === 'basic');
});

test('the coordinate route hands the request-start epoch to the agent', async () => {
  const { client, close, db, app } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c);
    setSetting(db, 'demo_accept_rate', 1);
    const pick = (await c.json('GET', '/api/app/today')).body.pick.candidate.id;
    await c.json('POST', '/api/app/today/decide', { candidateId: pick, decision: 'accept' });
    const matchId = (await c.json('GET', '/api/app/matches')).body.items[0].id;
    let got;
    app.locals.ctx.agent = { ...app.locals.ctx.agent, async coordinate(_m, _u, _now, opts) { got = opts; return { proposal: null, message: '없어요', slots: [], mode: 'basic' }; } };
    const r = await c.json('POST', `/api/app/matches/${matchId}/coordinate`);
    assert.equal(r.status, 200);
    assert.equal(got?.epoch, dbEpoch(db));
  } finally { await close(); }
});
