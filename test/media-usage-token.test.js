// 고침 9차-b: 미디어 강제 삭제(force=1)는 화면이 본 '사용 위치' 확인값(usageToken)을 함께 보낸다.
// 없으면 400 usage_token_required, 지금 계산한 값과 다르면 409 usage_changed (지우지 않음). 읽기·확인·삭제는 한 거래다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { addMedia } from '../server/services/media.js';
import { startApp, adminLogin, FIXED_NOW } from './helpers.js';

const NAME = 'dddd4444dddd4444dddd4444dddd4444.png';
const URL_OF = `/uploads/media/${NAME}`;
const addPost = (db, { cover = null, status = 'published' } = {}) => Number(db.prepare(
  "insert into posts(category, title, body, cover_image, pinned, status, created_at, updated_at) values ('notice', '시험 글', '본문', ?, 0, ?, ?, ?)",
).run(cover, status, FIXED_NOW, FIXED_NOW).lastInsertRowid);
const publishedNo = (db) => Number(db.prepare("select value from site_state where key='published_version'").get().value);
function putPublished(db, fn) {
  const v = publishedNo(db);
  const doc = JSON.parse(db.prepare('select doc from content_versions where version_no=?').get(v).doc);
  fn(doc);
  db.prepare('update content_versions set doc=? where version_no=?').run(JSON.stringify(doc), v);
}
const rows = (db, id) => db.prepare('select count(*) c from media where id=?').get(id).c;

