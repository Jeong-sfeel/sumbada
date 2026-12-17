// 홈페이지 기본 내용(시드)의 두 문장은 연결 요금이 켜져 있어도 꺼져 있어도 참이어야 한다:
// 요금이 켜져 있으면 매칭 직후에는 대화방이 잠겨 있으므로 '매칭되면 대화를 시작' 처럼 순서를 말하지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SITE_DOC } from '../server/seed/site-content.js';

const section = (type) => DEFAULT_SITE_DOC.sections.find((s) => s.type === type);

test('the "서로 마음 확인" step says the chat happens on the site, without saying it starts on matching', () => {
  const step = section('steps').data.items.find((x) => x.title === '서로 마음 확인');
  assert.ok(step, 'the step exists');
  assert.equal(step.desc, '서로 수락하거나 관심을 보내면 매칭! 대화는 사이트 안에서 해요.');
});

test('the FAQ answer about the meeting place starts from the chat room, without "매칭 후"', () => {
  const item = section('faq').data.items.find((x) => x.q === '약속 장소는 어떻게 정하나요?');
  assert.ok(item, 'the FAQ item exists');
  assert.equal(item.a, '대화방에서 가능한 시간을 고르고 [바다에게 약속 잡아 달라기]를 누르면, 바다가 7일 안에 겹치는 시간과 두 활동 지역 중간쯤의 공개 장소를 제안해요. 부탁한 사람은 확정 표시가 되고, 상대가 확정하면 약속이 잡혀요.');
});

test('no sentence in the default homepage says the chat or the appointment starts right after matching (the fee can lock the room first)', () => {
  const text = JSON.stringify(DEFAULT_SITE_DOC);
  for (const phrase of ['매칭 후', '매칭 뒤', '매칭되면', '매칭이 되면', '매칭 직후']) assert.ok(!text.includes(phrase), phrase);
  const first = section('faq').data.items[0];
  assert.ok(!/매칭/.test(first.a), first.a);
});
