// 조율(AI) 도중 상황이 바뀌면 더 읽지 않고 끝낸다.
// [7] 일정·장소 도구는 DB 를 읽기 전에 매번 같은 검사를 거친다: 세대 번호 + 대화방 참여자 + 서로 차단 없음 + 두 회원 모두 이용 중.
//     차단·정지면 403 (blocked·member_inactive) 로 끝내고 기본 모드 결과로 덮지 않는다.
// [8] 조율 한 번 안에서 장소 번호마다 처음 본 값을 고정한다. 나중 검색에서 같은 번호의 이름·구·종류·좌표가 다르면 409 coordinate_changed.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { dbEpoch } from '../server/db.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAgent } from '../server/ai/agent.js';
import { runTool } from '../server/ai/tools.js';
import { setSetting } from '../server/services/settings.js';
import { SLOT_KIND, venueSnapshot } from '../server/services/places.js';
import { getTodayPick, decide } from '../server/services/recommend.js';
import { processDue } from '../server/services/counterpart.js';
import { seeded, makeUser, FIXED_NOW } from './helpers.js';

async function matched(db) {
  setSetting(db, 'demo_accept_rate', 1);
  const u = makeUser(db);
  const pick = getTodayPick(db, u, FIXED_NOW).pick;
  decide(db, u, pick.candidateId, 'accept', null, FIXED_NOW, { delayMs: 0 });
  processDue(db, FIXED_NOW + 1, {});
  db.prepare('update users set availability=? where id in (?,?)').run(JSON.stringify({ sat: ['afternoon'], sun: ['evening'] }), u, pick.candidateId);
  return { u, matchId: db.prepare('select id from matches').get().id, partner: pick.candidateId };
}
const blockPartner = (db, u, partner) => db.prepare('insert into blocks(user_id, target_id, created_at) values (?,?,?)').run(partner, u, FIXED_NOW);
const suspend = (db, id) => db.prepare("update users set status='suspended' where id=?").run(id);

/** 도구를 차례로 부르는 가짜 Claude: steps 의 각 함수가 도구 호출 사이에 끼어든다. 도구가 던진 오류는 삼키고 계속 간다 (실제 실행기처럼). */
function runnerClient(script) {
  return { beta: { messages: { async toolRunner({ tools }) {
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    const out = [];
    await script(async (name, input = {}) => {
      try { const r = await byName[name].run(input); out.push([name, r]); return r; } catch (e) { out.push([name, `오류: ${e.message}`]); return null; }
    });
    return { stop_reason: 'end_turn', content: [], out };
  } } } };
}

test('[7] runTool: after a block between the two, the schedule and place tools answer 403 blocked and return nothing', async () => {
  const db = await seeded();
  const { u, matchId, partner } = await matched(db);
  const ctx = { userId: u, matchId, now: FIXED_NOW, epoch: dbEpoch(db) };
  assert.ok(runTool(db, 'compare_schedules', {}, ctx).slots.length > 0);
  blockPartner(db, u, partner);
  for (const name of ['compare_schedules', 'search_places']) {
    assert.throws(() => runTool(db, name, {}, ctx), (e) => e.status === 403 && e.code === 'blocked', name);
  }
});

test('[7] runTool: when either member is suspended, the schedule and place tools answer 403 member_inactive', async () => {
  for (const who of ['me', 'partner']) {
    const db = await seeded();
    const { u, matchId, partner } = await matched(db);
    suspend(db, who === 'me' ? u : partner);
    for (const name of ['compare_schedules', 'search_places']) {
      assert.throws(() => runTool(db, name, {}, { userId: u, matchId, now: FIXED_NOW }), (e) => e.status === 403 && e.code === 'member_inactive', `${who} ${name}`);
    }
  }
});

test('[7] runTool: a member who is not in the match is refused before anything is read (403 not_participant)', async () => {
  const db = await seeded();
  const { matchId } = await matched(db);
  const stranger = makeUser(db);
  assert.throws(() => runTool(db, 'compare_schedules', {}, { userId: stranger, matchId, now: FIXED_NOW }), (e) => e.status === 403 && e.code === 'not_participant');
});

