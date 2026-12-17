// 디자인 설정 가운데 색·글꼴·글자 크기를 화면에 반영 (미리보기 화면·관리자 디자인 화면의 미리보기 창). 로고는 저장 뒤 미리보기를 다시 읽을 때, 파비콘은 승인·게시 뒤 브라우저 탭에서 보인다 (여기서 바꾸지 않는다).
import { themeVars } from '../../../shared/theme.js';
import { fontOf } from '../../../shared/sections.js';

/** root 가 속한 문서(root.ownerDocument)에 적용한다. 미리보기 iframe 의 documentElement 를 넘기면 그 문서의 글꼴 링크가 바뀐다. */
export function applyTheme(settings = {}, root = document.documentElement) {
  const vars = themeVars(settings);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  const doc = root.ownerDocument;
  const font = fontOf(settings.font?.family);
  let link = doc.getElementById('theme-font');
  if (!link) {
    link = doc.createElement('link');
    link.id = 'theme-font';
    link.rel = 'stylesheet';
    doc.head.appendChild(link);
  }
  if (link.getAttribute('href') !== font.cssUrl) link.setAttribute('href', font.cssUrl);
}
