// 고침 9차-b: 관리자 화면이 바뀐 동작(창이 닫히지 않고 잠김, 설정 저장 거절)과 미디어 확인값 문장이 사용 문서에 있고, 코드가 같은 말·표지를 가진다 (글과 소스 확인만; 동작은 다른 시험이 본다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const guide = read('docs/ADMIN_GUIDE.md');
const reference = read('docs/REFERENCE.md');

test('[소스 확인][9차-b] the admin guide no longer says a refused dialog "closes"; it says the dialog stays open and locked and the list is re-read when it is closed', () => {
  assert.ok(!guide.includes('창이 닫히며'), '옛 문장이 남았어요');
  assert.ok(guide.includes('창은 닫히지 않고 잠긴 채'));
  assert.ok(guide.includes('창을 닫으면 목록이 새로 바뀌어요.'));
  assert.ok(guide.includes('승인·반려의 메모·사유 창과 회원 정지 사유 창도 같아요'));
  // 코드 쪽 표지: 거절된 창을 잠그고 안내를 남기는 도우미, 닫을 때 다시 읽기
  assert.ok(read('public/assets/js/admin/dialog-guard.js').includes('export function freezeWithNotice'));
  for (const f of ['venues', 'reports']) assert.ok(read(`public/assets/js/admin/pages/${f}.js`).includes('if (lock.frozen) reread()'), `${f}.js 는 닫을 때 다시 읽어요`);
});

test('[소스 확인][9차-b] the admin guide says settings send only changed fields and a refused save keeps the typed values in the notice, matching the screen', () => {
  assert.ok(guide.includes('설정을 저장할 때는 바꾼 칸만 보내요.'));
  assert.ok(guide.includes("방금 적은 값은 칸 위 '저장되지 않은 값' 안내에 남아요"));
  const src = read('public/assets/js/admin/pages/settings.js');
  assert.ok(src.includes('changedSettings(') && src.includes('describeSettings(') && src.includes('저장되지 않은 값'));
});

test('[소스 확인][9차-b] the media docs mention usageToken, usage_token_required and usage_changed, and the route has them', () => {
  for (const doc of [reference]) for (const w of ['usageToken', 'usage_token_required', 'usage_changed']) assert.ok(doc.includes(w), `REFERENCE: ${w}`);
  assert.ok(guide.includes('그 사이 이 이미지를 쓰는 곳이 바뀌었어요. 다시 확인해 주세요.'));
  const route = read('server/routes/admin/media.js');
  for (const w of ['usage_token_required', 'usage_changed']) assert.ok(route.includes(w));
  assert.ok(route.includes('그 사이 이 이미지를 쓰는 곳이 바뀌었어요. 다시 확인해 주세요.'));
});
