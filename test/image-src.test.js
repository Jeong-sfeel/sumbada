// [8b-S4] 저장하는 이미지 주소의 모양 (server/lib/image-names.js 의 isAllowedImageSrc)
// '저장된 글자'와 '브라우저가 실제로 요청하는 주소'를 나눠서 본다: 브라우저는 ./ ../ %2e 역슬래시 탭·줄바꿈을 요청하기 전에 풀어 버린다 (같은 WHATWG 규칙을 new URL 이 쓴다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedImageSrc } from '../server/lib/image-names.js';

const OK = [
  '', '   ', '/uploads/media/a1b2c3.png', '/uploads/media/a1b2c3.PNG', '/uploads/media/a-b_c.1.jpeg', '/uploads/media/a.png?v=2', '/uploads/media/a.png#x', '/uploads/media/a.png?v=2#x',
  ' /uploads/media/a.png ', '/assets/brand/logo.png', '/uploads-old/a.png', '#top', '/about', 'mailto:a@example.com',
  'https://example.com/a.png', 'https://example.com/uploads/photo.jpg', 'https://cdn.example.com/uploads/./x.png', '//example.com/x.png',
];
const BAD = [
  '/uploads/./media/a.png', '/uploads/media/../media/a.png', '/uploads//media/a.png', '/uploads/media//a.png', '/uploads/media/./a.png',
  '/uploads\\media\\a.png', '/uploads/media\\a.png', '/uploads/media/a%2Epng', '/uploads/media/%2e%2e/media/a.png', '/uploads/%2e/media/a.png', '/%2e/uploads/media/a.png', '/%2E%2E/uploads/media/a.png',
  '/a/../uploads/media/a.png', '/up\tloads/media/a.png', '/uploads/me\ndia/a.png', '/uploads/media/a.p\tng', '/uploads/media/sub/a.png', '/uploads/media/a.png/../b.png',
  '/uploads/profile/a.png', '/uploads/media/', '/uploads/media', '/uploads/media/a.txt', '/uploads/media/.a.png', '/uploads', '/uploads/', '/uploads?x=1', 'uploads/media/a.png', './uploads/media/a.png',
  '/uploads/media/a b.png', '/uploads/media/한글.png', 'http://sumbada.invalid/uploads/./media/a.png',
  // 9차: 이 서버의 /uploads/ 로 풀리는 주소는 적힌 글자가 대소문자까지 정확히 /uploads/media/<이름> 일 때만 받는다 (폴더 이름의 대소문자는 서버가 가리지 않고 내주므로 '사용 중' 판단이 놓치지 않게)
  '/UPLOADS/MEDIA/a.png', '/Uploads/Media/a.png', '/uploads/MEDIA/a.png', '/UPLOADS/media/a.png', '/uploads/Media/a.png?v=2',
];

test('[8b-S4] isAllowedImageSrc accepts the canonical form with ?/# tails and everything that is not this server\'s /uploads/', () => {
  for (const s of OK) assert.equal(isAllowedImageSrc(s), true, JSON.stringify(s));
});

test('[8b-S4] isAllowedImageSrc rejects every spelling that the browser resolves to this server\'s /uploads/ but is not exactly /uploads/media/<image name>', () => {
  for (const s of BAD) assert.equal(isAllowedImageSrc(s), false, JSON.stringify(s));
});

test('[8b-S4] the rejected spellings really resolve (in the browser\'s URL rules) to the canonical path, so rejecting them is not a false alarm', () => {
  const canonical = '/uploads/media/a.png';
  for (const s of ['/uploads/./media/a.png', '/uploads/media/../media/a.png', '/uploads\\media\\a.png', '/uploads/media/%2e%2e/media/a.png', '/%2e/uploads/media/a.png', '/a/../uploads/media/a.png', '/up\tloads/media/a.png', '/uploads/me\ndia/a.png']) {
    assert.equal(new URL(s, 'http://x.invalid').pathname, canonical, JSON.stringify(s));
  }
  // 겹친 슬래시는 풀리지 않고 그대로 요청된다 (서버가 404 로 답한다: test/image-src-served.test.js). 그래도 같은 길로 보고 거절한다.
  assert.equal(new URL('/uploads//media/a.png', 'http://x.invalid').pathname, '/uploads//media/a.png');
});
