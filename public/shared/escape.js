// 서버와 브라우저가 함께 쓰는 안전한 출력 도우미
// 관리자·회원이 입력한 모든 텍스트는 이 함수들을 거쳐 화면에 나갑니다.

const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => MAP[c]);
}

/** 이스케이프 후 *강조* → <em>강조</em>, 줄바꿈 → <br> */
export function inlineMarkup(s) {
  return escapeHtml(s)
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    .replace(/\r?\n/g, '<br>');
}

/** http(s), 사이트 내부 경로(/), 앵커(#)만 허용합니다. 그 외는 '#'. */
export function safeUrl(u) {
  const s = String(u ?? '').trim();
  if (!s) return '#';
  if (/^(https?:\/\/|\/(?!\/)|#)/i.test(s)) return s;
  return '#';
}
