// Claude 모드 약속 조율: 모델이 쓴 문장(message)이 고른 장소(venue_id)와 어긋나면 그 글을 쓰지 않고 기본 문장을 쓴다.
//  - 문장에 고른 장소의 이름이 들어 있으면 그대로 쓴다.
//  - 이름이 없거나 다른 장소 이름만 있거나 비어 있으면 기본 문장(fb.coordinateMessage)을 쓴다. 기본 문장에는 고른 장소의 이름이 들어 있다.
//  - 이름 확인은 화면에 나갈 글(300자까지 자른 글)에 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dbEpoch } from '../server/db.js';
import { createAgent } from '../server/ai/agent.js';
import { setSetting } from '../server/services/settings.js';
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
  return { u, matchId: db.prepare('select id from matches').get().id };
}

/**
 * 가짜 Claude: 일정과 장소를 찾은 뒤 장소 둘을 골라 낸다 (chosen = 제안할 장소, other = 같은 검색 결과의 다른 장소).
 * words(chosen, other) 가 돌려준 글을 propose_meeting 의 message 로 보낸다.
 */
async function coordinateWith(words) {
  const db = await seeded();
  const { u, matchId } = await matched(db);
  const seen = {};
  const client = { beta: { messages: { async toolRunner({ tools }) {
    const by = Object.fromEntries(tools.map((t) => [t.name, t]));
    const sched = JSON.parse(await by.compare_schedules.run({}));
    const places = JSON.parse(await by.search_places.run({})).places;
    seen.chosen = places[0];
    seen.other = places.find((p) => !p.name.includes(places[0].name) && !places[0].name.includes(p.name));
    seen.text = words(seen.chosen, seen.other);
    await by.propose_meeting.run({ slot_key: sched.slots[0], venue_id: seen.chosen.id, message: seen.text });
    return { stop_reason: 'end_turn', content: [] };
  } } } };
  const r = await createAgent({ db, apiKey: 'test-key', client }).coordinate(matchId, u, FIXED_NOW, { epoch: dbEpoch(db) });
  return { r, seen };
}

test('the model sentence names the chosen place: that sentence is shown as it is', async () => {
  const { r, seen } = await coordinateWith((chosen) => `토요일 오후에 ${chosen.name}에서 만나 보면 어때요? 편하게 이야기하기 좋아요.`);
  assert.equal(r.mode, 'claude');
  assert.equal(r.proposal.venueId, seen.chosen.id);
  assert.equal(r.message, seen.text);
});

test('the model sentence names only another place: the fallback sentence is shown, and it names the chosen place', async () => {
  const { r, seen } = await coordinateWith((_chosen, other) => `토요일 오후에 ${other.name}에서 만나요.`);
  assert.ok(seen.other, 'the test needs a second place whose name does not contain the chosen one');
  assert.ok(!seen.text.includes(seen.chosen.name));
  assert.equal(r.mode, 'claude');
  assert.equal(r.proposal.venueId, seen.chosen.id);
  assert.notEqual(r.message, seen.text);
  assert.ok(r.message.includes(seen.chosen.name), r.message);
  assert.ok(!r.message.includes(seen.other.name), r.message);
});

test('the model sentence names no place at all: the fallback sentence is shown, and it names the chosen place', async () => {
  const { r, seen } = await coordinateWith(() => '토요일 오후에 카페에서 만나요.');
  assert.equal(r.mode, 'claude');
  assert.notEqual(r.message, seen.text);
  assert.ok(r.message.includes(seen.chosen.name), r.message);
});

test('an empty model sentence: the fallback sentence is shown (as before)', async () => {
  const { r, seen } = await coordinateWith(() => '   ');
  assert.equal(r.mode, 'claude');
  assert.ok(r.message.includes(seen.chosen.name), r.message);
});

test('the name check is made on the text that is shown: a name that only appears after the 300-character cut does not count', async () => {
  const { r, seen } = await coordinateWith((chosen) => `${'가'.repeat(300)} ${chosen.name}`);
  assert.equal(r.mode, 'claude');
  assert.ok(r.message.includes(seen.chosen.name), r.message);
  assert.ok(!r.message.startsWith('가'), 'the over-long sentence without the name inside the first 300 characters must not be used');
});
