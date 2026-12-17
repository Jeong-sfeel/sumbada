// [8b-S4] 사실 확인: 변형 표기를 서버가 실제로 내주는가? 글자 그대로 보낸다 (node:http 의 request({ path }) — fetch 는 ./ ../ 를 보내기 전에 풀어 버린다).
// 저장된 글자와 브라우저가 실제로 요청하는 주소를 나눠 고정한다:
//  - 브라우저는 ./ ../ %2e 역슬래시 탭·줄바꿈을 요청하기 전에 풀어서 /uploads/media/<이름> 을 요청한다 → 200. 그래서 저장된 글자가 변형이면 '사용 중' 판단이 놓치는 채로 이미지가 그려진다 (저장할 때 거절하는 이유).
//  - 풀리지 않은 채 서버에 닿은 변형(/uploads//media/… 의 겹친 슬래시 등)은 서버가 404 로 답한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startApp } from './helpers.js';
import { addMedia } from '../server/services/media.js';

const rawStatus = (base, path) => new Promise((resolve, reject) => {
  const u = new URL(base);
  const req = http.request({ host: u.hostname, port: u.port, path, method: 'GET' }, (res) => { res.resume(); resolve(res.statusCode); });
  req.on('error', reject);
  req.end();
});

test('[8b-S4] the server answers variant spellings literally sent with 404, the exact form (and its ?/# tails, and another letter case of the folder part) with 200; the browser-resolved form is the 200 one', async () => {
  const { base, app, db, close } = await startApp();
  try {
    const dir = app.locals.ctx.uploadsDir;
    mkdirSync(join(dir, 'media'), { recursive: true });
    writeFileSync(join(dir, 'media', 'probe1.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
    addMedia(db, { filename: 'probe1.png', originalName: 'probe1.png', mime: 'image/png', size: 8 });
    for (const p of ['/uploads/media/probe1.png', '/uploads/media/probe1.png?v=2', '/UPLOADS/MEDIA/probe1.png']) assert.equal(await rawStatus(base, p), 200, p);
    for (const p of ['/uploads/./media/probe1.png', '/uploads/media/../media/probe1.png', '/uploads//media/probe1.png', '/uploads/media//probe1.png', '/uploads\\media\\probe1.png', '/%75ploads/media/probe1.png', '/uploads/media/%2e%2e/media/probe1.png', '/uploads/media/pro%62e1.png']) {
      assert.equal(await rawStatus(base, p), 404, p);
    }
    // 브라우저가 풀어서 실제로 요청하는 주소
    for (const s of ['/uploads/./media/probe1.png', '/uploads/media/../media/probe1.png', '/uploads\\media\\probe1.png', '/uploads/media/%2e%2e/media/probe1.png']) {
      const requested = new URL(s, 'http://x.invalid');
      assert.equal(await rawStatus(base, requested.pathname + requested.search), 200, `${s} -> ${requested.pathname}`);
    }
  } finally { await close(); }
});
