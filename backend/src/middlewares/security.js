import cors from 'cors';
import { randomUUID } from 'node:crypto';
import { HttpError } from '../config/errors.js';

export const SESSION_COOKIE = 'agenda_session';
export const CSRF_COOKIE = 'agenda_csrf';
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export function parseCookies(header) {
  const jar = {};
  if (typeof header !== 'string') return jar;
  for (const entry of header.split(';')) {
    const equals = entry.indexOf('=');
    if (equals === -1) continue;
    const name = entry.slice(0, equals).trim();
    const value = entry.slice(equals + 1).trim();
    try {
      jar[name] = decodeURIComponent(value);
    } catch {
      jar[name] = value;
    }
  }
  return jar;
}

/** Request id, cookies, cabeçalhos de segurança, CORS restrito e log de acesso. */
export function baseMiddleware({ config, logger }) {
  const origins = new Set(config.corsOrigins);
  const corsHandler = cors({
    credentials: true,
    origin: (origin, done) => {
      if (!origin) done(null, false);
      else if (origins.has(origin)) done(null, true);
      else done(new HttpError(403, 'Origem não autorizada.', 'ORIGIN_NOT_ALLOWED'));
    },
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-CSRF-Token', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'Idempotent-Replayed', 'Retry-After'],
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    maxAge: 600,
  });
  return (req, res, next) => {
    req.id = /^[A-Za-z0-9_-]{8,64}$/.test(req.get('X-Request-Id') ?? '') ? req.get('X-Request-Id') : randomUUID();
    req.cookies = parseCookies(req.headers.cookie);
    res.set({
      'X-Request-Id': req.id,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Resource-Policy': 'same-site',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      ...(config.production ? { 'Strict-Transport-Security': 'max-age=15552000; includeSubDomains' } : {}),
    });
    if (req.path.startsWith('/api')) res.set('Cache-Control', 'no-store');
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      if (req.path === '/api/health') return;
      logger.info('request', {
        requestId: req.id,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        ms: Number((process.hrtime.bigint() - started) / 1_000_000n),
        userId: req.auth?.user.id,
      });
    });
    return corsHandler(req, res, next);
  };
}

/**
 * Proteção CSRF para autenticação por cookie (não se aplica a Bearer):
 *  1. Origin/Referer, quando presentes, devem estar na lista de origens permitidas.
 *  2. Em /api/v1, é exigido o cabeçalho X-CSRF-Token igual ao cookie agenda_csrf (double-submit).
 */
export function csrfProtection({ config }) {
  const origins = new Set(config.corsOrigins);
  return (req, _res, next) => {
    if (SAFE.has(req.method) || !req.auth || req.auth.via !== 'cookie') return next();
    let origin = req.get('Origin') ?? null;
    if (!origin && req.get('Referer')) {
      try {
        origin = new URL(req.get('Referer')).origin;
      } catch {
        return next(new HttpError(403, 'Origem não autorizada.', 'ORIGIN_NOT_ALLOWED'));
      }
    }
    // Com SameSite=None o cookie viaja entre sites: exige Origin explícita também nas rotas legadas.
    if (!origin && config.cookieSameSite === 'none')
      return next(new HttpError(403, 'Origem não autorizada.', 'ORIGIN_NOT_ALLOWED'));
    if (origin && !origins.has(origin)) return next(new HttpError(403, 'Origem não autorizada.', 'ORIGIN_NOT_ALLOWED'));
    if (req.originalUrl.startsWith('/api/v1')) {
      const header = req.get('X-CSRF-Token');
      if (!header || header !== req.cookies[CSRF_COOKIE])
        return next(new HttpError(403, 'Token CSRF ausente ou inválido.', 'CSRF_INVALID'));
    }
    return next();
  };
}

export function cookieOptions(config) {
  return { httpOnly: true, secure: config.production, sameSite: config.cookieSameSite, path: '/' };
}
