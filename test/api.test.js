import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, signupViaHttp, saveAvailabilityHttp } from './helpers.js';

test('signup → interview → today → accept → match via HTTP', async () => {
  const { client, db, close } = await startApp();
  try {
    db.prepare("insert into app_settings(key, value) values ('demo_accept_rate', '1')").run();
    const c = client();
    const s = await signupViaHttp(c);
    assert.equal(s.status, 201);
    assert.equal(s.body.user.realName, undefined);
    assert.equal(s.body.user.phone, undefined);
    assert.equal(s.body.user.phoneMasked, '010-****-4444');
    const me = await c.json('GET', '/api/auth/me');
    assert.equal(me.body.user.interviewDone, true);
    assert.equal(me.body.aiMode, 'basic');
    const today = await c.json('GET', '/api/app/today');
    assert.equal(today.status, 200);
    assert.ok(today.body.pick.candidate.nickname);
    assert.equal(today.body.pick.candidate.realName, undefined);
    assert.ok(today.body.pick.reason.sentence);
    assert.equal(today.body.demo.enabled, true);
    const d = await c.json('POST', '/api/app/today/decide', { decision: 'accept', candidateId: today.body.pick.candidate.id });
    assert.equal(d.status, 200);
    const pulse = await c.json('GET', '/api/app/pulse?since=0');
    assert.equal(pulse.body.matches.length, 1);
    const list = await c.json('GET', '/api/app/matches');
    assert.equal(list.body.items.length, 1);
    assert.equal(list.body.items[0].partner.id, today.body.pick.candidate.id);
  } finally { await close(); }
});

test('protected routes require login', async () => {
  const { client, close } = await startApp();
  try {
    const r = await client().json('GET', '/api/app/today');
    assert.equal(r.status, 401);
    assert.equal(r.body.error, 'login_required');
  } finally { await close(); }
});

test('home shell injects published theme and title', async () => {
  const { base, close } = await startApp();
  try {
    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /--accent:#CF352C/);
    assert.match(html, /<title>썸바다/);
    const board = await fetch(`${base}/board`);
    assert.equal(board.status, 200);
    for (const p of ['/signup', '/login', '/app', '/app/today', '/admin/login', '/admin']) assert.equal((await fetch(base + p)).status, 200, p);
  } finally { await close(); }
});

test('preview requires admin session', async () => {
  const { client, close } = await startApp();
  try {
    const r = await client().json('GET', '/api/site?preview=draft');
    assert.equal(r.status, 403);
    assert.equal(r.body.error, 'preview_forbidden');
  } finally { await close(); }
});

test('public site omits hidden sections and menus', async () => {
  const { client, db, close } = await startApp();
  try {
    const row = db.prepare('select doc from content_versions where version_no=1').get();
    const doc = JSON.parse(row.doc);
    doc.sections.find((s) => s.type === 'voices').visible = false;
    doc.menus.find((m) => m.id === 'm-faq').visible = false;
    db.prepare('update content_versions set doc=? where version_no=1').run(JSON.stringify(doc));
    const r = await client().json('GET', '/api/site');
    assert.equal(r.body.version, 1);
    assert.ok(!r.body.doc.sections.some((s) => s.type === 'voices'));
    assert.ok(!r.body.doc.menus.some((m) => m.id === 'm-faq'));
  } finally { await close(); }
});

test('board lists published posts with search and pagination', async () => {
  const { client, close } = await startApp();
  try {
    const c = client();
    const all = await c.json('GET', '/api/posts');
    assert.equal(all.body.total, 3);
    assert.equal(all.body.pageSize, 10);
    assert.equal(all.body.items[0].pinned, true);
    const q = await c.json('GET', `/api/posts?q=${encodeURIComponent('안전')}`);
    assert.equal(q.body.total, 1);
    const cat = await c.json('GET', '/api/posts?category=tip');
    assert.equal(cat.body.total, 1);
    const one = await c.json('GET', `/api/posts/${all.body.items[0].id}`);
    assert.ok(one.body.post.body.length > 0);
    assert.equal((await c.json('GET', '/api/posts/9999')).status, 404);
  } finally { await close(); }
});

