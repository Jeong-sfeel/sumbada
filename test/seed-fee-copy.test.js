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
  assert.equal(item.a, '대화방에서 가능한 시간을 고르고 바다에게 요청하면, 두 사람의 활동 지역 중간쯤에 있는 공개 장소와 겹치는 시간을 제안해요. 두 사람이 모두 확정하면 약속이 잡혀요.');
});
