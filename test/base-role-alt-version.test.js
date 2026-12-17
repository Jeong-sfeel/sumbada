// 고침 9차-c: 세 길이 화면이 본 값을 기준으로 쓴다. 없으면 400 base_required, 다르면 409 (한 트랜잭션).
// - PUT /api/admin/admins/:id 의 역할 변경: baseRole → 409 admin_changed
// - PUT /api/admin/media/:id 의 대체 텍스트: baseAlt → 409 media_changed
// - POST /api/admin/content/versions/:no/restore: basePublishedVersion → 409 published_changed
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addMedia } from '../server/services/media.js';
import { startApp, adminLogin, FIXED_NOW } from './helpers.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('[9차-c] PUT /admins/:id: a role change needs baseRole (400 base_required); a different baseRole is 409 admin_changed and nothing is written; the right one saves; a name-only change needs no base', async () => {
  const made = await startApp({ now: () => FIXED_NOW });
  const c = made.client();
  try {
    await adminLogin(c, 'owner');
    const id = (await c.json('POST', '/api/admin/admins', { username: 'newone', displayName: '새관리자', role: 'editor' })).body.admin.id;
    const row = () => ({ ...made.db.prepare('select role, display_name from admins where id=?').get(id) });
    const missing = await c.json('PUT', `/api/admin/admins/${id}`, { role: 'moderator' });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error, 'base_required');
    assert.equal((await c.json('PUT', `/api/admin/admins/${id}`, { role: 'moderator', baseRole: 7 })).body.error, 'base_required', '글자가 아닌 값');
    assert.equal(row().role, 'editor');
    // 다른 관리자가 그 사이 역할을 바꿨다 (화면은 editor 를 보고 있었다)
    made.db.prepare("update admins set role='publisher' where id=?").run(id);
    const stale = await c.json('PUT', `/api/admin/admins/${id}`, { role: 'moderator', baseRole: 'editor' });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'admin_changed');
    assert.equal(stale.body.message, '그 사이 다른 곳에서 이 관리자의 역할이 바뀌었어요. 다시 확인해 주세요.');
    assert.equal(row().role, 'publisher');
    assert.equal((await c.json('PUT', `/api/admin/admins/${id}`, { role: 'moderator', baseRole: 'publisher' })).status, 200);
    assert.equal(row().role, 'moderator');
    // 이름만 고치는 길은 역할 기준값이 필요 없다
    assert.equal((await c.json('PUT', `/api/admin/admins/${id}`, { displayName: '바뀐이름' })).status, 200);
    assert.deepEqual(row(), { role: 'moderator', display_name: '바뀐이름' });
    // 없는 관리자는 404, 마지막 최고관리자는 기준값이 맞을 때 그대로 409 last_owner (기준값이 틀리면 admin_changed 가 먼저)
    assert.equal((await c.json('PUT', '/api/admin/admins/99999', { role: 'editor', baseRole: 'editor' })).status, 404);
    const ownerId = (await c.json('GET', '/api/admin/auth/me')).body.admin.id;
    assert.equal((await c.json('PUT', `/api/admin/admins/${ownerId}`, { role: 'editor', baseRole: 'owner' })).body.error, 'last_owner');
    assert.equal((await c.json('PUT', `/api/admin/admins/${ownerId}`, { role: 'editor', baseRole: 'editor' })).body.error, 'admin_changed');
  } finally { await made.close(); }
});

test('[9차-c] PUT /media/:id: the alt text needs baseAlt (400 base_required; "" is a valid base); a different baseAlt is 409 media_changed and the other admin\'s text stays', async () => {
  const made = await startApp({ now: () => FIXED_NOW });
  try {
    const m = addMedia(made.db, { filename: 'eeee5555eeee5555eeee5555eeee5555.png', originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
    const ed = made.client();
    await adminLogin(ed, 'editor');
    const alt = () => made.db.prepare('select alt from media where id=?').get(m.id).alt;
    const missing = await ed.json('PUT', `/api/admin/media/${m.id}`, { alt: '첫 글' });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error, 'base_required');
    assert.equal((await ed.json('PUT', `/api/admin/media/${m.id}`, { alt: '첫 글', baseAlt: null })).body.error, 'base_required');
    assert.equal(alt(), '');
    assert.equal((await ed.json('PUT', `/api/admin/media/${m.id}`, { alt: '첫 글', baseAlt: '' })).status, 200, '빈 글자도 기준값이다');
    assert.equal(alt(), '첫 글');
    // 두 번째 관리자가 먼저 고쳤다
    made.db.prepare("update media set alt='다른 관리자의 글' where id=?").run(m.id);
    const stale = await ed.json('PUT', `/api/admin/media/${m.id}`, { alt: '덮어쓰기', baseAlt: '첫 글' });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'media_changed');
    assert.equal(stale.body.message, '그 사이 다른 곳에서 이 이미지의 대체 텍스트가 바뀌었어요. 다시 확인해 주세요.');
    assert.equal(alt(), '다른 관리자의 글');
    assert.equal((await ed.json('PUT', `/api/admin/media/${m.id}`, { alt: '새 글', baseAlt: '다른 관리자의 글' })).status, 200);
    assert.equal(alt(), '새 글');
    // 응답에는 저장된 글(앞뒤 공백을 뗀 값)이 실려 화면이 다음 저장의 기준값으로 쓴다
    const saved = await ed.json('PUT', `/api/admin/media/${m.id}`, { alt: '  공백 있는 글  ', baseAlt: '새 글' });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body, { ok: true, alt: '공백 있는 글' });
    assert.equal(alt(), '공백 있는 글');
    assert.equal((await ed.json('PUT', `/api/admin/media/${m.id}`, { alt: '또', baseAlt: saved.body.alt })).status, 200, '응답의 값이 그대로 다음 기준값이 된다');
    // 지워진 이미지는 404
    assert.equal((await ed.json('PUT', '/api/admin/media/99999', { alt: 'x', baseAlt: '' })).status, 404);
  } finally { await made.close(); }
});

