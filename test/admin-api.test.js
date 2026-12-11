import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { startApp, adminLogin, signupViaHttp, TEST_ADMIN_PASSWORDS } from './helpers.js';

const heroTitle = (doc) => doc.sections.find((s) => s.type === 'hero')?.data.title;

test('editor cannot publish; publisher can; public reflects only after approval', async () => {
  const { client, base, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const content = await ed.json('GET', '/api/admin/content');
    assert.equal(content.status, 200);
    const draft = content.body.draft.doc;
    draft.sections.find((s) => s.type === 'hero').data.title = 'E2E 제목';
    assert.equal((await ed.json('PUT', '/api/admin/content/draft', { doc: draft })).status, 200);
    assert.deepEqual((await ed.json('GET', '/api/admin/content')).body.diff, ['sections[hero].data.title']);
    assert.equal((await ed.json('POST', '/api/admin/content/approve', {})).status, 403);
    assert.equal((await ed.json('POST', '/api/admin/content/request', { memo: '테스트' })).status, 200);
    assert.equal((await ed.json('PUT', '/api/admin/content/draft', { doc: draft })).status, 409);
    const pub0 = await (await fetch(`${base}/api/site`)).json();
    assert.notEqual(heroTitle(pub0.doc), 'E2E 제목');
    assert.equal(heroTitle((await ed.json('GET', '/api/site?preview=draft')).body.doc), 'E2E 제목');
    const pub = await adminLogin(client(), 'publisher');
    const appr = await pub.json('POST', '/api/admin/content/approve', {});
    assert.equal(appr.status, 200);
    assert.equal(appr.body.version, 2);
    assert.equal(heroTitle((await (await fetch(`${base}/api/site`)).json()).doc), 'E2E 제목');
    // 바로 복원
    const rs = await pub.json('POST', '/api/admin/content/versions/1/restore', { memo: '원래대로' });
    assert.equal(rs.body.version, 3);
    assert.notEqual(heroTitle((await (await fetch(`${base}/api/site`)).json()).doc), 'E2E 제목');
    assert.equal((await pub.json('GET', '/api/admin/content/versions')).body.items.length, 3);
    assert.equal(heroTitle((await pub.json('GET', '/api/site?preview=v2')).body.doc), 'E2E 제목');
  } finally { await close(); }
});

test('missing csrf header is rejected', async () => {
  const { client, close } = await startApp();
  try {
    const c = await adminLogin(client(), 'editor');
    c.setCsrf(null);
    const r = await c.json('POST', '/api/admin/content/request', { memo: 'x' });
    assert.equal(r.status, 403);
    assert.equal(r.body.error, 'csrf');
  } finally { await close(); }
});

test('must change password before other admin APIs', async () => {
  const { client, close } = await startApp();
  try {
    const c = client();
    const login = await c.json('POST', '/api/admin/auth/login', { username: 'editor', password: TEST_ADMIN_PASSWORDS.editor });
    assert.equal(login.body.mustChangePassword, true);
    c.setCsrf(login.body.csrf);
    assert.equal((await c.json('GET', '/api/admin/content')).body.error, 'must_change_password');
    assert.equal((await c.json('POST', '/api/admin/auth/change-password', { current: TEST_ADMIN_PASSWORDS.editor, next: 'short' })).status, 400);
    assert.equal((await c.json('POST', '/api/admin/auth/change-password', { current: TEST_ADMIN_PASSWORDS.editor, next: TEST_ADMIN_PASSWORDS.editor })).status, 400);
    assert.equal((await c.json('POST', '/api/admin/auth/change-password', { current: TEST_ADMIN_PASSWORDS.editor, next: 'editor-New!2026' })).status, 200);
    assert.equal((await c.json('GET', '/api/admin/content')).status, 200);
    const me = await c.json('GET', '/api/admin/auth/me');
    assert.ok(me.body.perms.includes('content.edit'));
    assert.ok(!me.body.perms.includes('content.publish'));
  } finally { await close(); }
});

