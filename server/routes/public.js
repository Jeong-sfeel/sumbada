// 공개 API — 홈페이지 문서, 게시판, 문의, 아바타
import { Router } from 'express';
import { ah, HttpError, str, cutChars } from '../lib/http.js';
import { getPublished, getDraft, getVersion, filterVisible } from '../services/cms.js';
import { listPublishedPosts, getPublishedPost } from '../services/posts.js';
import { loadAdmin, MUST_CHANGE_PASSWORD_MESSAGE } from '../auth/middleware.js';
import { can } from '../auth/roles.js';
import { escapeHtml } from '../../public/shared/escape.js';
import { hashSeed } from '../lib/rng.js';
import { pricingOf } from '../services/connections.js';

const AVATAR_BG = ['#FDE2E1', '#E3F0FF', '#E6F6EE', '#FFF3D6', '#EFE7FF', '#E0F7F7', '#FFE9D9', '#F1F1F3'];
const AVATAR_FG = ['#E8453C', '#2F6FDB', '#1E9E6A', '#C98A00', '#7A4FD8', '#16968F', '#D2691E', '#3A3A3F'];

export function publicRouter() {
  const r = Router();

  r.get('/api/site', ah(async (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const preview = String(req.query.preview || '');
    if (!preview) {
      const { version, doc } = getPublished(db);
      return res.json({ version, doc: filterVisible(doc, now()), pricing: pricingOf(db) });
    }
    // 미리보기는 홈페이지를 편집할 수 있는 관리자(content.edit)만, 첫 비밀번호를 바꾼 뒤에 볼 수 있다.
    const admin = loadAdmin(req);
    if (!admin) throw new HttpError(403, 'preview_forbidden', '미리보기는 관리자만 볼 수 있어요.');
    if (admin.must_change_pw) throw new HttpError(403, 'must_change_password', MUST_CHANGE_PASSWORD_MESSAGE);
    if (!can(admin.role, 'content.edit')) throw new HttpError(403, 'preview_forbidden', '미리보기는 홈페이지를 편집할 수 있는 관리자만 볼 수 있어요.');
    if (preview === 'draft') return res.json({ preview: 'draft', doc: filterVisible(getDraft(db).doc, now()), pricing: pricingOf(db) });
    const m = /^v(\d+)$/.exec(preview);
    if (!m) throw new HttpError(400, 'invalid_preview', '미리보기 값이 올바르지 않아요.');
    return res.json({ preview, doc: filterVisible(getVersion(db, m[1]).doc, now()), pricing: pricingOf(db) });
  }));

  r.get('/api/posts', ah(async (req, res) => {
    const { db } = req.app.locals.ctx;
    const category = ['notice', 'event', 'tip'].includes(req.query.category) ? req.query.category : '';
    res.json(listPublishedPosts(db, { category, q: cutChars(req.query.q || '', 50), page: req.query.page }));
  }));

  r.get('/api/posts/:id', ah(async (req, res) => {
    res.json({ post: getPublishedPost(req.app.locals.ctx.db, req.params.id) });
  }));

  r.post('/api/inquiries', ah(async (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const b = req.body || {};
    const name = str(b.name, { min: 1, max: 30, field: 'name' });
    const contact = str(b.contact, { min: 3, max: 60, field: 'contact' });
    const message = str(b.message, { min: 1, max: 1000, field: 'message' });
    if (b.agree !== true) throw new HttpError(400, 'agree_required', '개인정보 수집에 동의해 주세요.');
    db.prepare('insert into inquiries(name, contact, message, created_at, updated_at) values (?,?,?,?,?)').run(name, contact, message, now(), now());
    res.status(201).json({ ok: true });
  }));

  r.get('/avatar/:id.svg', (req, res) => {
    const { db } = req.app.locals.ctx;
    const id = Number(req.params.id) || 0;
    const row = db.prepare('select nickname from users where id=?').get(id);
    const h = hashSeed(`avatar:${id}`);
    const bg = AVATAR_BG[h % AVATAR_BG.length];
    const fg = AVATAR_FG[h % AVATAR_FG.length];
    const initial = escapeHtml([...(row?.nickname || '바')][0]);
    const wave = 54 + (h % 10);
    res.type('image/svg+xml').set('Cache-Control', 'public, max-age=86400').send(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" role="img" aria-label="아바타">`
      + `<rect width="120" height="120" rx="60" fill="${bg}"/>`
      + `<path d="M0 ${wave + 20} Q30 ${wave + 6} 60 ${wave + 20} T120 ${wave + 20} V120 H0Z" fill="${fg}" opacity=".18"/>`
      + `<path d="M0 ${wave + 34} Q30 ${wave + 22} 60 ${wave + 34} T120 ${wave + 34} V120 H0Z" fill="${fg}" opacity=".28"/>`
      + `<text x="60" y="${wave + 4}" text-anchor="middle" font-family="sans-serif" font-size="44" font-weight="800" fill="${fg}">${initial}</text></svg>`,
    );
  });

  return r;
}
