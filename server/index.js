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
  app.locals.ctx = { db, agent, now, delayMs: opts.delayMs ?? cfg.demoResponseDelayMs, uploadsDir, backupsDir, timers,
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
  app.use('/uploads/media', express.static(join(uploadsDir, 'media'), { maxAge: '1d', fallthrough: false }));
  app.use('/uploads/profile', express.static(join(uploadsDir, 'profile'), { maxAge: '1d', fallthrough: false }));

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
        const file = autoBackup(db, backupsDir, now(), 14, uploadsDir);
        logAudit(db, { actorType: 'system', action: 'backup.auto', detail: { file: file.split(/[\\/]/).pop() } }, now());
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
  const port = config.port;
  app.listen(port, () => {
    console.log(`\n🌊 썸바다 서버가 켜졌어요 → http://localhost:${port}`);
    console.log(`   관리자 화면 → http://localhost:${port}/admin  (관리자 비밀번호는 .env 에 정한 값)`);
    console.log(`   AI 바다: ${agent.mode === 'claude' ? `Claude 연결됨 (${agent.model})` : '기본 모드 (API 키 없음)'}\n`);
  });
}
