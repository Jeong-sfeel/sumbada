// 디자인 설정을 화면에 바로 반영 (미리보기·관리자 디자인 화면)
import { themeVars } from '../../../shared/theme.js';
import { fontOf } from '../../../shared/sections.js';

export function applyTheme(settings = {}, root = document.documentElement) {
  const vars = themeVars(settings);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  const font = fontOf(settings.font?.family);
  let link = document.getElementById('theme-font');
  if (!link) {
    link = document.createElement('link');
    link.id = 'theme-font';
    link.rel = 'stylesheet';
    document.head.appendChild(link);
  }
  if (link.getAttribute('href') !== font.cssUrl) link.setAttribute('href', font.cssUrl);
}