test('inquiry form stores message and validates agreement', async () => {
  const { client, db, close } = await startApp();
  try {
    const c = client();
    assert.equal((await c.json('POST', '/api/inquiries', { name: '김바다', contact: 'a@b.com', message: '문의합니다', agree: false })).status, 400);
    assert.equal((await c.json('POST', '/api/inquiries', { name: '김바다', contact: 'a@b.com', message: '문의합니다', agree: true })).status, 201);
    assert.equal(db.prepare('select count(*) c from inquiries').get().c, 1);
  } finally { await close(); }
});

test('avatar svg escapes nickname and is deterministic', async () => {
  const { base, close } = await startApp();
  try {
    const r = await fetch(`${base}/avatar/1.svg`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /image\/svg\+xml/);
    const svg = await r.text();
    assert.equal(svg, await (await fetch(`${base}/avatar/1.svg`)).text());
    assert.doesNotMatch(svg, /<script/i);
  } finally { await close(); }
});

test('chat, coordinate, confirm, met, feedback over HTTP', async () => {
  const { client, db, close } = await startApp();
  try {
    db.prepare("insert into app_settings(key, value) values ('demo_accept_rate', '1')").run();
    const c = client();
    await signupViaHttp(c, { phone: '01066667777', nickname: '약속테스터' });
    const pick = (await c.json('GET', '/api/app/today')).body.pick;
    await c.json('POST', '/api/app/today/decide', { decision: 'accept', candidateId: pick.candidate.id });
    const matchId = (await c.json('GET', '/api/app/matches')).body.items[0].id;
    const sent = await c.json('POST', `/api/app/matches/${matchId}/messages`, { body: '제 번호 010-1234-5678 이에요' });
    assert.equal(sent.body.filtered.flagged, true);
    assert.equal((await c.json('POST', `/api/app/matches/${matchId}/messages`, { body: 'ㄱ'.repeat(501) })).status, 400);
    const detail = await c.json('GET', `/api/app/matches/${matchId}`);
    assert.ok(detail.body.messages.length >= 2); // 내 메시지 + 데모 답장
    // 가능 시간을 상대와 겹치게
    const partnerPattern = JSON.parse(db.prepare('select availability from users where id=?').get(pick.candidate.id).availability);
    assert.equal((await saveAvailabilityHttp(c, partnerPattern)).status, 200);
    const co = await c.json('POST', `/api/app/matches/${matchId}/coordinate`);
    assert.equal(co.status, 200);
    assert.ok(co.body.proposal, JSON.stringify(co.body));
    assert.equal(co.body.appointment.status, 'proposed');
    await c.json('GET', '/api/app/pulse?since=0'); // 데모 확정 처리
    const appt = (await c.json('GET', `/api/app/matches/${matchId}`)).body.appointment;
    assert.equal(appt.status, 'confirmed');
    assert.equal((await c.json('POST', `/api/app/appointments/${appt.id}/met`)).body.appointment.status, 'done');
    const fb = await c.json('POST', `/api/app/appointments/${appt.id}/feedback`, { rating: 5, again: true, tags: ['매너가 좋아요'], comment: '좋았어요' });
    assert.equal(fb.status, 200);
    const me = await c.json('GET', '/api/app/me');
    assert.ok(me.body.events.some((e) => e.signal === 'feedback'));
    assert.ok(me.body.history.length >= 3);
    assert.deepEqual(Object.keys(me.body.model.w).length, 8);
  } finally { await close(); }
});

test('candidates search, interest limit and block over HTTP', async () => {
  const { client, close } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c, { phone: '01012121212', nickname: '후보테스터' });
    const list = await c.json('GET', '/api/app/candidates');
    assert.equal(list.body.items.length, 20);
    assert.equal(list.body.interestLeft, 3);
    const byDistrict = await c.json('GET', `/api/app/candidates?district=${encodeURIComponent('수영구')}`);
    assert.ok(byDistrict.body.items.every((x) => x.candidate.district === '수영구'));
    const id = list.body.items[0].candidate.id;
    const it = await c.json('POST', `/api/app/candidates/${id}/interest`);
    assert.equal(it.body.interestLeft, 2);
    assert.equal((await c.json('POST', '/api/app/blocks', { targetId: id })).status, 200);
    assert.ok(!(await c.json('GET', '/api/app/candidates')).body.items.some((x) => x.candidate.id === id));
    assert.equal((await c.json('POST', '/api/app/reports', { targetId: id, reason: 'fake', detail: '테스트' })).status, 400, '대화방 없이는 신고할 수 없어요 (8차-b R3)');
  } finally { await close(); }
});

