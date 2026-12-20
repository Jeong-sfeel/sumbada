// 회원 인증 API — 인증번호, 가입, 로그인
import { Router } from 'express';
import { ah } from '../lib/http.js';
import { requestCode, checkCode, effectiveVerifyMode, normalizeTarget } from '../services/verification.js';
import { assertBelow } from '../lib/rate-limit.js';
import { createUser, loginUser, publicView } from '../services/users.js';
import { getSetting } from '../services/settings.js';
import { createSession, destroySession, setSessionCookie, clearSessionCookie, readCookie, COOKIE } from '../auth/sessions.js';
import { loadUser, assertActor } from '../auth/middleware.js';
import { actorTag } from '../services/data-marker.js';

export function authRouter() {
  const r = Router();

  r.post('/request-code', ah(async (req, res) => {
    const { db, now, limits, demoPhoneOnly } = req.app.locals.ctx;
    const purpose = req.body?.purpose;
    // 형식이 틀린 요청은 여기서 400 으로 끝나고 세지 않는다. 번호는 숫자만 남긴 값으로 센다 (010-5555-4444 = 01055554444).
    const target = normalizeTarget(req.body?.target, purpose);
    const t = now();
    const key = `${purpose}:${target}`;
    const ip = req.ip || 'unknown';
    // 두 한도를 모두 통과한 요청만 센다 (막힌 요청은 어느 창도 늘리지 않는다). 확인부터 세기까지는 기다림 없이 한 번에 이어진다.
    assertBelow(limits.codeIp, ip, t);
    assertBelow(limits.codeTarget, key, t);
    limits.codeIp.hit(ip, t);
    limits.codeTarget.hit(key, t);
    res.json(requestCode(db, { target, purpose }, t, { demoPhoneOnly }));
  }));

  r.post('/verify-code', ah(async (req, res) => {
    const { db, now } = req.app.locals.ctx;
    res.json(checkCode(db, { target: req.body?.target, purpose: req.body?.purpose, code: req.body?.code }, now()));
  }));

  r.post('/signup', ah(async (req, res) => {
    const { db, now, demoPhoneOnly } = req.app.locals.ctx;
    const user = await createUser(db, req.body || {}, now(), { demoPhoneOnly });
    const { token } = createSession(db, 'user', user.id, now());
    setSessionCookie(res, 'user', token);
    res.status(201).json({ user: publicView(user, { self: true }) });
  }));

  r.post('/login', ah(async (req, res) => {
    const { db, now, limits } = req.app.locals.ctx;
    // 번호 형식이 틀리면 세지 않고 loginUser 의 기존 401 으로 간다.
    let phone = null;
    try { phone = normalizeTarget(req.body?.phone, 'phone'); } catch { /* 형식이 틀린 번호 */ }
    if (phone) {
      assertBelow(limits.loginFail, phone, now());
      // 비밀번호 검사는 기다림이 있어서, 검사가 끝난 뒤에 세면 동시에 들어온 요청이 한도를 한꺼번에 지나간다. 그래서 기다리기 전에 이번 시도를 먼저 센다.
      limits.loginFail.hit(phone, now());
    }
    const user = await loginUser(db, req.body?.phone, req.body?.password);
    if (phone) limits.loginFail.reset(phone); // 성공하면 그 번호의 횟수를 지운다 (실패·정지 계정은 센 그대로)
    const { token } = createSession(db, 'user', user.id, now());
    setSessionCookie(res, 'user', token);
    res.json({ user: publicView(user, { self: true }) });
  }));

  r.post('/logout', (req, res) => {
    // 옛 탭의 [로그아웃] 이 같은 브라우저에서 새로 로그인한 다른 계정을 로그아웃시키지 않게: 로그인한 계정이 있고 머리글이 다른 계정을 말하면 거절한다 (로그인·가입·me 는 검사하지 않는다).
    const current = loadUser(req);
    if (current) assertActor(req, `u${current.id}`);
    destroySession(req.app.locals.ctx.db, 'user', readCookie(req, COOKIE.user));
    clearSessionCookie(res, 'user');
    res.json({ ok: true });
  });

  r.get('/me', (req, res) => {
    const { db, agent } = req.app.locals.ctx;
    const user = loadUser(req);
    const active = user && user.status === 'active';
    res.json({
      user: active ? publicView(user, { self: true }) : null,
      ...(active ? { actor: actorTag(db, 'u', user.id) } : {}), // 화면이 setActor 에 그대로 넣는 계정 표시 (u<번호>.<데이터 표시>)
      aiMode: agent.mode,
      demoMode: getSetting(db, 'demo_mode'),
      verifyMode: effectiveVerifyMode(db),
      birthYearRange: [getSetting(db, 'birth_year_min'), getSetting(db, 'birth_year_max')],
    });
  });

  return r;
}