test('[7] Claude coordinate: a block that appears between two tool calls ends the coordination with 403 blocked (not a basic-mode answer); the next tool returns no overlap', async () => {
  const db = await seeded();
  const { u, matchId, partner } = await matched(db);
  let second = 'not called';
  const client = runnerClient(async (call) => {
    assert.ok(await call('compare_schedules'), 'the first call, before the block, should work');
    blockPartner(db, u, partner);
    second = await call('compare_schedules');
  });
  const agent = createAgent({ db, apiKey: 'test-key', client });
  await assert.rejects(agent.coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) }), (e) => e.status === 403 && e.code === 'blocked');
  assert.equal(second, null, 'the second schedule tool returned a result after the block');
});

test('[7] Claude coordinate: a suspension between two tool calls ends the coordination with 403 member_inactive', async () => {
  const db = await seeded();
  const { u, matchId, partner } = await matched(db);
  const client = runnerClient(async (call) => {
    await call('compare_schedules');
    suspend(db, partner);
    await call('search_places');
  });
  const agent = createAgent({ db, apiKey: 'test-key', client });
  await assert.rejects(agent.coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) }), (e) => e.status === 403 && e.code === 'member_inactive');
});

test('[7] Claude coordinate: a block that appears after the last tool call (while the model is still answering) is also caught before anything is returned', async () => {
  const db = await seeded();
  const { u, matchId, partner } = await matched(db);
  const client = runnerClient(async (call) => {
    await call('compare_schedules');
    await call('search_places');
    blockPartner(db, u, partner); // 도구를 더 부르지 않고 모델이 답을 마무리하는 사이
  });
  const agent = createAgent({ db, apiKey: 'test-key', client });
  await assert.rejects(agent.coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) }), (e) => e.status === 403 && e.code === 'blocked');
});

/**
 * 실제 모델처럼 도구를 쓰는 가짜 Claude: 일정 → (before) → 장소 검색 → (between) → 장소 다시 검색 → 제안.
 * 도구 결과(JSON)를 읽어 실제 시간·장소 번호로 propose_meeting 을 부른다. 도구가 던진 오류는 삼키고 계속 간다 (실제 도구 실행기처럼).
 * 제안까지 가야 결과가 기본 모드가 아니라 Claude 모드(mode 'claude')가 된다.
 */
function proposingClient({ before, between, sameKindAsBasic = false } = {}) {
  const seen = { tools: null, sched: null, firstPlaces: null, proposed: false };
  const client = { beta: { messages: { async toolRunner({ tools }) {
    seen.tools = tools;
    const by = Object.fromEntries(tools.map((t) => [t.name, t]));
    const call = async (name, input = {}) => { try { return JSON.parse(await by[name].run(input)); } catch { return null; } };
    await before?.();
    seen.sched = await call('compare_schedules');
    // sameKindAsBasic: 기본 모드가 처음 찾은 것과 같은 종류로 검색한다 (같은 장소 번호가 겹치게). 아니면 종류를 비워 검색한다 (종류가 바뀐 장소도 다시 찾게).
    const args = sameKindAsBasic ? { kind: SLOT_KIND[seen.sched.slots[0].split('|')[1]] } : {};
    seen.firstPlaces = (await call('search_places', args)).places;
    await between?.();
    await call('search_places', args);
    await by.propose_meeting.run({ slot_key: seen.sched.slots[0], venue_id: seen.firstPlaces[0].id, message: '토요일 오후에 카페에서 만나요.' });
    seen.proposed = true;
    return { stop_reason: 'end_turn', content: [] };
  } } } };
  return { client, seen };
}
const KEY_CHANGES = ["name = name || '(바뀜)'", "district = '기장군'", "kind = '산책'", 'lat = lat + 0.01', 'lng = lng + 0.01'];

test('[7] Claude coordinate: without any change the coordination ends in Claude mode with the proposed time and place', async () => {
  const db = await seeded();
  const { u, matchId } = await matched(db);
  const { client, seen } = proposingClient();
  const r = await createAgent({ db, apiKey: 'test-key', client }).coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) });
  assert.ok(seen.proposed, 'the fake model never reached propose_meeting');
  assert.equal(r.mode, 'claude');
  assert.deepEqual(r.proposal, { slotKey: seen.sched.slots[0], venueId: seen.firstPlaces[0].id });
});