test('[9차-c] POST /content/versions/:no/restore: needs basePublishedVersion (400 base_required, whole numbers only); a different one is 409 published_changed and nothing is published; the right one publishes', async () => {
  const made = await startApp({ now: () => FIXED_NOW });
  try {
    const pub = made.client();
    await adminLogin(pub, 'publisher');
    const versions = () => made.db.prepare('select count(*) c from content_versions').get().c;
    const live = () => Number(made.db.prepare("select value from site_state where key='published_version'").get().value);
    const v0 = versions();
    assert.equal(live(), 1);
    for (const bad of [undefined, null, '', 'abc', 1.5, -1, 0]) {
      const r = await pub.json('POST', '/api/admin/content/versions/1/restore', { memo: 'x', ...(bad === undefined ? {} : { basePublishedVersion: bad }) });
      assert.equal(r.status, 400, String(bad));
      assert.equal(r.body.error, 'base_required', String(bad));
    }
    const stale = await pub.json('POST', '/api/admin/content/versions/1/restore', { memo: 'x', basePublishedVersion: 5 });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'published_changed');
    assert.equal(stale.body.message, '그 사이 게시된 버전이 바뀌었어요. 다시 확인해 주세요.');
    assert.equal(versions(), v0);
    assert.equal(live(), 1);
    const ok = await pub.json('POST', '/api/admin/content/versions/1/restore', { memo: 'x', basePublishedVersion: 1 });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(live(), ok.body.version);
    // 숫자로 읽을 수 있는 글자도 받는다 (두 번째 복원: 지금 게시 중인 버전이 방금 만든 것)
    const again = await pub.json('POST', '/api/admin/content/versions/1/restore', { memo: 'y', basePublishedVersion: String(ok.body.version) });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    // 편집자는 기준값과 관계없이 403
    const ed = made.client();
    await adminLogin(ed, 'editor');
    assert.equal((await ed.json('POST', '/api/admin/content/versions/1/restore', { basePublishedVersion: 1 })).status, 403);
  } finally { await made.close(); }
});

test('[소스 확인][9차-c] the three checks run inside a transaction (tx) next to the write', () => {
  const sys = read('server/routes/admin/system.js');
  const put = sys.slice(sys.indexOf("r.put('/admins/:id'"), sys.indexOf("r.post('/admins/:id/reset-password'"));
  assert.ok(put.indexOf('tx(db') > -1 && put.indexOf('tx(db') < put.indexOf("'admin_changed'") && put.indexOf("'admin_changed'") < put.indexOf("'last_owner'"), '관리자: 거래 안, 기준값 → 마지막 최고관리자');
  const media = read('server/services/media.js');
  const alt = media.slice(media.indexOf('export function updateMediaAlt'), media.indexOf('// \'사용 중\' 판단'));
  assert.ok(alt.includes('tx(db') && alt.includes("'media_changed'"), '미디어 대체 텍스트: 거래 안에서 비교');
  const cms = read('server/services/cms.js');
  const restore = cms.slice(cms.indexOf('export function restoreVersion'), cms.indexOf('function flatten'));
  assert.ok(restore.indexOf('tx(db') > -1 && restore.indexOf("'published_changed'") > restore.indexOf('tx(db') && restore.indexOf("'published_changed'") < restore.indexOf('publishSnapshot('), '복원: 거래 안에서 게시 전에 비교');
});

test('[10차-3] GET /content/versions carries publishedVersion (the number being published) in the same answer as the items, and it follows a new publish', async () => {
  const made = await startApp({ now: () => FIXED_NOW });
  try {
    const pub = made.client();
    await adminLogin(pub, 'publisher');
    const first = await pub.json('GET', '/api/admin/content/versions');
    assert.equal(first.status, 200);
    assert.equal(first.body.publishedVersion, 1);
    assert.ok(first.body.items.some((v) => v.version === first.body.publishedVersion), '표의 줄 가운데 게시 중인 버전이 있다');
    const restored = await pub.json('POST', '/api/admin/content/versions/1/restore', { memo: 'x', basePublishedVersion: 1 });
    assert.equal(restored.status, 200);
    const second = await pub.json('GET', '/api/admin/content/versions');
    assert.equal(second.body.publishedVersion, restored.body.version);
    assert.ok(second.body.items.some((v) => v.version === second.body.publishedVersion));
    assert.equal(second.body.publishedVersion, (await pub.json('GET', '/api/admin/content')).body.published.version);
  } finally { await made.close(); }
});
