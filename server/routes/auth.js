// 회원 인증 API — 인증번호, 가입, 로그인
import { Router } from 'express';
import { ah } from '../lib/http.js';
import { requestCode, checkCode, effectiveVerifyMode } from '../services/verification.js';
import { createUser, loginUser, publicView } from '../services/users.js';
import { getSetting } from '../services/settings.js';
import { createSession, destroySession, setSessionCookie, clearSessionCookie, readCookie, COOKIE } from '../auth/sessions.js';
import { loadUser } from '../auth/middleware.js';

export function authRouter() {
  const r = Router();

  r.post('/request-code', ah(async (req, res) => {
    const { db, now } = req.app.locals.ctx;
    res.json(requestCode(db, { target: req.body?.target, purpose: req.body?.purpose }, now()));
  }));

  r.post('/verify-code', ah(async (req, res) => {
    const { db, now } = req.app.locals.ctx;
    res.json(checkCode(db, { target: req.body?.target, purpose: req.body?.purpose, code: req.body?.code }, now()));
  }));

  r.post('/signup', ah(async (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const user = await createUser(db, req.body || {}, now());
    const { token } = createSession(db, 'user', user.id, now());
    setSessionCookie(res, 'user', token);
    res.status(201).json({ user: publicView(user, { self: true }) });
  }));

  r.post('/login', ah(async (req, res) => {
    const { db, now } = req.app.locals.ctx;
    const user = await loginUser(db, req.body?.phone, req.body?.password);
    const { token } = createSession(db, 'user', user.id, now());
    setSessionCookie(res, 'user', token);
    res.json({ user: publicView(user, { self: true }) });
  }));

  r.post('/logout', (req, res) => {
    destroySession(req.app.locals.ctx.db, 'user', readCookie(req, COOKIE.user));
    clearSessionCookie(res, 'user');
    res.json({ ok: true });
  });

  r.get('/me', (req, res) => {
    const { db, agent } = req.app.locals.ctx;
    const user = loadUser(req);
    res.json({
      user: user && user.status === 'active' ? publicView(user, { self: true }) : null,
      aiMode: agent.mode,
      demoMode: getSetting(db, 'demo_mode'),
      verifyMode: effectiveVerifyMode(db),
      birthYearRange: [getSetting(db, 'birth_year_min'), getSetting(db, 'birth_year_max')],
    });
  });

  return r;
}