async function setup(opts = {}) {
  const made = await startApp({ now: () => FIXED_NOW });
  const { db, app } = made;
  db.prepare('delete from posts').run();
  const dir = join(app.locals.ctx.uploadsDir, 'media');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, NAME);
  writeFileSync(file, 'x');
  const media = addMedia(db, { filename: NAME, originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
  if (opts.draftPost) addPost(db, { cover: URL_OF, status: 'draft' });
  const ed = made.client();
  await adminLogin(ed, 'editor');
  const pub = made.client();
  await adminLogin(pub, 'publisher');
  return { ...made, media, file, ed, pub };
}

test('[9차-b] the 409 in_use body, GET /media and GET /media/:id/usage carry the same usageToken (and usageNote)', async () => {
  const s = await setup({ draftPost: true });
  try {
    const del = await s.ed.json('DELETE', `/api/admin/media/${s.media.id}`);
    assert.equal(del.status, 409);
    assert.equal(typeof del.body.usageToken, 'string');
    assert.match(del.body.usageToken, /^[0-9a-f]{16}$/);
    assert.equal(del.body.usageNote, null);
    const list = (await s.ed.json('GET', '/api/admin/media')).body;
    assert.equal(list.items.find((m) => m.id === s.media.id).usageToken, del.body.usageToken);
    const one = (await s.ed.json('GET', `/api/admin/media/${s.media.id}/usage`)).body;
    assert.equal(one.usageToken, del.body.usageToken);
    assert.deepEqual(one.usage, del.body.usage);
  } finally { await s.close(); }
});

test('[9차-b] the token changes when the usage list, the "maybe" list or the live-site flag changes', async () => {
  const s = await setup();
  try {
    const tok = async () => (await s.ed.json('GET', `/api/admin/media/${s.media.id}/usage`)).body.usageToken;
    const t0 = await tok();
    assert.equal(await tok(), t0, '같은 상태에서는 같은 값');
    const draft = addPost(s.db, { cover: URL_OF, status: 'draft' });
    const t1 = await tok();
    assert.notEqual(t1, t0, '쓰는 곳이 생기면 달라진다');
    s.db.prepare("update posts set status='published' where id=?").run(draft);
    const t2 = await tok();
    assert.notEqual(t2, t1, '사용 위치 글자는 같아도 공개 중인 곳이 되면 달라진다');
    s.db.prepare('delete from posts').run();
    putPublished(s.db, (d) => { d.settings.favicon = '/uploads//media/zzzz.png'; });
    const t3 = await tok();
    assert.notEqual(t3, t0, '모르는 모양(usageMaybe)이 생기면 달라진다');
  } finally { await s.close(); }
});

test('[9차-b] force=1 without usageToken is 400 usage_token_required and nothing is deleted (editor and publisher alike)', async () => {
  const s = await setup({ draftPost: true });
  try {
    for (const who of [s.ed, s.pub]) {
      const r = await who.json('DELETE', `/api/admin/media/${s.media.id}?force=1`);
      assert.equal(r.status, 400);
      assert.equal(r.body.error, 'usage_token_required');
      const empty = await who.json('DELETE', `/api/admin/media/${s.media.id}?force=1&usageToken=`);
      assert.equal(empty.status, 400);
      assert.equal(empty.body.error, 'usage_token_required');
    }
    assert.equal(rows(s.db, s.media.id), 1);
    assert.equal(existsSync(s.file), true);
  } finally { await s.close(); }
});

test('[9차-b] force=1 with the token the screen saw deletes the row and the file; a wrong-looking token is usage_changed', async () => {
  const s = await setup({ draftPost: true });
  try {
    const seen = (await s.ed.json('DELETE', `/api/admin/media/${s.media.id}`)).body.usageToken;
    const bad = await s.ed.json('DELETE', `/api/admin/media/${s.media.id}?force=1&usageToken=0000000000000000`);
    assert.equal(bad.status, 409);
    assert.equal(bad.body.error, 'usage_changed');
    assert.equal(rows(s.db, s.media.id), 1);
    const ok = await s.ed.json('DELETE', `/api/admin/media/${s.media.id}?force=1&usageToken=${seen}`);
    assert.equal(ok.status, 200);
    assert.equal(rows(s.db, s.media.id), 0);
    assert.equal(existsSync(s.file), false);
  } finally { await s.close(); }
});

test('[9차-b] the image became used on the published doc after the screen looked: the old token gets 409 usage_changed with the fresh usage and token, row and file stay; the fresh token then works for the publisher', async () => {
  const s = await setup({ draftPost: true });
  try {
    const seen = (await s.ed.json('DELETE', `/api/admin/media/${s.media.id}`)).body; // 화면이 본 경고 (초안 글에서만 쓰임)
    putPublished(s.db, (d) => { d.sections.find((x) => x.type === 'hero').data.image = URL_OF; }); // 그 사이 공개 중인 홈페이지가 쓰게 됨
    const stale = await s.pub.json('DELETE', `/api/admin/media/${s.media.id}?force=1&usageToken=${seen.usageToken}`);
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'usage_changed');
    assert.equal(stale.body.message, '그 사이 이 이미지를 쓰는 곳이 바뀌었어요. 다시 확인해 주세요.');
    assert.ok(stale.body.usage.includes('게시된 홈페이지'), '지금의 사용 위치');
    assert.ok(Array.isArray(stale.body.usageMaybe));
    assert.ok('usageNote' in stale.body);
    assert.match(stale.body.usageToken, /^[0-9a-f]{16}$/);
    assert.notEqual(stale.body.usageToken, seen.usageToken);
    assert.equal(rows(s.db, s.media.id), 1, '지우면 안 돼요');
    assert.equal(existsSync(s.file), true);
    // 새 값으로는 지울 수 있다
    const fresh = await s.pub.json('DELETE', `/api/admin/media/${s.media.id}?force=1&usageToken=${stale.body.usageToken}`);
    assert.equal(fresh.status, 200);
    assert.equal(rows(s.db, s.media.id), 0);
    assert.equal(existsSync(s.file), false);
  } finally { await s.close(); }
});

test('[9차-b] check order: an editor with a stale token gets usage_changed (409) before publisher_required (403); with the fresh token the editor gets 403 on a live image', async () => {
  const s = await setup({ draftPost: true });
  try {
    const seen = (await s.ed.json('DELETE', `/api/admin/media/${s.media.id}`)).body;
    putPublished(s.db, (d) => { d.sections.find((x) => x.type === 'hero').data.image = URL_OF; });
    const stale = await s.ed.json('DELETE', `/api/admin/media/${s.media.id}?force=1&usageToken=${seen.usageToken}`);
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'usage_changed');
    const fresh = await s.ed.json('DELETE', `/api/admin/media/${s.media.id}?force=1&usageToken=${stale.body.usageToken}`);
    assert.equal(fresh.status, 403);
    assert.equal(fresh.body.error, 'publisher_required');
    assert.equal(rows(s.db, s.media.id), 1);
    assert.equal(existsSync(s.file), true);
  } finally { await s.close(); }
});

