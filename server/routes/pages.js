// HTML 화면 — 파일 껍데기의 <!--HEAD--> 자리에 제목·설명·글꼴·색 변수를 넣어 보냅니다.
import { Router } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../config.js';
import { getPublished, filterVisible } from '../services/cms.js';
import { renderSite } from '../../public/assets/js/site/render.js';
import { escapeHtml, safeUrl } from '../../public/shared/escape.js';
import { themeCss } from '../../public/shared/theme.js';
import { fontOf } from '../../public/shared/sections.js';
import { getPublishedPost } from '../services/posts.js';
import { pricingOf } from '../services/connections.js';

const PUBLIC = join(ROOT, 'public');

const OG_IMAGE_PATH = '/assets/brand/og-1200x630.png';
const HOST_SHAPE = /^[a-z0-9.-]+(:\d{1,5})?$/i;

// 공유 미리보기 이미지의 절대 주소. Host 머리글은 요청자가 꾸밀 수 있어서 모양이 맞을 때만 만든다.
function ogImageUrl(req) {
  const host = req?.get?.('host');
  if (typeof host !== 'string' || host.length > 255 || !HOST_SHAPE.test(host)) return null;
  return `${req.protocol}://${host}${OG_IMAGE_PATH}`;
}

export function head(settings, pageTitle, req) {
  const name = settings.siteName || '썸바다';
  const title = pageTitle ? `${pageTitle} — ${name}` : `${name} — ${settings.tagline || ''}`;
  const font = fontOf(settings.font?.family);
  const image = ogImageUrl(req);
  return [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(settings.description || '')}">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(settings.description || '')}">`,
    '<meta property="og:type" content="website">',
    ...(image ? [
      `<meta property="og:image" content="${escapeHtml(image)}">`,
      '<meta property="og:image:width" content="1200">',
      '<meta property="og:image:height" content="630">',
    ] : []),
    '<meta name="twitter:card" content="summary_large_image">',
    `<link rel="icon" href="${escapeHtml(safeUrl(settings.favicon || '/assets/brand/favicon-32.png'))}">`,
    '<link rel="apple-touch-icon" href="/assets/brand/apple-touch-180.png">',
    `<link rel="stylesheet" href="${escapeHtml(font.cssUrl)}">`,
    `<style id="theme">${themeCss(settings)}</style>`,
  ].join('\n  ');
}

export function pagesRouter() {
  const r = Router();
  const send = (file, title, { prerender = false } = {}) => (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const { doc } = getPublished(db);
    const t = typeof title === 'function' ? title(req, db) : title;
    let html = readFileSync(join(PUBLIC, file), 'utf8').replace('<!--HEAD-->', () => head(doc.settings || {}, t, req));
    if (prerender) {
      // 같은 렌더러로 첫 화면을 미리 그려 보냅니다 (빠른 첫 표시·검색엔진·JS 없이도 내용 보임). 요금 안내는 /api/site 와 같은 값 (pricingOf) 으로 그립니다.
      const v = renderSite(filterVisible(doc, now()), { page: 'home', pricing: pricingOf(db) });
      html = html.replace('<!--BODY-->', () => `${v.header}<main id="main">${v.main}</main>${v.footer}${v.float}`);
    }
    res.type('html').set('Cache-Control', 'no-store').send(html);
  };
  r.get('/', send('index.html', null, { prerender: true }));
  r.get('/board', send('board.html', '공지사항'));
  r.get('/board/:id', send('board.html', (req, db) => {
    try { return getPublishedPost(db, req.params.id, { countView: false }).title; } catch { return '공지사항'; }
  }));
  r.get('/signup', send('signup.html', '가입하기'));
  r.get('/login', send('login.html', '로그인'));
  r.get(['/app', '/app/*rest'], send('app/index.html', '내 바다'));
  r.get('/admin/login', send('admin/login.html', '관리자 로그인'));
  r.get(['/admin', '/admin/*rest'], send('admin/index.html', '관리자'));
  r.get('/favicon.ico', (req, res) => res.redirect(301, '/assets/brand/favicon-32.png'));
  return r;
}