test('change-password refuses a value on the reject list and leaves the password unchanged', async () => {
  const x = `Rj${randomBytes(8).toString('hex')}9`; // 영문+숫자, 10자 이상, TEST_ADMIN_PASSWORDS 와 다른 값
  const rejected = [createHash('sha256').update(x).digest('hex')];
  const { client, close } = await startApp({ rejectedPasswordHashes: rejected });
  try {
    const c = client();
    const login = await c.json('POST', '/api/admin/auth/login', { username: 'owner', password: TEST_ADMIN_PASSWORDS.owner });
    assert.equal(login.status, 200);
    c.setCsrf(login.body.csrf);
    const r = await c.json('POST', '/api/admin/auth/change-password', { current: TEST_ADMIN_PASSWORDS.owner, next: x });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'rejected_password');
    assert.ok(!JSON.stringify(r.body).includes(x));
    const again = await client().json('POST', '/api/admin/auth/login', { username: 'owner', password: TEST_ADMIN_PASSWORDS.owner });
    assert.equal(again.status, 200);
    const viaRejected = await client().json('POST', '/api/admin/auth/login', { username: 'owner', password: x });
    assert.equal(viaRejected.status, 401);
  } finally { await close(); }
});

test('login locks after 5 failures', async () => {
  const { client, close } = await startApp();
  try {
    const c = client();
    for (let i = 0; i < 5; i++) assert.equal((await c.json('POST', '/api/admin/auth/login', { username: 'owner', password: 'wrong' })).status, 401);
    const r = await c.json('POST', '/api/admin/auth/login', { username: 'owner', password: TEST_ADMIN_PASSWORDS.owner });
    assert.equal(r.status, 423);
    assert.equal(r.body.error, 'locked');
  } finally { await close(); }
});

test('moderator cannot edit content; owner-only backup restore', async () => {
  const { client, close } = await startApp();
  try {
    const mod = await adminLogin(client(), 'moderator');
    assert.equal((await mod.json('GET', '/api/admin/content')).status, 403);
    assert.equal((await mod.json('GET', '/api/admin/users')).status, 200);
    const pub = await adminLogin(client(), 'publisher');
    assert.equal((await pub.json('GET', '/api/admin/backup')).status, 200);
    assert.equal((await pub.json('GET', '/api/admin/backup?members=1')).status, 403);
    const form = new FormData();
    form.append('file', new Blob(['{}'], { type: 'application/json' }), 'b.json');
    assert.equal((await pub.raw('POST', '/api/admin/backup/restore', { form })).status, 403);
    assert.equal((await pub.json('PUT', '/api/admin/settings', { demo_mode: false })).status, 403);
  } finally { await close(); }
});

test('every admin write is audited', async () => {
  const { client, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const draft = (await ed.json('GET', '/api/admin/content')).body.draft.doc;
    draft.settings.tagline = '감사 로그 테스트';
    await ed.json('PUT', '/api/admin/content/draft', { doc: draft });
    await ed.json('POST', '/api/admin/content/request', { memo: '' });
    const pub = await adminLogin(client(), 'publisher');
    await pub.json('POST', '/api/admin/content/approve', {});
    const actions = (await pub.json('GET', '/api/admin/audit')).body.items.map((x) => x.action);
    for (const a of ['content.save', 'content.request', 'content.approve', 'auth.login', 'auth.password_change']) assert.ok(actions.includes(a), a);
  } finally { await close(); }
});

test('owner backup download, restore roundtrip, and db file', async () => {
  const { client, base, close } = await startApp();
  try {
    const owner = await adminLogin(client(), 'owner');
    const dl = await owner.raw('GET', '/api/admin/backup?members=1');
    assert.equal(dl.status, 200);
    assert.match(dl.headers.get('content-disposition'), /sumbada-backup-\d{8}-\d{4,6}\.json/);
    const backupText = await dl.text();
    const backup = JSON.parse(backupText);
    assert.equal(backup.includesMembers, true);
    assert.equal(backup.tables.admins, undefined);
    // 변경 → 복원
    const draft = (await owner.json('GET', '/api/admin/content')).body.draft.doc;
    draft.sections.find((s) => s.type === 'hero').data.title = '복원 전 제목';
    await owner.json('PUT', '/api/admin/content/draft', { doc: draft });
    await owner.json('POST', '/api/admin/content/request', {});
    await owner.json('POST', '/api/admin/content/approve', {});
    const form = new FormData();
    form.append('file', new Blob([backupText], { type: 'application/json' }), 'backup.json');
    const rs = await owner.raw('POST', '/api/admin/backup/restore', { form });
    assert.equal(rs.status, 200);
    assert.notEqual(heroTitle((await (await fetch(`${base}/api/site`)).json()).doc), '복원 전 제목');
    const dbf = await owner.raw('GET', '/api/admin/backup/db');
    assert.equal(dbf.status, 200);
    assert.equal(Buffer.from(await dbf.arrayBuffer()).subarray(0, 15).toString(), 'SQLite format 3');
  } finally { await close(); }
});

