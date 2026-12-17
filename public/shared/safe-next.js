// 로그인 뒤 돌아갈 주소(next) 검사 — 같은 사이트 안의 경로만 받는다 (브라우저 API 를 쓰지 않는 순수 함수)
// 브라우저는 역슬래시를 / 로 읽고 탭·줄바꿈을 지우고 읽으므로 '/\evil.example', '/\t/evil.example' 은 다른 사이트로 간다.

/** raw 가 같은 사이트 안의 경로이면 그대로, 아니면 fallback. origin 은 location.origin. */
export function safeNextPath(raw, origin, fallback = '/app') {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) return fallback;
  if (/[\\\u0000-\u001f\u007f]/.test(raw) || /%5c/i.test(raw)) return fallback;
  try {
    return new URL(raw, origin).origin === origin ? raw : fallback;
  } catch {
    return fallback;
  }
}