test('[9차-b] the image stopped being used after the screen looked: the old token also gets 409 usage_changed (the screen shows the new state instead of deleting blindly)', async () => {
  const s = await setup({ draftPost: true });
  try {
    const seen = (await s.ed.json('DELETE', `/api/admin/media/${s.media.id}`)).body;
    s.db.prepare('delete from posts').run();
    const stale = await s.ed.json('DELETE', `/api/admin/media/${s.media.id}?force=1&usageToken=${seen.usageToken}`);
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'usage_changed');
    assert.deepEqual(stale.body.usage, []);
    assert.equal(rows(s.db, s.media.id), 1);
  } finally { await s.close(); }
});

test('[소스 확인][9차-b] the token check and the delete run inside one transaction (tx) in the delete route', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../server/routes/admin/media.js', import.meta.url), 'utf8');
  const del = src.slice(src.indexOf("r.delete('/media/:id'"));
  assert.match(del, /tx\(db,/);
  assert.ok(del.indexOf('usage_changed') < del.indexOf('publisher_required'), '확인값 비교가 승인자 확인보다 먼저');
  assert.ok(del.indexOf('tx(db,') < del.indexOf('usage_changed') && del.indexOf('tx(db,') < del.indexOf('deleteMediaRow('), '읽기·비교·삭제가 한 거래 안');
});

// ----------------------------------------------------------------- 고침 10차 [6]: 확인값은 경고창에 보여 준 것 전부에서 만든다

test('[10차-4] an image used by two posts of which one is public: the usage strings show which post is public, and the token changes when the other one becomes public', async () => {
  const s = await setup();
  try {
    const live = addPost(s.db, { cover: URL_OF, status: 'published' });
    const draft = addPost(s.db, { cover: URL_OF, status: 'draft' });
    const usageOf = async () => (await s.ed.json('GET', `/api/admin/media/${s.media.id}/usage`)).body;
    const before = await usageOf();
    assert.deepEqual(before.usage, [`게시글 #${live} 시험 글 (공개 중)`, `게시글 #${draft} 시험 글`]);
    s.db.prepare("update posts set status='published' where id=?").run(draft);
    const after = await usageOf();
    assert.deepEqual(after.usage, [`게시글 #${live} 시험 글 (공개 중)`, `게시글 #${draft} 시험 글 (공개 중)`]);
    assert.notEqual(after.usageToken, before.usageToken, '나머지 글이 공개되면 확인값이 달라진다');
    // 옛 확인값으로 강제 삭제하면 지우지 않고 새 상태를 돌려준다 (편집자도 승인자도 같다)
    const stale = await s.pub.json('DELETE', `/api/admin/media/${s.media.id}?force=1&usageToken=${before.usageToken}`);
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'usage_changed');
    assert.deepEqual(stale.body.usage, after.usage);
    assert.equal(rows(s.db, s.media.id), 1);
  } finally { await s.close(); }
});