test('posts, media, venues, members, reports, inquiries, settings, admins, stats', async () => {
  const { client, db, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const created = await ed.json('POST', '/api/admin/posts', { category: 'event', title: '이벤트', body: '본문', pinned: false });
    assert.equal(created.status, 201);
    const pid = created.body.post.id;
    assert.equal((await ed.json('POST', `/api/admin/posts/${pid}/request`)).body.post.status, 'pending');
    const pub = await adminLogin(client(), 'publisher');
    assert.equal((await pub.json('POST', `/api/admin/posts/${pid}/approve`)).body.post.status, 'published');
    assert.equal((await pub.json('GET', '/api/posts?category=event')).body.total, 1);

    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const f = new FormData();
    f.append('file', new Blob([png], { type: 'image/png' }), 'banner.png');
    f.append('alt', '배너');
    const up = await ed.raw('POST', '/api/admin/media', { form: f });
    assert.equal(up.status, 201);
    const media = (await up.json()).media;
    assert.match(media.url, /^\/uploads\/media\/[0-9a-f]{32}\.png$/);
    assert.equal((await ed.json('GET', '/api/admin/media')).body.items.length, 1);
    const bad = new FormData();
    bad.append('file', new Blob(['<svg/>'], { type: 'image/svg+xml' }), 'x.svg');
    assert.equal((await ed.raw('POST', '/api/admin/media', { form: bad })).status, 400);

    const v = await ed.json('POST', '/api/admin/venues', { name: '테스트 카페거리', district: '수영구', kind: '카페', lat: 35.15, lng: 129.11, description: '설명', isPublic: true, visible: true });
    assert.equal(v.status, 201);
    assert.equal((await ed.json('PUT', `/api/admin/venues/${v.body.venue.id}`, { name: '바뀐 카페거리', district: '수영구', kind: '카페', lat: 35.15, lng: 129.11, description: '', isPublic: true, visible: false })).body.venue.visible, false);

    // 회원·신고·문의 (운영자)
    const userClient = client();
    await signupViaHttp(userClient, { phone: '01020202020', nickname: '신고대상', finishInterview: false });
    const mod = await adminLogin(client(), 'moderator');
    const users = await mod.json('GET', `/api/admin/users?q=${encodeURIComponent('신고대상')}`);
    assert.equal(users.body.total, 1);
    const target = users.body.items[0];
    assert.equal(target.phone, '010-****-2020');
    assert.equal((await mod.json('POST', `/api/admin/users/${target.id}/suspend`, { reason: '테스트 정지' })).status, 200);
    assert.equal((await userClient.json('GET', '/api/app/today')).body.error, 'suspended');
    await mod.json('POST', `/api/admin/users/${target.id}/unsuspend`);
    db.prepare("insert into reports(reporter_id, target_id, reason, created_at, updated_at) values (1, ?, 'fake', 0, 0)").run(target.id);
    const rep = (await mod.json('GET', '/api/admin/reports?status=received')).body.items[0];
    assert.equal((await mod.json('PUT', `/api/admin/reports/${rep.id}`, { status: 'done', action: 'warn', note: '경고 처리' })).body.report.status, 'done');
    db.prepare("insert into inquiries(name, contact, message, created_at, updated_at) values ('a','b','c',0,0)").run();
    const inq = (await mod.json('GET', '/api/admin/inquiries')).body.items[0];
    assert.equal((await mod.json('PUT', `/api/admin/inquiries/${inq.id}`, { status: 'done' })).status, 200);

    // 설정·관리자 (최고관리자)
    const owner = await adminLogin(client(), 'owner');
    assert.equal((await owner.json('PUT', '/api/admin/settings', { interest_daily_limit: 5 })).body.settings.interest_daily_limit, 5);
    assert.equal((await owner.json('PUT', '/api/admin/settings', { verify_mode: 'nope' })).status, 400);
    const na = await owner.json('POST', '/api/admin/admins', { username: 'editor2', displayName: '편집자2', role: 'editor' });
    assert.equal(na.status, 201);
    assert.ok(na.body.tempPassword.length >= 12);
    assert.equal((await owner.json('PUT', `/api/admin/admins/${na.body.admin.id}`, { role: 'publisher', displayName: '승인자2' })).body.admin.role, 'publisher');
    const stats = await owner.json('GET', '/api/admin/stats');
    assert.equal(stats.body.kpis.members, 1);
  } finally { await close(); }
});

