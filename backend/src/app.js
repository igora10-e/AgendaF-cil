import express from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { getConfig } from './config/env.js';
import { HttpError, errorHandler } from './config/errors.js';
import { createDatabase } from './database/index.js';
import { migrate } from './database/migrate.js';
import { startJobs } from './jobs/index.js';
import { authenticate } from './middlewares/auth.js';
import { baseMiddleware, csrfProtection } from './middlewares/security.js';
import { modules } from './routes/index.js';
import { createGoogleVerifier } from './utils/google.js';
import { createLogger } from './utils/logger.js';
import { createMailer } from './utils/mailer.js';
import { createRateLimiter } from './utils/rateLimit.js';
import { mountRoutes } from './utils/routes.js';

/**
 * Cria a aplicação. Dependências externas são injetáveis (testes usam PGlite, relógio fixo,
 * e-mail e Google simulados). Retorna o app Express; `app.locals.ctx` expõe o contexto.
 */
export async function createApp({
  config = getConfig(),
  db,
  logger = createLogger(config.logLevel),
  clock,
  mailer,
  googleVerifier,
  rateLimits = true,
  startWorker = false,
  autoMigrate = false,
  modulesOverride,
} = {}) {
  const ownsDb = !db;
  db ??= await createDatabase({ url: config.databaseUrl, ssl: config.databaseSsl, max: config.databasePoolMax });
  if (autoMigrate) await migrate(db, { log: (m) => logger.info(m) });
  const now = () => new Date(clock ? clock() : Date.now());
  const ctx = {
    db,
    config,
    logger,
    clock,
    now,
    mailer: mailer === undefined ? createMailer(config.smtp) : mailer,
    googleVerifier:
      googleVerifier ??
      createGoogleVerifier({ clientId: config.googleClientId, now: () => now().getTime() }),
    limiter: createRateLimiter({ enabled: rateLimits, clock: () => now().getTime() }),
    services: {},
    routes: () => allRoutes,
  };
  const allRoutes = (modulesOverride ?? modules).flatMap((factory) => factory(ctx));

  const app = express();
  app.disable('x-powered-by');
  if (config.production && !config.trustProxy)
    logger.warn('TRUST_PROXY=0 em produção: atrás de proxy reverso o IP real não será usado nos limites de taxa.');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);
  app.use(baseMiddleware({ config, logger }));
  app.use(express.json({ limit: '700kb' }));
  app.use(authenticate(ctx));
  app.use(csrfProtection({ config }));
  app.get('/', (_req, res) =>
    res.json({ sistema: 'AgendaFacil', status: 'online', mensagem: 'Servidor funcionando corretamente', health: '/api/health', docs: config.swaggerEnabled ? '/api/docs' : undefined }),
  );
  app.use('/api', mountRoutes(allRoutes, ctx));
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Endpoint não encontrado.', 'NOT_FOUND')));
  if (existsSync(join(config.frontendDist, 'index.html'))) {
    app.use('/assets', express.static(join(config.frontendDist, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use('/images', express.static(join(config.frontendDist, 'images'), { maxAge: '1d', fallthrough: false }));
    app.get('/{*path}', (_req, res) => res.sendFile(join(config.frontendDist, 'index.html'), { headers: { 'Cache-Control': 'no-store' } }));
  }
  app.use((_req, _res, next) => next(new HttpError(404, 'Página não encontrada.', 'NOT_FOUND')));
  app.use(errorHandler(logger));

  const stopJobs = startWorker ? startJobs(ctx) : null;
  let closed = false;
  app.locals.ctx = ctx;
  app.locals.db = db;
  app.locals.close = async () => {
    if (closed) return;
    closed = true;
    if (stopJobs) await stopJobs();
    ctx.mailer?.close?.();
    if (ownsDb) await db.close();
  };
  return app;
}
