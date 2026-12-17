// 고침 11차-c: 홈페이지 기본 내용(시드)의 문구는 코드가 지키지 못하는 약속('언제든'·'항상'·'반드시' 류)을 하지 않는다.
// 예: 정지된 회원은 자기소개를 고칠 수 없으므로 '언제든 고칠 수 있어요' 는 사실이 아니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SITE_DOC } from '../server/seed/site-content.js';

function strings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out);
  return out;
}

test('[11차-c][소스 확인] the default homepage content has no "언제든", "항상" or "반드시" in any text', () => {
  const found = strings(DEFAULT_SITE_DOC).filter((t) => /언제든|항상|반드시/.test(t));
  assert.deepEqual(found, []);
});

test('[11차-c] the intro-writing tile still says the draft can be edited in the member\'s own voice, just without a promise of "any time"', () => {
  const tile = strings(DEFAULT_SITE_DOC).find((t) => t.includes('자기소개와 이상형 요약 초안을 만들어요.'));
  assert.ok(tile, '자기소개 작성 칸의 설명이 있다');
  assert.match(tile, /초안은 내 말투로 고칠 수 있어요\.$/);
});