test('[10차-4] the pending-approval copy is listed even when the draft has the image too, and the token changes when only the copy stops using it', async () => {
  const s = await setup();
  try {
    const doc = JSON.parse(s.db.prepare('select doc from content_draft where id=1').get().doc);
    doc.sections.find((x) => x.type === 'hero').data.image = URL_OF;
    s.db.prepare('update content_draft set doc=?, request_snapshot=? where id=1').run(JSON.stringify(doc), JSON.stringify(doc));
    const usageOf = async () => (await s.ed.json('GET', `/api/admin/media/${s.media.id}/usage`)).body;
    const both = await usageOf();
    assert.deepEqual(both.usage, ['초안 홈페이지', '승인 대기 요청'], '초안에도 있어도 보관본 위치를 생략하지 않는다');
    const bare = JSON.parse(JSON.stringify(doc));
    bare.sections.find((x) => x.type === 'hero').data.image = '';
    s.db.prepare('update content_draft set request_snapshot=? where id=1').run(JSON.stringify(bare));
    const onlyDraft = await usageOf();
    assert.deepEqual(onlyDraft.usage, ['초안 홈페이지']);
    assert.notEqual(onlyDraft.usageToken, both.usageToken, '보관본에서만 빠져도 확인값이 달라진다');
    const stale = await s.ed.json('DELETE', `/api/admin/media/${s.media.id}?force=1&usageToken=${both.usageToken}`);
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'usage_changed');
  } finally { await s.close(); }
});

test('[10차-4] the "maybe" list names a public post too (number, title, whether it is public)', async () => {
  const s = await setup();
  try {
    const BAD = '/uploads/./media/zzzz.png';
    const live = addPost(s.db, { cover: BAD, status: 'published' });
    const draft = addPost(s.db, { cover: BAD, status: 'draft' });
    const body = (await s.ed.json('GET', `/api/admin/media/${s.media.id}/usage`)).body;
    assert.deepEqual(body.usageMaybe, [`게시글 #${live} 시험 글 (공개 중)`, `게시글 #${draft} 시험 글`]);
  } finally { await s.close(); }
});

test('[11차-S2] the token is built from separate fields, not from the printed text: a private post titled "봄 (공개 중)" and a public post titled "봄" print the same text but have different tokens', async () => {
  const s = await setup();
  try {
    const other = addPost(s.db, { cover: URL_OF, status: 'published' }); // 이미 공개 중인 다른 글이 있어서 '공개 중인 화면에 쓰이는가' 는 처음부터 참이다
    const id = addPost(s.db, { cover: URL_OF, status: 'draft' });
    s.db.prepare("update posts set title='봄 (공개 중)' where id=?").run(id);
    const usageOf = async () => (await s.ed.json('GET', `/api/admin/media/${s.media.id}/usage`)).body;
    const before = await usageOf();
    assert.equal(before.usage.length, 2);
    assert.equal(before.usage[0], `게시글 #${other} 시험 글 (공개 중)`);
    assert.equal(before.usage[1], `게시글 #${id} 봄 (공개 중)`);
    s.db.prepare("update posts set title='봄', status='published' where id=?").run(id);
    const after = await usageOf();
    assert.deepEqual(after.usage, before.usage, '화면에 보이는 글자는 같다');
    assert.notEqual(after.usageToken, before.usageToken, '그래도 확인값은 다르다');
    const stale = await s.pub.json('DELETE', `/api/admin/media/${s.media.id}?force=1&usageToken=${before.usageToken}`);
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'usage_changed');
    assert.equal(rows(s.db, s.media.id), 1);
  } finally { await s.close(); }
});

test('[11차-S2] the same overlap on the "maybe" side: a post with an address the saving rule refuses, private titled "봄 (공개 중)" then public titled "봄", changes the token too', async () => {
  const s = await setup();
  try {
    addPost(s.db, { cover: '/uploads/./media/y.png', status: 'published' }); // 이미 공개 중인 모르는 모양이 있어 live 는 처음부터 참이다
    const id = addPost(s.db, { cover: '/uploads/./media/x.png', status: 'draft' });
    s.db.prepare("update posts set title='봄 (공개 중)' where id=?").run(id);
    const usageOf = async () => (await s.ed.json('GET', `/api/admin/media/${s.media.id}/usage`)).body;
    const before = await usageOf();
    assert.equal(before.usageMaybe.length, 2);
    assert.equal(before.usageMaybe[1], `게시글 #${id} 봄 (공개 중)`);
    s.db.prepare("update posts set title='봄', status='published' where id=?").run(id);
    const after = await usageOf();
    assert.deepEqual(after.usageMaybe, before.usageMaybe, '화면에 보이는 글자는 같다');
    assert.notEqual(after.usageToken, before.usageToken);
  } finally { await s.close(); }
});
