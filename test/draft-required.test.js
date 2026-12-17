// 초안을 덮어쓰는 API 는 화면이 본 초안의 기준 시각(baseUpdatedAt)이 꼭 있어야 한다 (값 없이 덮어쓰는 길을 없앤다)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, adminLogin, requestContentHttp } from './helpers.js';
import { saveDraft, loadVersionToDraft, getDraft } from '../server/services/cms.js';

const MESSAGE = '화면을 새로 고친 뒤 다시 저장해 주세요.';
const load = async (c) => (await c.json('GET', '/api/admin/content')).body.draft;
const withSiteName = (doc, siteName) => ({ ...doc, settings: { ...doc.settings, siteName } });
const siteNameOf = (db) => JSON.parse(db.prepare('select doc from content_draft where id=1').get().doc).settings.siteName;

test('[13] a draft save without baseUpdatedAt is refused with 400 base_required and nothing is saved (undefined, null, empty string, text, non-finite)', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const d = await load(ed);
    const before = siteNameOf(db);
    for (const body of [{ doc: withSiteName(d.doc, '값 없이') }, { doc: withSiteName(d.doc, 'null'), baseUpdatedAt: null }, { doc: withSiteName(d.doc, '빈 문자열'), baseUpdatedAt: '' },
      { doc: withSiteName(d.doc, '글자'), baseUpdatedAt: 'abc' }, { doc: withSiteName(d.doc, '불리언'), baseUpdatedAt: true }]) {
      const r = await ed.json('PUT', '/api/admin/content/draft', body);
      assert.equal(r.status, 400, JSON.stringify(body.baseUpdatedAt));
      assert.equal(r.body.error, 'base_required');
      assert.equal(r.body.message, MESSAGE);
    }
    assert.equal(siteNameOf(db), before);
    assert.equal((await load(ed)).updatedAt, d.updatedAt, 'updatedAt must not change');
    assert.equal((await ed.json('PUT', '/api/admin/content/draft', { doc: withSiteName(d.doc, '값 있음'), baseUpdatedAt: d.updatedAt })).status, 200);
    // 값이 있지만 낡았으면 그대로 409
    assert.equal((await ed.json('PUT', '/api/admin/content/draft', { doc: withSiteName(d.doc, '낡은 값'), baseUpdatedAt: d.updatedAt })).status, 409);
    // 숫자 모양의 글자도 값으로 받는다 (JSON 으로 문자열이 온 경우)
    const d2 = await load(ed);
    assert.equal((await ed.json('PUT', '/api/admin/content/draft', { doc: withSiteName(d2.doc, '문자열 값'), baseUpdatedAt: String(d2.updatedAt) })).status, 200);
  } finally { await close(); }
});

test('[13] while a request is pending, a save is still refused (the missing-value check does not hide the lock)', async () => {
  const { client, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const d = await load(ed);
    const saved = await ed.json('PUT', '/api/admin/content/draft', { doc: withSiteName(d.doc, '요청용'), baseUpdatedAt: d.updatedAt });
    assert.equal(saved.status, 200);
    assert.equal((await requestContentHttp(ed, '')).status, 200);
    const now = await load(ed);
    const r = await ed.json('PUT', '/api/admin/content/draft', { doc: withSiteName(now.doc, '대기 중'), baseUpdatedAt: now.updatedAt });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'draft_locked');
  } finally { await close(); }
});

test('[13] load-draft (loading an older version into the draft) also needs baseUpdatedAt: 400 without, 409 when stale, 200 with the current value and it returns the new updatedAt', async () => {
  const { client, close, db } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const d = await load(ed);
    const before = db.prepare('select doc, updated_at from content_draft where id=1').get();
    const none = await ed.json('POST', '/api/admin/content/versions/1/load-draft', {});
    assert.equal(none.status, 400);
    assert.equal(none.body.error, 'base_required');
    assert.deepEqual({ ...db.prepare('select doc, updated_at from content_draft where id=1').get() }, { ...before }, 'the draft was overwritten without a base value');
    const saved = await ed.json('PUT', '/api/admin/content/draft', { doc: withSiteName(d.doc, '그 사이 바뀜'), baseUpdatedAt: d.updatedAt });
    const stale = await ed.json('POST', '/api/admin/content/versions/1/load-draft', { baseUpdatedAt: d.updatedAt });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'draft_changed');
    assert.equal(siteNameOf(db), '그 사이 바뀜');
    const ok = await ed.json('POST', '/api/admin/content/versions/1/load-draft', { baseUpdatedAt: saved.body.updatedAt });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.updatedAt, (await load(ed)).updatedAt);
    assert.notEqual(siteNameOf(db), '그 사이 바뀜');
  } finally { await close(); }
});

test('[13] the service functions keep an optional base value (direct callers such as seeds and other tests), and compare it when given', async () => {
  const { db, close } = await startApp();
  try {
    const d = getDraft(db);
    saveDraft(db, 3, withSiteName(d.doc, '서비스 직접'), Date.now() + 5000);
    assert.throws(() => saveDraft(db, 3, withSiteName(d.doc, '낡은 값'), Date.now() + 9000, d.updatedAt), (e) => e.status === 409 && e.code === 'draft_changed');
    assert.throws(() => loadVersionToDraft(db, 3, 1, Date.now() + 9000, d.updatedAt), (e) => e.status === 409 && e.code === 'draft_changed');
  } finally { await close(); }
});

test('[13][소스 확인] the history screen reads the draft updatedAt when it is drawn, sends it with [초안으로 불러오기], and takes the new value from the response', () => {
  const src = readFileSync(new URL('../public/assets/js/admin/pages/history.js', import.meta.url), 'utf8');
  assert.ok(/load-draft[\s\S]{0,200}baseUpdatedAt/.test(src), 'history.js does not send baseUpdatedAt with load-draft');
  assert.ok(/updatedAt\s*=\s*r\.updatedAt|updatedAt\s*=\s*res\.updatedAt|updatedAt\s*=\s*x\.updatedAt/.test(src), 'history.js does not replace updatedAt with the response value');
});
