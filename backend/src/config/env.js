import 'dotenv/config';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const backendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const bool = (fallback) =>
  z
    .preprocess((v) => (v === '' ? undefined : v), z.enum(['true', 'false', '1', '0']).optional())
    .transform((value) => (value === undefined ? fallback : value === 'true' || value === '1'));
const int = (fallback, min = 0, max = Number.MAX_SAFE_INTEGER) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

const schema = z.object({
  ENVIRONMENT: z.enum(['development', 'test', 'production']).optional(),
  NODE_ENV: z.string().optional(),
  HOST: z.string().default('127.0.0.1'),
  PORT: int(8000, 0, 65535),
  PUBLIC_URL: z.string().url().optional(),
  FRONTEND_URL: z.string().url().optional(),
  DATABASE_URL: z.string().optional(),
  DATABASE_SSL: bool(false),
  DATABASE_POOL_MAX: int(10, 1, 100),
  CORS_ORIGINS: z.string().optional(),
  TRUST_PROXY: int(0, 0, 10),
  SESSION_TTL_DAYS: int(7, 1, 90),
  SCRYPT_COST: int(15, 10, 20),
  COOKIE_SAMESITE: z.enum(['strict', 'lax', 'none']).default('lax'),
  GOOGLE_CLIENT_ID: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: int(587, 1, 65535),
  SMTP_FROM: z.string().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  STORAGE_DRIVER: z.enum(['local']).default('local'),
  STORAGE_DIR: z.string().default('data/uploads'),
  MAX_UPLOAD_MB: int(5, 1, 50),
  LOGIN_MAX_FAILURES: int(5, 1, 50),
  LOGIN_LOCK_MINUTES: int(15, 1, 1440),
  DELETION_GRACE_DAYS: int(30, 0, 365),
  LOGIN_ATTEMPTS_RETENTION_DAYS: int(30, 1, 365),
  SWAGGER_ENABLED: bool(undefined),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
});

/** Valida e normaliza as variáveis de ambiente. Lança erro claro se algo estiver inválido. */
export function loadConfig(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Variáveis de ambiente inválidas: ${problems}`);
  }
  const e = parsed.data;
  const environment = e.ENVIRONMENT ?? (e.NODE_ENV === 'production' ? 'production' : 'development');
  const production = environment === 'production';
  const publicUrl = (e.PUBLIC_URL ?? `http://127.0.0.1:${e.PORT}`).replace(/\/$/, '');
  const devOrigins = [
    publicUrl,
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:3000',
    'http://localhost:3001',
    'http://127.0.0.1:3001',
    'http://localhost:8000',
    'http://127.0.0.1:8000',
  ];
  const corsOrigins = e.CORS_ORIGINS
    ? e.CORS_ORIGINS.split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean)
    : production
      ? [publicUrl]
      : devOrigins;
  if (production) {
    if (!e.DATABASE_URL) throw new Error('DATABASE_URL é obrigatório em produção.');
    if (!publicUrl.startsWith('https://')) throw new Error('PUBLIC_URL deve usar HTTPS em produção.');
    if (e.FRONTEND_URL && !e.FRONTEND_URL.startsWith('https://')) throw new Error('FRONTEND_URL deve usar HTTPS em produção.');
    if (corsOrigins.includes('*')) throw new Error('CORS_ORIGINS não pode conter "*" em produção.');
    if (e.SMTP_HOST && !e.SMTP_FROM) throw new Error('SMTP_FROM é obrigatório quando SMTP_HOST é definido.');
  }
  if (corsOrigins.includes('*')) throw new Error('CORS_ORIGINS não pode conter "*" (cookies exigem origens explícitas).');
  if (e.SMTP_USER && !e.SMTP_PASSWORD) throw new Error('SMTP_PASSWORD é obrigatório quando SMTP_USER é definido.');
  return {
    environment,
    production,
    host: e.HOST,
    port: e.PORT,
    publicUrl,
    frontendUrl: (e.FRONTEND_URL ?? publicUrl).replace(/\/$/, ''),
    databaseUrl: e.DATABASE_URL ?? 'postgres://agenda:agenda@127.0.0.1:5432/agendafacil',
    databaseSsl: e.DATABASE_SSL,
    databasePoolMax: e.DATABASE_POOL_MAX,
    corsOrigins,
    trustProxy: e.TRUST_PROXY,
    sessionTtlMs: e.SESSION_TTL_DAYS * 86_400_000,
    scryptCost: e.SCRYPT_COST,
    cookieSameSite: e.COOKIE_SAMESITE,
    googleClientId: e.GOOGLE_CLIENT_ID || null,
    smtp: e.SMTP_HOST
      ? { host: e.SMTP_HOST, port: e.SMTP_PORT, from: e.SMTP_FROM, user: e.SMTP_USER, password: e.SMTP_PASSWORD }
      : null,
    storageDriver: e.STORAGE_DRIVER,
    storageDir: resolve(backendRoot, e.STORAGE_DIR),
    maxUploadBytes: e.MAX_UPLOAD_MB * 1024 * 1024,
    loginMaxFailures: e.LOGIN_MAX_FAILURES,
    loginLockMs: e.LOGIN_LOCK_MINUTES * 60_000,
    deletionGraceDays: e.DELETION_GRACE_DAYS,
    loginAttemptsRetentionDays: e.LOGIN_ATTEMPTS_RETENTION_DAYS,
    swaggerEnabled: e.SWAGGER_ENABLED ?? !production,
    logLevel: e.LOG_LEVEL,
    frontendDist: resolve(backendRoot, '../frontend/dist'),
  };
}

let cached;
/** Configuração do processo (carregada sob demanda para não falhar na importação). */
export function getConfig() {
  cached ??= loadConfig();
  return cached;
}