test('[8] Claude coordinate: if a place number shows different name, district, kind or coordinates in a later search, the coordination ends with 409 coordinate_changed (the proposal that follows is not used)', async () => {
  for (const change of KEY_CHANGES) {
    const db = await seeded();
    const { u, matchId } = await matched(db);
    const { client, seen } = proposingClient({ between: () => db.prepare(`update venues set ${change}`).run() });
    const agent = createAgent({ db, apiKey: 'test-key', client });
    await assert.rejects(agent.coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) }), (e) => e.status === 409 && e.code === 'coordinate_changed' && e.message === '그 사이 가능 시간이나 장소가 바뀌었어요. 다시 요청해 주세요.', change);
    assert.ok(seen.proposed, `${change}: the fake model should have gone on to propose (the 409 must come from the later search)`);
  }
});

test('[8] Claude coordinate: searching again after only the description changed is fine, and the result is a Claude-mode proposal whose venueCheck is the proposed place\'s name, district, kind and coordinates', async () => {
  const db = await seeded();
  const { u, matchId } = await matched(db);
  const { client, seen } = proposingClient({ between: () => db.prepare("update venues set description = description || ' 수정'").run() });
  const r = await createAgent({ db, apiKey: 'test-key', client }).coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) });
  assert.ok(seen.proposed);
  assert.equal(r.mode, 'claude');
  assert.deepEqual(r.venueCheck, venueSnapshot(db, seen.firstPlaces[0].id));
});

test('[3] Claude coordinate: the first-seen table starts from what the basic mode saw when the coordination began, so a place that changed before Claude\'s first search is a 409 too', async () => {
  for (const change of ["name = name || '(바뀜)'", 'lat = lat + 0.01']) {
    const db = await seeded();
    const { u, matchId } = await matched(db);
    const { client } = proposingClient({ sameKindAsBasic: true, before: () => db.prepare(`update venues set ${change}`).run() });
    const agent = createAgent({ db, apiKey: 'test-key', client });
    await assert.rejects(agent.coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) }), (e) => e.status === 409 && e.code === 'coordinate_changed', change);
  }
});

test('[3] Claude coordinate: a place the basic mode saw and Claude\'s own search shows too is still a valid proposal (seeding the first-seen table must not hide it from the proposal check)', async () => {
  const db = await seeded();
  const { u, matchId } = await matched(db);
  const basic = await createAgent({ db }).coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) }); // 키가 없으면 기본 모드 결과가 그대로 나온다
  const { client, seen } = proposingClient({ sameKindAsBasic: true });
  const r = await createAgent({ db, apiKey: 'test-key', client }).coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) });
  const proposed = seen.firstPlaces[0].id;
  assert.ok(basic.places.some((p) => p.id === proposed), 'the proposed place must be one the basic mode saw (so it is in the table before Claude\'s search)');
  assert.equal(r.mode, 'claude', 'a place already in the table must still count as one of Claude\'s own search results');
  assert.equal(r.proposal.venueId, proposed);
  assert.deepEqual(r.venueCheck, venueSnapshot(db, proposed));
});

test('[3] Claude coordinate: a place only Claude\'s search shows (the basic mode did not see it) is a valid proposal too', async () => {
  const db = await seeded();
  const { u, matchId } = await matched(db);
  const basic = await createAgent({ db }).coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) });
  const basicIds = new Set(basic.places.map((p) => p.id));
  let pick = null;
  const client = { beta: { messages: { async toolRunner({ tools }) {
    const by = Object.fromEntries(tools.map((t) => [t.name, t]));
    const sched = JSON.parse(await by.compare_schedules.run({}));
    // 기본 모드가 찾은 종류가 아닌 다른 종류로 검색해, 기본 모드의 목록에 없는 장소를 고른다.
    const baseKind = SLOT_KIND[sched.slots[0].split('|')[1]];
    for (const kind of ['카페', '식당', '산책'].filter((k) => k !== baseKind)) {
      const found = JSON.parse(await by.search_places.run({ kind })).places.find((p) => !basicIds.has(p.id));
      if (found) { pick = found; break; }
    }
    await by.propose_meeting.run({ slot_key: sched.slots[0], venue_id: pick.id, message: '제안' });
    return { stop_reason: 'end_turn', content: [] };
  } } } };
  const r = await createAgent({ db, apiKey: 'test-key', client }).coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) });
  assert.ok(pick && !basicIds.has(pick.id), 'the test needs a place the basic mode did not see');
  assert.equal(r.mode, 'claude');
  assert.equal(r.proposal.venueId, pick.id);
});

