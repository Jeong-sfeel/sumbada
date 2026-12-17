// 서버가 듣는 주소(HOST) 설정
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../server/config.js';

test('D2: HOST is read from the environment; without it no address is chosen (the server keeps listening everywhere as before)', () => {
  assert.equal(loadConfig({}).host, undefined);
  assert.equal(loadConfig({ HOST: '' }).host, undefined);
  assert.equal(loadConfig({ HOST: '127.0.0.1' }).host, '127.0.0.1');
  assert.equal(loadConfig({ PORT: '4000' }).port, 4000); // 다른 설정은 그대로
});
