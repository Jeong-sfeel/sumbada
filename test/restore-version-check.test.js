// [8b-S5] 지난 버전을 [바로 복원 게시] 하기 전에 지금의 검사(validateDoc)를 거친다. 통과하지 못하면 게시하지 않고 쉬운 문장으로 400 version_invalid.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { restoreVersion, getPublished, listVersions } from '../server/services/cms.js';
import { j } from '../server/db.js';
import { seeded, startApp, adminLogin, FIXED_NOW } from './helpers.js';

const PUBLISHER = { id: 2, role: 'publisher' };

function addLegacyVersion(db, mutate) {
  const base = getPublished(db);
  const doc = structuredClone(base.doc);
  mutate(doc);
  const no = db.prepare('select max(version_no) v from content_versions').get().v + 1;
  db.prepare('insert into content_versions(version_no, doc, memo, requested_by, approved_by, published_by, restored_from, created_at) values (?,?,?,?,?,?,?,?)').run(no, j(doc), '옛 버전', 2, 2, 2, null, FIXED_NOW);
  return no; // 게시 중인 버전은 그대로 (base.version)
}

test('[8b-S5] restoreVersion refuses an old version that the current checks reject: 400 version_invalid, nothing published, the message says how to fix it', async () => {
  const db = await seeded();
  const live = getPublished(db).version;
  for (const mutate of [
    (doc) => { doc.sections.find((s) => s.type === 'hero').data.image = '/uploads/./media/old1.png'; },
    (doc) => { doc.settings.siteName = ''; },
    (doc) => { doc.settings.theme.accent = 'red'; },
  ]) {
    const no = addLegacyVersion(db, mutate);
    const before = listVersions(db).length;
    assert.throws(() => restoreVersion(db, PUBLISHER, no, '', FIXED_NOW), (e) => e.status === 400 && e.code === 'version_invalid' && e.message.includes(`v${no}`) && e.message.includes('초안으로 불러오기'), String(no));
    assert.equal(listVersions(db).length, before, 'no new version');
    assert.equal(getPublished(db).version, live, 'the published version did not change');
  }
});

test('[8b-S5] restoreVersion still publishes a valid old version (the cleaned copy), and the HTTP route answers 400 for an invalid one', async () => {
  const { client, close, db } = await startApp();
  try {
    const pub = await adminLogin(client(), 'publisher');
    const ok = await pub.json('POST', '/api/admin/content/versions/1/restore', { memo: '되돌림', basePublishedVersion: 1 });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const row = db.prepare('select restored_from from content_versions where version_no=?').get(ok.body.version);
    assert.equal(row.restored_from, 1);
    const no = addLegacyVersion(db, (doc) => { doc.settings.logo = '/uploads/media/../media/old1.png'; });
    const bad = await pub.json('POST', `/api/admin/content/versions/${no}/restore`, { basePublishedVersion: ok.body.version });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, 'version_invalid');
  } finally { await close(); }
});
