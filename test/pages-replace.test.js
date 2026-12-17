import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, FIXED_NOW } from './helpers.js';
import { getDraft, saveDraft, requestApproval, approve } from '../server/services/cms.js';
import { createPost, requestPost, approvePost } from '../server/services/posts.js';
import { escapeHtml } from '../public/shared/escape.js';

const EDITOR = { id: 3, role: 'editor' };
const PUBLISHER = { id: 2, role: 'publisher' };
const TRICKY = "가격 $& $` $' $$ $1 끝";                 // JavaScript 치환 특수 패턴을 모두 담은 글
const heroOf = (doc) => doc.sections.find((s) => s.type === 'hero');

test('CMS text with $-patterns is rendered literally on the home page', async () => {
  const { db, base, close } = await startApp();
  try {
    const doc = getDraft(db).doc;
    doc.settings.siteName = TRICKY;
    doc.settings.tagline = TRICKY;
    doc.settings.description = TRICKY;
    heroOf(doc).data.title = TRICKY;
    saveDraft(db, EDITOR.id, doc, FIXED_NOW);
    requestApproval(db, EDITOR.id, '특수 글자 시험', FIXED_NOW);
    approve(db, PUBLISHER, '', FIXED_NOW);
    const html = await (await fetch(`${base}/`)).text();
    const e = escapeHtml(TRICKY);
    const [head, body] = html.split('<body');
    assert.ok(head.includes(`<title>${e} — ${e}</title>`));
    assert.ok(head.includes(`<meta name="description" content="${e}">`));
    assert.ok(body.includes(e), '히어로 제목이 글자 그대로 나온다');
    assert.ok(!html.includes('<!--HEAD-->') && !html.includes('<!--BODY-->'), '자리표시가 남지 않는다');
  } finally { await close(); }
});

test('a post title with $-patterns appears literally in the page title', async () => {
  const { db, base, close } = await startApp();
  try {
    const p = createPost(db, EDITOR, { category: 'event', title: TRICKY, body: '본문', pinned: false }, FIXED_NOW);
    requestPost(db, EDITOR, p.id, FIXED_NOW);
    approvePost(db, PUBLISHER, p.id, FIXED_NOW);
    const html = await (await fetch(`${base}/board/${p.id}`)).text();
    assert.ok(html.includes(`<title>${escapeHtml(`${TRICKY} — 썸바다`)}</title>`));
    assert.ok(!html.includes('<!--HEAD-->'));
  } finally { await close(); }
});
