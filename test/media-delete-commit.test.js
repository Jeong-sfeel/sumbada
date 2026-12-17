// 고침 9차-c: 이미지 파일은 DB 줄 삭제가 확정(COMMIT)된 뒤에 지운다. 확정이 실패하면 줄도 파일도 그대로다 (줄은 남고 파일만 없어지는 일이 없다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addMedia, deleteMediaRow, removeMediaFile } from '../server/services/media.js';
import { startApp, adminLogin, FIXED_NOW } from './helpers.js';

const NAME = 'ffff6666ffff6666ffff6666ffff6666.png';

async function setup() {
  const made = await startApp({ now: () => FIXED_NOW });
  made.db.prepare('delete from posts').run();
  const dir = join(made.app.locals.ctx.uploadsDir, 'media');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, NAME);
  writeFileSync(file, 'x');
  const media = addMedia(made.db, { filename: NAME, originalName: 'a.png', mime: 'image/png', size: 1 }, FIXED_NOW);
  const ed = made.client();
  await adminLogin(ed, 'editor');
  return { ...made, dir, file, media, ed };
}
const rows = (db, id) => db.prepare('select count(*) c from media where id=?').get(id).c;
const quiet = (fn) => { const o = console.error; console.error = () => {}; return Promise.resolve().then(fn).finally(() => { console.error = o; }); };

test('[9차-c] DELETE /media/:id: if the COMMIT fails, the row stays AND the file stays (the file is removed only after the commit)', async () => {
  const s = await setup();
  try {
    const realExec = s.db.exec.bind(s.db);
    let failed = 0;
    s.db.exec = (sql) => { if (/^\s*COMMIT\b/i.test(sql) && !failed) { failed += 1; throw new Error('injected commit failure'); } return realExec(sql); };
    const r = await quiet(() => s.ed.json('DELETE', `/api/admin/media/${s.media.id}`));
    delete s.db.exec;
    assert.equal(failed, 1, '확정 단계가 실제로 돌았다');
    assert.equal(r.status, 500);
    assert.equal(rows(s.db, s.media.id), 1, '줄은 남는다');
    assert.equal(existsSync(s.file), true, '파일도 남는다');
    // 다음 시도는 정상으로 지워진다
    assert.equal((await s.ed.json('DELETE', `/api/admin/media/${s.media.id}`)).status, 200);
    assert.equal(rows(s.db, s.media.id), 0);
    assert.equal(existsSync(s.file), false);
  } finally { await s.close(); }
});

test('[9차-c] deleteMediaRow only touches the table and says which file to remove afterwards; removeMediaFile removes it (a failure is logged, a missing file is silent)', async () => {
  const s = await setup();
  try {
    const plan = deleteMediaRow(s.db, s.media.id, false);
    assert.equal(plan.file, NAME);
    assert.equal(rows(s.db, s.media.id), 0);
    assert.equal(existsSync(s.file), true, '줄만 지웠다');
    removeMediaFile(s.app.locals.ctx.uploadsDir, plan.file);
    assert.equal(existsSync(s.file), false);
    removeMediaFile(s.app.locals.ctx.uploadsDir, plan.file); // 이미 없다: 조용히 끝난다
    const logged = [];
    const o = console.error; console.error = (...a) => logged.push(a.join(' '));
    try { removeMediaFile(s.app.locals.ctx.uploadsDir, 'x.png', { unlinkSync() { throw Object.assign(new Error('locked'), { code: 'EBUSY' }); } }); } finally { console.error = o; }
    assert.ok(logged.some((l) => l.includes('EBUSY')));
  } finally { await s.close(); }
});

test('[9차-c] the "another row with the same key keeps the file" decision is made inside the transaction: deleteMediaRow gives file=null and the file stays', async () => {
  const s = await setup();
  try {
    const upper = NAME.toUpperCase().replace('.PNG', '.png');
    s.db.prepare('insert into media(filename, original_name, mime, size, alt, uploaded_by, created_at) values (?,?,?,?,?,?,?)').run(upper, 'b.png', 'image/png', 1, '', null, FIXED_NOW);
    const plan = deleteMediaRow(s.db, s.media.id, false);
    assert.equal(plan.file, null);
    removeMediaFile(s.app.locals.ctx.uploadsDir, plan.file);
    assert.equal(existsSync(s.file), true);
    // 이름이 이미지 이름 모양이 아닌 줄도 파일을 건드리지 않는다
    s.db.prepare("update media set filename='..x' where filename=?").run(upper);
    const odd = s.db.prepare("select id from media where filename='..x'").get().id;
    assert.equal(deleteMediaRow(s.db, odd, false).file, null);
  } finally { await s.close(); }
});

test('[소스 확인][9차-c] the delete route removes the file only after its try/catch (which holds the tx) has ended, and never calls deleteMedia (the row-then-file order itself is tested in media-delete-order.test.js)', () => {
  const route = readFileSync(new URL('../server/routes/admin/media.js', import.meta.url), 'utf8');
  const del = route.slice(route.indexOf("r.delete('/media/:id'"));
  assert.ok(del.includes('removeMediaFile('));
  assert.ok(!del.includes('deleteMedia('), '파일까지 지우는 deleteMedia 를 거래 안에서 부르지 않는다');
  assert.ok(!del.includes('unlinkSync'));
  const txAt = del.indexOf('tx(db');
  const catchAt = del.indexOf('} catch (err)');
  assert.ok(txAt > -1 && catchAt > txAt, 'tx 는 try 안');
  assert.ok(del.indexOf('removeMediaFile(') > catchAt, 'catch 가 끝난 뒤 (tx 가 확정된 뒤) 파일을 지운다');
});