test('profile photo upload accepts images and rejects others', async () => {
  const { client, close } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c, { phone: '01034343434', nickname: '사진테스터', finishInterview: false });
    const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
    const good = new FormData();
    good.append('photo', new Blob([png], { type: 'image/png' }), 'me.png');
    const r = await c.raw('POST', '/api/app/me/photo', { form: good });
    assert.equal(r.status, 200);
    const { photoUrl } = await r.json();
    assert.match(photoUrl, /^\/uploads\/profile\/[0-9a-f]{32}\.png$/);
    const bad = new FormData();
    bad.append('photo', new Blob(['<svg></svg>'], { type: 'image/svg+xml' }), 'x.svg');
    assert.equal((await c.raw('POST', '/api/app/me/photo', { form: bad })).status, 400);
  } finally { await close(); }
});

test('published theme color wins over tokens.css defaults', async () => {
  const { base, db, close } = await startApp();
  try {
    const row = db.prepare('select doc from content_versions where version_no=1').get();
    const doc = JSON.parse(row.doc);
    doc.settings.theme.accent = '#2F6FDB';
    db.prepare('update content_versions set doc=? where version_no=1').run(JSON.stringify(doc));
    const html = await (await fetch(`${base}/`)).text();
    // tokens.css 의 :root 기본값보다 우선해야 함 → 더 구체적인 선택자(html:root) 또는 tokens.css 뒤에 위치
    const themeAt = html.indexOf('--accent:#2F6FDB');
    const tokensAt = html.indexOf('/assets/css/tokens.css');
    assert.ok(themeAt > 0);
    assert.ok(/html:root\{--accent:#2F6FDB/.test(html) || themeAt > tokensAt, 'theme style must override tokens.css');
  } finally { await close(); }
});

test('a pick already saved for today is hidden and cannot be decided once either side blocks', async () => {
  for (const blockedBy of ['me', 'them']) {
    const { client, close, db } = await startApp();
    try {
      db.prepare("insert into app_settings(key, value) values ('demo_accept_rate', '1')").run();
      const c = client();
      await signupViaHttp(c);
      const first = (await c.json('GET', '/api/app/today')).body.pick;
      assert.ok(first, 'no pick');
      const me = db.prepare('select id from users where is_demo=0').get().id;
      const [from, to] = blockedBy === 'me' ? [me, first.candidate.id] : [first.candidate.id, me];
      db.prepare('insert into blocks(user_id, target_id, created_at) values (?,?,?)').run(from, to, Date.now());
      const again = await c.json('GET', '/api/app/today');
      assert.equal(again.body.pick, null, blockedBy);
      assert.equal(again.body.reasonCode, 'no_candidates');
      const d = await c.json('POST', '/api/app/today/decide', { decision: 'accept', candidateId: first.candidate.id });
      assert.equal(d.status, 409, blockedBy);
      assert.equal(d.body.error, 'no_pick');
      const row = db.prepare('select candidate_id, action from daily_picks where user_id=?').all(me);
      assert.equal(row.length, 1); // 저장된 줄은 지우지 않고, 새로 뽑지도 않는다
      assert.equal(row[0].candidate_id, first.candidate.id);
      assert.equal(row[0].action, null);
      assert.equal(db.prepare('select count(*) c from decisions where from_id=?').get(me).c, 0);
    } finally { await close(); }
  }
});

test('a decision without a numeric candidateId is refused (400) and records nothing', async () => {
  const { client, close, db } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c);
    const me = db.prepare('select id from users where is_demo=0').get().id;
    assert.ok((await c.json('GET', '/api/app/today')).body.pick);
    for (const bad of [undefined, null, 0, -3, 1.5, '5', true, 'abc']) {
      const r = await c.json('POST', '/api/app/today/decide', { decision: 'accept', candidateId: bad });
      assert.equal(r.status, 400, `candidateId ${JSON.stringify(bad)} -> ${r.status} ${JSON.stringify(r.body)}`);
    }
    assert.equal(db.prepare('select count(*) c from decisions where from_id=?').get(me).c, 0);
  } finally { await close(); }
});

