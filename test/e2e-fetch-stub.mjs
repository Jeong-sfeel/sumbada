// 테스트 전용: scripts/e2e.mjs 가 보내는 요청 하나를 일부러 실패시킨다 (NODE_OPTIONS=--import 로 불러온다).
// E2E 가 띄운 서버(자식 프로세스)에는 적용하지 않는다: 바뀌는 것은 e2e.mjs 안의 fetch 뿐이다.
// E2E_STUB 값: login-throw (관리자 로그인 요청이 통신 예외) | settings-500 (데모 설정 저장 요청이 500)
import { basename } from 'node:path';

if (basename(process.argv[1] || '') === 'e2e.mjs' && process.env.E2E_STUB) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url);
    if (process.env.E2E_STUB === 'login-throw' && path.includes('/api/admin/auth/login')) throw new TypeError('fetch failed');
    if (process.env.E2E_STUB === 'settings-500' && path.includes('/api/admin/settings') && init.method === 'PUT') {
      return new Response(JSON.stringify({ error: 'server_error' }), { status: 500, headers: { 'content-type': 'application/json' } });
    }
    return real(url, init);
  };
}
