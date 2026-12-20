// 썸바다 서버 — 홈페이지·회원 앱·관리자 CMS 를 한 프로세스에서 제공합니다.
import express from 'express';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ROOT, loadConfig } from './config.js';
import { openDb } from './db.js';
import { seedIfEmpty } from './seed/index.js';
import { AdminPasswordError } from './auth/admin-password-policy.js';
import { createAgent } from './ai/agent.js';
import { HttpError } from './lib/http.js';
import { isImageName } from './lib/image-names.js';
import { createLimits } from './lib/rate-limit.js';
import { loadUser, loadAdmin } from './auth/middleware.js';
import { can } from './auth/roles.js';
import { pagesRouter } from './routes/pages.js';
import { publicRouter } from './routes/public.js';
import { authRouter } from './routes/auth.js';
import { appRouter } from './routes/app.js';
import { matchRouter } from './routes/match.js';
import { adminRouter } from './routes/admin/index.js';
import { autoBackup } from './services/backup.js';
import { logAudit } from './services/audit.js';
import { purgeOldInquiries } from './services/inquiries.js';

const DAY_MS = 24 * 3600 * 1000;

export async function createApp(opts = {}) {
  const cfg = loadConfig();
  const dbPath = opts.dbPath ?? cfg.dbPath;
  const uploadsDir = opts.uploadsDir ?? cfg.uploadsDir;
  const backupsDir = opts.backupsDir ?? cfg.backupsDir;
  for (const d of [join(uploadsDir, 'media'), join(uploadsDir, 'profile'), backupsDir]) mkdirSync(d, { recursive: true });

  const db = openDb(dbPath);
  try {
    await seedIfEmpty(db, { adminPasswords: opts.adminPasswords ?? cfg.adminPasswords, rejectedPasswordHashes: opts.rejectedPasswordHashes });
  } catch (err) {
    try { db.close(); } catch { /* 이미 닫힘 */ }
    throw err;
  }
  const agent = createAgent({ db, apiKey: opts.apiKey ?? cfg.anthropicApiKey, model: cfg.anthropicModel, client: opts.agentClient || null });
  const now = opts.now || (() => Date.now());
  const timers = [];

  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1); // Nginx·Render 등 프록시 뒤에서 실제 접속 IP를 감사 로그에 남기기
  app.locals.ctx = { db, agent, now, delayMs: opts.delayMs ?? cfg.demoResponseDelayMs, demoPhoneOnly: opts.demoPhoneOnly ?? cfg.demoPhoneOnly, uploadsDir, backupsDir, timers, limits: createLimits(),
    ...(opts.rejectedPasswordHashes ? { rejectedPasswordHashes: opts.rejectedPasswordHashes } : {}) };

  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN' });
    next();
  });
  app.use(express.json({ limit: '2mb' }));

  // 정적 파일
  app.use('/assets', express.static(join(ROOT, 'public', 'assets'), { maxAge: '1h' }));
  app.use('/shared', express.static(join(ROOT, 'public', 'shared'), { maxAge: '1h' }));
  app.get('/vendor/chart.umd.js', (req, res) => res.sendFile(join(ROOT, 'node_modules', 'chart.js', 'dist', 'chart.umd.js')));
  // 업로드 파일은 표가 '지금' 가리키는 것만 내준다 (폴더에 파일이 남아 있어도 표에서 빠졌으면 열리지 않는다).
  // 요청한 이름이 이미지 이름 규칙(server/lib/image-names.js)에 맞고, 표에 그 이름이 있을 때만 다음으로 넘긴다. 아니면 없는 파일과 같은 404.
  // 주소의 파일 이름 자리에 % 가 있으면 (풀기 전 원래 주소 기준) 404 다: 풀어서 보면 사용 검사(미디어 보관함의 '사용 중')가 보는 주소와 달라져서, 쓰이는 이미지가 경고 없이 지워질 수 있다.
  const notFound = () => new HttpError(404, 'not_found', '파일을 찾을 수 없어요.');
  const uploadName = (req) => {
    const name = req.path.slice(1); // req.path 는 풀기 전 주소다 ('/' 로 시작)
    return !name.includes('%') && isImageName(name) ? name : null;
  };
  app.use('/uploads/media', (req, res, next) => {
    const name = uploadName(req);
    if (name && db.prepare('select 1 from media where filename=?').get(name)) return next();
    return next(notFound());
  }, express.static(join(uploadsDir, 'media'), { maxAge: '1d', fallthrough: false }));
  // 프로필 사진은 로그인한 회원(이용 중인 계정만 — requireUser 와 같은 기준)이나, 회원 목록을 볼 수 있는 관리자(첫 비밀번호를 바꾼 뒤이고 members.view 권한이 있을 때 — requireAdmin('members.view') 와 같은 기준)에게만,
  // 그리고 그 파일이 지금 어떤 회원의 photo_path 일 때만 준다.
  // 아니면 없는 파일과 똑같이 404 (파일이 있는지도 알려 주지 않는다). 공유 캐시에 남지 않도록 private 으로 둔다.
  app.use('/uploads/profile', (req, res, next) => {
    const user = loadUser(req);
    const admin = loadAdmin(req);
    const adminOk = Boolean(admin) && !admin.must_change_pw && can(admin.role, 'members.view');
    if (!((user && user.status === 'active') || adminOk)) return next(notFound());
    const name = uploadName(req);
    if (name && db.prepare('select 1 from users where photo_path=?').get(`/uploads/profile/${name}`)) return next();
    return next(notFound());
  }, express.static(join(uploadsDir, 'profile'), {
    maxAge: '1d', fallthrough: false,
    setHeaders: (res) => { res.setHeader('Cache-Control', 'private, max-age=86400'); res.setHeader('Vary', 'Cookie'); },
  }));

  // API · 화면
  app.use(publicRouter());
  app.use('/api/auth', authRouter());
  app.use('/api/app', appRouter());
  app.use('/api/app', matchRouter());
  app.use('/api/admin', adminRouter());
  app.use(pagesRouter());

  app.use('/api', (req, res) => res.status(404).json({ error: 'not_found', message: '없는 주소예요.' }));
  app.use((req, res) => res.status(404).type('html').send('<!doctype html><meta charset="utf-8"><title>찾을 수 없어요</title><p style="font-family:sans-serif;padding:40px">페이지를 찾을 수 없어요. <a href="/">홈으로</a></p>'));

  // 오류 처리
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.code, message: err.message });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid_json', message: '요청 형식이 올바르지 않아요.' });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'too_large', message: '요청이 너무 커요.' });
    if (err?.name === 'MulterError') return res.status(400).json({ error: 'invalid_file', message: '파일을 올리지 못했어요.' });
    if (err?.status === 404 || err?.statusCode === 404) return res.status(404).json({ error: 'not_found', message: '파일을 찾을 수 없어요.' });
    console.error('[서버 오류]', err);
    return res.status(500).json({ error: 'server_error', message: '잠시 후 다시 시도해 주세요.' });
  });

  // 문의는 처리 완료 후 1년이 지나면 지운다 (시작할 때 한 번 + 24시간마다). 홈페이지 문의 폼의 안내 문구를 지키는 일이다.
  // 자동 백업보다 먼저 등록한다: 둘 다 setImmediate 라서, 시작할 때 만드는 백업에 지울 문의가 들어가지 않게.
  if (opts.purgeInquiries !== false) {
    const run = () => {
      try {
        purgeOldInquiries(db, now());
      } catch (err) {
        console.error('[문의 정리 실패]', err.message);
      }
    };
    setImmediate(run).unref?.();
    const t = setInterval(run, DAY_MS);
    t.unref?.();
    timers.push(t);
  }

  // 하루 1회 자동 백업 (시작할 때 한 번 + 24시간마다, 최근 14개 보관)
  if (opts.autoBackup !== false) {
    const run = () => {
      try {
        const report = {};
        const file = autoBackup(db, backupsDir, now(), 14, uploadsDir, 'auto', report);
        logAudit(db, { actorType: 'system', action: 'backup.auto', detail: { file: file.split(/[\\/]/).pop(), ...(report.filesSkipped ? { filesSkipped: true } : {}) } }, now());
      } catch (err) {
        console.error('[자동 백업 실패]', err.message);
      }
    };
    setImmediate(run).unref?.();
    const t = setInterval(run, DAY_MS);
    t.unref?.();
    timers.push(t);
  }

  const close = () => {
    for (const t of timers) clearInterval(t);
    try { db.close(); } catch { /* 이미 닫힘 */ }
  };
  return { app, db, agent, close, config: cfg };
}

// 직접 실행: node server/index.js
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let started;
  try {
    started = await createApp();
  } catch (err) {
    if (!(err instanceof AdminPasswordError)) throw err;
    console.error(err.message);
    process.exit(1);
  }
  const { app, agent, config } = started;
  const { port, host } = config;
  app.listen(port, host, (err) => {
    // 포트가 이미 쓰이는 등 듣기를 시작하지 못하면 '켜졌어요' 라고 하지 않고 알린 뒤 멈춘다 (E2E·reset 이 남의 서버를 우리 서버로 오해하지 않게).
    if (err) {
      console.error(`서버를 시작하지 못했어요 (${host || '모든 주소'}:${port}): ${err.message}`);
      process.exit(1);
    }
    console.log(`\n🌊 썸바다 서버가 켜졌어요 → http://localhost:${port}`);
    console.log(`   관리자 화면 → http://localhost:${port}/admin  (관리자 비밀번호는 .env 에 정한 값)`);
    console.log(`   AI 바다: ${agent.mode === 'claude' ? `Claude 연결됨 (${agent.model})` : '기본 모드 (API 키 없음)'}\n`);
  });
}