test('a decision names the candidate the member saw: a stale id after the day moves on is refused and nothing is recorded', async () => {
  const { client, close, db } = await startApp();
  try {
    const c = client();
    await signupViaHttp(c);
    const me = db.prepare('select id from users where is_demo=0').get().id;
    const first = (await c.json('GET', '/api/app/today')).body.pick;
    assert.equal((await c.json('POST', '/api/app/today/decide', { decision: 'pass', reason: 'distance', candidateId: first.candidate.id })).status, 200);
    assert.equal((await c.json('POST', '/api/app/demo/advance-day')).status, 200);
    const second = (await c.json('GET', '/api/app/today')).body.pick;
    assert.ok(second && second.candidate.id !== first.candidate.id, 'the next day must offer someone else');
    // 화면에는 어제 상대가 떠 있는데 서버의 오늘 추천은 새 상대인 경우
    const stale = await c.json('POST', '/api/app/today/decide', { decision: 'accept', candidateId: first.candidate.id });
    assert.equal(stale.status, 409, JSON.stringify(stale.body));
    assert.equal(stale.body.error, 'not_today_pick');
    assert.equal(db.prepare("select count(*) c from decisions where from_id=? and kind='accept'").get(me).c, 0);
    assert.equal(db.prepare('select action from daily_picks where user_id=? and candidate_id=?').get(me, second.candidate.id).action, null);
    // 새 상대의 id 로는 결정할 수 있다
    assert.equal((await c.json('POST', '/api/app/today/decide', { decision: 'accept', candidateId: second.candidate.id })).status, 200);
  } finally { await close(); }
});

// ----- 관문 ① 3차: 이미 매칭된 뒤 오늘의 추천을 다시 열면 대화 번호가 함께 온다 -----
test("today's pick carries matchId once the member accepted and the match exists; null before, after a pass, and while the other side has not answered", async () => {
  // 데모 상대가 바로 수락하는 경우
  const first = await startApp();
  try {
    first.db.prepare("insert into app_settings(key, value) values ('demo_accept_rate', '1')").run();
    const c = first.client();
    await signupViaHttp(c);
    const t0 = (await c.json('GET', '/api/app/today')).body.pick;
    assert.equal(t0.matchId, null);
    assert.equal((await c.json('POST', '/api/app/today/decide', { decision: 'accept', candidateId: t0.candidate.id })).status, 200);
    const list = await c.json('GET', '/api/app/matches');
    assert.equal(list.body.items.length, 1);
    const t1 = (await c.json('GET', '/api/app/today')).body.pick;
    assert.equal(t1.action, 'accept');
    assert.equal(t1.matchId, list.body.items[0].id);
  } finally { await first.close(); }

  // 상대가 아직 답하지 않은 경우 (데모 상대의 응답이 한참 뒤로 잡힘)
  const second = await startApp({ delayMs: 3600000 });
  try {
    const c = second.client();
    await signupViaHttp(c);
    const t0 = (await c.json('GET', '/api/app/today')).body.pick;
    await c.json('POST', '/api/app/today/decide', { decision: 'accept', candidateId: t0.candidate.id });
    const t1 = (await c.json('GET', '/api/app/today')).body.pick;
    assert.equal(t1.action, 'accept');
    assert.equal(t1.matchId, null);
    assert.equal((await c.json('GET', '/api/app/matches')).body.items.length, 0);
  } finally { await second.close(); }

  // 패스한 경우: 이미 다른 경로로 매칭돼 있어도 '내가 수락한' 추천이 아니므로 null
  const third = await startApp();
  try {
    const c = third.client();
    await signupViaHttp(c);
    const me = third.db.prepare('select id from users where is_demo=0').get().id;
    const t0 = (await c.json('GET', '/api/app/today')).body.pick;
    assert.equal((await c.json('POST', '/api/app/today/decide', { decision: 'pass', reason: 'distance', candidateId: t0.candidate.id })).status, 200);
    third.db.prepare('insert into matches(user_a, user_b, created_at) values (?,?,?)').run(Math.min(me, t0.candidate.id), Math.max(me, t0.candidate.id), Date.now());
    const t1 = (await c.json('GET', '/api/app/today')).body.pick;
    assert.equal(t1.action, 'pass');
    assert.equal(t1.matchId, null);
  } finally { await third.close(); }
});
