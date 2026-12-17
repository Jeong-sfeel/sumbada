// 문서의 숫자·문장이 코드가 하는 일과 맞는지 (고침 6차-c): E2E 단계 수, 이미지 파일이 남는 경우의 안내
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8').replace(/\r\n/g, '\n');

test('[7] the E2E step counts in REFERENCE.md and README.md are the ones scripts/e2e.mjs really has (prep + member + admin)', () => {
  const src = read('scripts/e2e.mjs');
  const prep = src.indexOf('// ---------------------------------------------------------------- 준비');
  const member = src.indexOf('// ---------------------------------------------------------------- 회원 흐름');
  const admin = src.indexOf('// ---------------------------------------------------------------- 관리자 흐름');
  assert.ok(prep >= 0 && prep < member && member < admin, 'e2e.mjs 의 구역 표시를 못 찾았어요');
  const n = (text) => text.split('await step(').length - 1;
  const [p, m, a] = [n(src.slice(prep, member)), n(src.slice(member, admin)), n(src.slice(admin))];
  assert.ok(p >= 1 && m >= 1 && a >= 1);
  assert.ok(read('docs/REFERENCE.md').includes(`준비 ${p}단계 + 회원 ${m}단계 + 관리자 ${a}단계`), `REFERENCE.md: 준비 ${p}단계 + 회원 ${m}단계 + 관리자 ${a}단계 로 적어야 해요`);
  assert.ok(read('README.md').includes(`회원 흐름·관리자 흐름 ${p + m + a}단계`), `README.md: 합계 ${p + m + a}단계`);
});

test('[9] the admin guide and the deploy guide say what happens to an image file that could not be deleted: it stays in uploads, nothing cleans it up, a folder copy contains it, the log names it', () => {
  const guide = read('docs/ADMIN_GUIDE.md');
  const deploy = read('docs/DEPLOY.md');
  const media = guide.split('\n').find((l) => l.startsWith('- 이미지를 지우면 목록에서 빠지고'));
  assert.ok(media, '미디어 절의 줄을 못 찾았어요');
  assert.ok(media.includes('열리지도 백업에 담기지도 않아요'), 'JSON 백업에 담기지 않는다는 문장은 그대로여야 해요');
  for (const [name, text] of [['미디어 절', media], ['백업 절', guide.split('\n').find((l) => l.startsWith('- [백업 파일 받기]'))], ['DEPLOY 백업 절', deploy.split('\n').find((l) => l.startsWith('- 이미지는 `uploads/` 폴더에 있어요'))]]) {
    assert.ok(text, `${name}: 줄을 못 찾았어요`);
    assert.ok(text.includes('자동으로 치워지지 않'), `${name}: 자동으로 치워지지 않는다고 적어야 해요`);
  }
  assert.ok(media.includes('서버 로그') && media.includes('직접 지워'), '로그에 남으니 직접 지우라고 적어야 해요');
  assert.ok(media.includes('uploads/media') && media.includes('uploads/profile'), '미디어와 옛 프로필 사진의 폴더를 적어야 해요');
  for (const text of [guide.split('\n').find((l) => l.startsWith('- [백업 파일 받기]')), deploy.split('\n').find((l) => l.startsWith('- 이미지는 `uploads/` 폴더에 있어요'))]) {
    assert.ok(text.includes('폴더를 통째로 복사하는 백업에는 함께 들어가요'), '폴더를 통째로 복사하는 백업에는 들어간다고 적어야 해요');
  }
});

test('[10] the backup screen and the docs say that an image whose name does not fit the image name rule is left out and reported like a missing file', () => {
  for (const f of ['public/assets/js/admin/pages/backup.js', 'docs/ADMIN_GUIDE.md', 'docs/DEPLOY.md', 'docs/REFERENCE.md']) {
    assert.ok(read(f).includes('이름이 이미지 이름 규칙'), `${f}: 이름이 규칙에 맞지 않는 이미지도 빠진다고 적어야 해요`);
  }
});

test('[2] the admin guide says the homepage request value changes when requester, time or memo differs (not "whenever the content is the same")', () => {
  const guide = read('docs/ADMIN_GUIDE.md');
  assert.ok(guide.includes('요청자·요청 시각·메모 가운데 하나라도 다르면 옛 화면의 승인·반려·취소는 막혀요'));
  assert.ok(!guide.includes('같은 내용이 다시 올라와도 옛 화면의 승인·반려·취소는 막혀요'), '옛 단정 문장이 남았어요');
});

test('[10] the docs name the dot rule of the image name rule too', () => {
  for (const f of ['public/assets/js/admin/pages/backup.js', 'docs/ADMIN_GUIDE.md', 'docs/DEPLOY.md', 'docs/REFERENCE.md']) {
    assert.ok(read(f).includes('점으로 시작하지 않는'), `${f}: 점으로 시작하는 이름도 안 맞는다고 적어야 해요`);
  }
});

test('[4] the tool access comment says the final recheck is for the Claude mode', () => {
  const tools = read('server/ai/tools.js');
  assert.ok(!tools.includes('그리고 조율이 결과를 돌려주기 직전에 이 검사를 거친다'), '옛 문장이 남았어요');
  assert.ok(tools.includes('Claude 모드에서는 기다린 뒤 결과를 돌려주기 직전에도'));
});
