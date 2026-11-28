import { randomBytes } from 'node:crypto';
import { CSRF_COOKIE, SESSION_COOKIE, cookieOptions } from '../middlewares/security.js';

export function createAuthController(ctx, service) {
  const meta = (req) => ({ req, ip: req.ip, userAgent: req.get('User-Agent') });

  /** Define cookies de sessão e CSRF; o token só vai no corpo para clientes mobile. */
  function startSession(req, res, { user, session }, clientType, status = 200) {
    const csrfToken = randomBytes(24).toString('base64url');
    const maxAge = ctx.config.sessionTtlMs;
    res.cookie(SESSION_COOKIE, session.token, { ...cookieOptions(ctx.config), maxAge });
    res.cookie(CSRF_COOKIE, csrfToken, { ...cookieOptions(ctx.config), httpOnly: false, maxAge });
    res.status(status);
    return {
      user,
      csrfToken,
      expiresAt: session.expiresAt,
      ...(clientType === 'mobile' ? { token: session.token } : {}),
    };
  }

  const clearCookies = (res) => {
    res.clearCookie(SESSION_COOKIE, cookieOptions(ctx.config));
    res.clearCookie(CSRF_COOKIE, { ...cookieOptions(ctx.config), httpOnly: false });
  };

  return {
    register: async (req, res) => {
      res.status(202);
      return service.register(req.valid.body, meta(req));
    },
    login: async (req, res) => {
      const { clientType, ...credentials } = req.valid.body;
      return startSession(req, res, await service.login(credentials, meta(req)), clientType);
    },
    logout: async (req, res) => {
      await service.logout(req.auth.session.id, meta(req));
      clearCookies(res);
      return { ok: true };
    },
    logoutAll: async (req, res) => {
      const result = await service.logoutAll(req.auth.user.id, meta(req));
      clearCookies(res);
      return result;
    },
    me: async (req) => service.me(req.auth.user.id),
    updateMe: async (req) => service.updateMe(req.auth.user.id, req.valid.body),
    csrf: async (req, res) => {
      const csrfToken = randomBytes(24).toString('base64url');
      res.cookie(CSRF_COOKIE, csrfToken, { ...cookieOptions(ctx.config), httpOnly: false, maxAge: ctx.config.sessionTtlMs });
      return { csrfToken };
    },
    sessions: async (req) =>
      (await service.listSessions(req.auth.user.id)).map((s) => ({ ...s, current: s.id === req.auth.session.id })),
    revokeSession: async (req, res) => {
      await service.revokeSession(req.auth.user.id, req.valid.params.id, meta(req));
      if (req.valid.params.id === req.auth.session.id) clearCookies(res);
      res.status(204);
    },
    forgot: async (req, res) => {
      await service.forgotPassword(req.valid.body, meta(req));
      res.status(202);
      return { message: 'Se este e-mail estiver cadastrado, enviaremos um link de recuperação.' };
    },
    reset: async (req) => {
      await service.resetPassword(req.valid.body, meta(req));
      return { ok: true };
    },
    changePassword: async (req) => {
      await service.changePassword(req.auth, req.valid.body, meta(req));
      return { ok: true };
    },
    verifyEmail: async (req) => {
      await service.verifyEmail(req.valid.body, meta(req));
      return { ok: true };
    },
    resendVerification: async (req, res) => {
      await service.resendVerification(req.auth.user.id);
      res.status(202);
      return { message: 'Se o e-mail ainda não foi confirmado, enviaremos um novo link.' };
    },
    google: async (req, res) => {
      const { clientType, ...body } = req.valid.body;
      return startSession(req, res, await service.googleLogin(body, meta(req)), clientType);
    },
    googleLinkConfirm: async (req) => {
      await service.confirmGoogleLink(req.valid.body, meta(req));
      return { ok: true };
    },
    googleLink: async (req) => {
      await service.linkGoogle(req.auth, req.valid.body, meta(req));
      return { ok: true };
    },
    deactivate: async (req, res) => {
      await service.deactivate(req.auth, req.valid.body, meta(req));
      clearCookies(res);
      return { ok: true };
    },
  };
}