test('verification codes are not listed for admins in external SMS mode', async () => {
  const { client, close } = await startApp();
  try {
    const owner = await adminLogin(client(), 'owner');
    await owner.json('PUT', '/api/admin/settings', { verify_mode: 'sms' });
    const r = await client().json('POST', '/api/auth/request-code', { target: '01066667777', purpose: 'phone' });
    assert.equal(r.status, 503);
    assert.equal(r.body.error, 'verify_unavailable');
    assert.equal(r.body.demoCode, undefined);
    const mod = await adminLogin(client(), 'moderator');
    const codes = await mod.json('GET', '/api/admin/verification-codes');
    assert.equal(codes.body.mode, 'sms');
    assert.deepEqual(codes.body.items, []);
  } finally { await close(); }
});

test('verification codes visible to moderator only in admin mode', async () => {
  const { client, close } = await startApp();
  try {
    const owner = await adminLogin(client(), 'owner');
    await owner.json('PUT', '/api/admin/settings', { verify_mode: 'admin' });
    const u = client();
    const r = await u.json('POST', '/api/auth/request-code', { target: '01045454545', purpose: 'phone' });
    assert.equal(r.body.demoCode, undefined);
    const mod = await adminLogin(client(), 'moderator');
    const codes = await mod.json('GET', '/api/admin/verification-codes');
    assert.ok(codes.body.items.some((x) => x.target === '01045454545'));
    const ed = await adminLogin(client(), 'editor');
    assert.equal((await ed.json('GET', '/api/admin/verification-codes')).status, 403);
  } finally { await close(); }
});

test('COOKIE_SECURE=1 marks session cookies Secure for HTTPS deployments', async () => {
  const { client, close } = await startApp();
  process.env.COOKIE_SECURE = '1';
  try {
    const res = await client().raw('POST', '/api/admin/auth/login', { body: { username: 'owner', password: TEST_ADMIN_PASSWORDS.owner } });
    assert.match(res.headers.getSetCookie().join(';'), /;\s*Secure/i);
  } finally { delete process.env.COOKIE_SECURE; await close(); }
});

test('editors cannot remove published posts or images used on the live homepage', async () => {
  const { client, db, close } = await startApp();
  try {
    const ed = await adminLogin(client(), 'editor');
    const pubPost = db.prepare("select id from posts where status='published' limit 1").get().id;
    assert.equal((await ed.json('DELETE', `/api/admin/posts/${pubPost}`)).body.error, 'publisher_required');
    assert.equal((await ed.json('PUT', `/api/admin/posts/${pubPost}`, { category: 'notice', title: '몰래 수정', body: '본문' })).body.error, 'publisher_required');
    const f = new FormData();
    f.append('file', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'live.png');
    const media = (await (await ed.raw('POST', '/api/admin/media', { form: f })).json()).media;
    const row = db.prepare('select doc from content_versions where version_no=1').get();
    const doc = JSON.parse(row.doc);
    doc.sections.find((s) => s.type === 'hero').data.image = media.url;
    db.prepare('update content_versions set doc=? where version_no=1').run(JSON.stringify(doc));
    const del = await ed.json('DELETE', `/api/admin/media/${media.id}?force=1`);
    assert.equal(del.status, 403);
    assert.equal(del.body.error, 'publisher_required');
    const pub = await adminLogin(client(), 'publisher');
    assert.equal((await pub.json('DELETE', `/api/admin/media/${media.id}?force=1`)).status, 200);
  } finally { await close(); }
});