// ------------------------------------------------------------------ 끝난 조율의 도구
/** 이 뒤로 만들어지는 SQL 문을 모은다 (끝난 조율의 도구가 DB 를 읽었는지 보려고). */
function recordQueries(db) {
  const seen = [];
  const original = db.prepare;
  db.prepare = function prepare(sql) { seen.push(sql); return original.call(this, sql); };
  return { seen, stop: () => { delete db.prepare; } };
}

test('[4] after the coordination returned, a tool that is still called (the runner kept going) reads nothing and refuses', async () => {
  const db = await seeded();
  const { u, matchId } = await matched(db);
  const { client, seen } = proposingClient();
  await createAgent({ db, apiKey: 'test-key', client }).coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) });
  const rec = recordQueries(db);
  try {
    for (const t of seen.tools.filter((x) => x.name !== 'propose_meeting')) {
      await assert.rejects(Promise.resolve().then(() => t.run({})), (e) => e.status === 409 && e.code === 'coordination_closed', t.name);
    }
    assert.deepEqual(rec.seen, [], 'a tool read the database after the coordination ended');
  } finally { rec.stop(); }
});

test('[4] after the 30-second timeout gave the basic-mode answer, the tools the runner still holds read nothing and refuse', async () => {
  const db = await seeded();
  const { u, matchId } = await matched(db);
  let tools = null;
  const client = { beta: { messages: { toolRunner: (args) => { tools = args.tools; return new Promise(() => {}); } } } }; // 끝나지 않는 도구 실행기
  mock.timers.enable({ apis: ['setTimeout'] });
  let r;
  const warn = console.warn;
  console.warn = () => {};
  try {
    const p = createAgent({ db, apiKey: 'test-key', client }).coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) });
    await new Promise((resolve) => setImmediate(resolve)); // 도구 실행기가 시작될 때까지
    mock.timers.tick(30000);
    r = await p;
  } finally { mock.timers.reset(); console.warn = warn; }
  assert.equal(r.mode, 'basic');
  const rec = recordQueries(db);
  try {
    for (const t of tools.filter((x) => x.name !== 'propose_meeting')) {
      await assert.rejects(Promise.resolve().then(() => t.run({})), (e) => e.status === 409 && e.code === 'coordination_closed', t.name);
    }
    assert.deepEqual(rec.seen, []);
  } finally { rec.stop(); }
});

test('[4] a coordination that fails (a block in between) also closes its tools', async () => {
  const db = await seeded();
  const { u, matchId, partner } = await matched(db);
  let tools = null;
  const client = runnerClient(async (call) => { await call('compare_schedules'); blockPartner(db, u, partner); });
  const wrapped = { beta: { messages: { toolRunner: (args) => { tools = args.tools; return client.beta.messages.toolRunner(args); } } } };
  await assert.rejects(createAgent({ db, apiKey: 'test-key', client: wrapped }).coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) }), (e) => e.code === 'blocked');
  await assert.rejects(Promise.resolve().then(() => tools.find((t) => t.name === 'compare_schedules').run({})), (e) => e.code === 'coordination_closed');
});

test('[3] the reference says what agent.js does: the first-seen table starts from the basic mode, and the final recheck is for the Claude mode', () => {
  const ref = readFileSync(join(import.meta.dirname, '..', 'docs', 'REFERENCE.md'), 'utf8');
  assert.ok(ref.includes('조율이 시작될 때 기본 모드가 본 장소 값으로 장소 번호마다 처음 본 값을 정하고'), '처음 본 값을 기본 모드가 본 값으로 시작한다고 적어야 해요');
  assert.ok(ref.includes('Claude 모드에서는 기다린 뒤 결과를 돌려주기 직전에도 한 번 더 거쳐요'), '마지막 검사는 Claude 모드만이라고 적어야 해요');
  assert.ok(!ref.includes('조율이 결과를 돌려주기 직전에도 한 번 더 거쳐요'), '옛 문장이 남았어요');
});
