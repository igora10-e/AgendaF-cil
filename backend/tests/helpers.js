import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createDatabase } from '../src/database/index.js';
import { migrate } from '../src/database/migrate.js';

export const FIXED = '2026-10-05T08:00:00-03:00';

// ===== Banco de testes isolado: PGlite em memória (nunca toca dados reais) =====
// Com TEST_DATABASE_URL, usa um schema temporário em um PostgreSQL real (ex.: CI).
let shared;
async function sharedDatabase() {
  shared ??= (async () => {
    let db;
    if (process.env.TEST_DATABASE_URL) {
      const schema = `test_${process.pid}_${Date.now()}`;
      const admin = await createDatabase({ url: process.env.TEST_DATABASE_URL, max: 1 });
      await admin.exec(`CREATE SCHEMA ${schema}`);
      await admin.close();
      db = await createDatabase({ url: process.env.TEST_DATABASE_URL, schema, max: 5 });
      db.dropSchema = schema;
      db.adminUrl = process.env.TEST_DATABASE_URL;
    } else {
      db = await createDatabase({ driver: 'pglite' });
    }
    await migrate(db);
    return db;
  })();
  return shared;
}
after(async () => {
  if (!shared) return;
  const db = await shared;
  await db.close();
  if (db.dropSchema) {
    const admin = await createDatabase({ url: db.adminUrl, max: 1 });
    await admin.exec(`DROP SCHEMA ${db.dropSchema} CASCADE`);
    await admin.close();
  }
});

const KEEP = ['schema_migrations', 'roles', 'permissions', 'role_permissions', 'categories'];
export async function resetDatabase(db) {
  const tables = (
    await db.many(`SELECT tablename FROM pg_tables WHERE schemaname = current_schema()`)
  )
    .map((r) => r.tablename)
    .filter((name) => !KEEP.includes(name));
  await db.exec(`TRUNCATE ${tables.join(', ')} RESTART IDENTITY CASCADE; DELETE FROM categories WHERE id > 16;`);
}

export function testConfig(extra = {}) {
  return loadConfig({
    ENVIRONMENT: 'test',
    SCRYPT_COST: '10',
    LOG_LEVEL: 'silent',
    PUBLIC_URL: 'http://127.0.0.1:8000',
    LOGIN_MAX_FAILURES: '5',
    ...extra,
  });
}

export class ApiClient {
  constructor(base) {
    this.base = base;
    this.cookies = new Map();
    this.bearer = null;
  }

  async request(method, path, data, headers = {}) {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const csrf = this.cookies.get('agenda_csrf');
    const response = await fetch(`${this.base}${path}`, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(csrf && !headers['X-CSRF-Token'] && headers['X-CSRF-Token'] !== null ? { 'X-CSRF-Token': csrf } : {}),
        ...(this.bearer ? { Authorization: `Bearer ${this.bearer}` } : {}),
        ...(data !== undefined && !(data instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}),
        ...Object.fromEntries(Object.entries(headers).filter(([, v]) => v !== null)),
      },
      ...(data !== undefined ? { body: data instanceof Uint8Array ? data : JSON.stringify(data) } : {}),
    });
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(';');
      const separator = pair.indexOf('=');
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    const text = await response.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    return { status: response.status, data: body, text, headers: response.headers };
  }

  get(path, headers) {
    return this.request('GET', path, undefined, headers);
  }
  post(path, data, headers) {
    return this.request('POST', path, data ?? {}, headers);
  }
  put(path, data, headers) {
    return this.request('PUT', path, data, headers);
  }
  patch(path, data, headers) {
    return this.request('PATCH', path, data, headers);
  }
  delete(path, headers) {
    return this.request('DELETE', path, undefined, headers);
  }
}

/** Valida o status e devolve o corpo (para v1, o conteúdo de `data`). */
export function expectStatus(response, status) {
  assert.equal(response.status, status, response.text);
  return response.data;
}
export const ok = (response, status = 200) => expectStatus(response, status)?.data;
export const errorCode = (response, status) => {
  assert.equal(response.status, status, response.text);
  return response.data?.error?.code;
};

export async function application(t, options = {}) {
  const db = await sharedDatabase();
  await resetDatabase(db);
  const directory = await mkdtemp(join(tmpdir(), 'agenda-express-'));
  let current = new Date(options.start ?? FIXED);
  const sent = [];
  const config = testConfig({ STORAGE_DIR: join(directory, 'uploads'), ...options.env });
  const app = await createApp({
    config,
    db,
    clock: () => new Date(current),
    rateLimits: options.rateLimits ?? false,
    mailer: options.mailer ?? { send: async (message) => void sent.push(message) },
    googleVerifier: options.googleVerifier,
    startWorker: false,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    await app.locals.close();
    await rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const ctx = app.locals.ctx;
  return {
    app,
    ctx,
    db,
    base,
    sent,
    client: new ApiClient(base),
    newClient: () => new ApiClient(base),
    setClock: (value) => {
      current = new Date(value);
    },
    advance: (ms) => {
      current = new Date(current.getTime() + ms);
    },
    /** Último e-mail na outbox para o destinatário, com o token extraído do link. */
    async lastMail(to) {
      const row = await db.one('SELECT * FROM outbox WHERE recipient=$1 ORDER BY id DESC LIMIT 1', [to]);
      return row && { ...row, token: /\/([A-Za-z0-9_-]{20,})(?:\s|$)/.exec(row.body)?.[1] };
    },
  };
}

// ===== Fábricas de dados =====
let counter = 0;
export function userData(changes = {}) {
  counter++;
  return {
    name: 'Ana Carolina',
    email: `ana${counter}@example.com`,
    phone: '11999998888',
    password: 'Cliente@123',
    acceptTerms: true,
    ...changes,
  };
}

/** Cadastra e autentica um usuário (v1). Retorna { client, user, data }. */
export async function signUp(system, changes = {}) {
  const data = userData(changes);
  const client = system.newClient();
  expectStatus(await client.post('/api/v1/auth/register', data), 202);
  const login = await client.post('/api/v1/auth/login', { email: data.email, password: data.password });
  const body = expectStatus(login, 200).data;
  return { client, user: body.user, data };
}

/** Promove um usuário a administrador diretamente no banco (como o script admin:create). */
export async function makeAdmin(system, userId) {
  await system.db.query("INSERT INTO user_roles(user_id, role) VALUES ($1,'admin') ON CONFLICT DO NOTHING", [userId]);
}
