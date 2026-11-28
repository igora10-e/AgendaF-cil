import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { buildOpenApi } from '../src/utils/routes.js';
import { ApiClient, application, errorCode, ok, signUp, testConfig } from './helpers.js';

const fill = (path, value = '1') => path.replace(/:\w+/g, value);
const hasGuard = (r) => r.auth === 'user'; // 'optional' aceita anônimos por desenho

test('toda rota autenticada devolve 401 sem sessão', async (t) => {
  const s = await application(t);
  const routes = s.ctx.routes().filter(hasGuard);
  assert.ok(routes.length > 20, 'esperava várias rotas protegidas');
  for (const r of routes) {
    const res = await s.client.request(r.method, `/api${fill(r.path)}`, r.method === 'GET' || r.method === 'DELETE' ? undefined : {});
    assert.equal(res.status, 401, `${r.method} ${r.path} => ${res.status}`);
  }
});

test('rotas com papel/permissão negam usuário comum (403)', async (t) => {
  const s = await application(t);
  const { client } = await signUp(s);
  const guarded = s.ctx.routes().filter((r) => r.auth === 'user' && (r.permission || r.roles?.length) && !r.roles?.includes('client'));
  assert.ok(guarded.length >= 20);
  for (const r of guarded) {
    const has = (await client.get('/api/v1/auth/me')).data.data.roles;
    if (r.roles?.some((role) => has.includes(role))) continue;
    const res = await client.request(r.method, `/api${fill(r.path)}`, r.method === 'GET' || r.method === 'DELETE' ? undefined : {});
    // usuário comum só tem permissões do papel client; permissões de outros papéis devem negar
    if (r.permission && ['request:create', 'proposal:accept', 'review:create', 'favorite:manage', 'booking:create'].includes(r.permission)) continue;
    assert.equal(res.status, 403, `${r.method} ${r.path} => ${res.status}`);
  }
});

test('toda rota v1 tem resumo e consta no OpenAPI publicado', async (t) => {
  const s = await application(t);
  const spec = (await s.client.get('/api/openapi.json')).data;
  assert.equal(spec.openapi, '3.0.3');
  for (const r of s.ctx.routes()) {
    assert.ok(r.summary, `sem summary: ${r.method} ${r.path}`);
    if (!r.path.startsWith('/v1/')) continue;
    const op = spec.paths[`/api${r.path.replace(/:(\w+)/g, '{$1}')}`]?.[r.method.toLowerCase()];
    assert.ok(op, `fora do OpenAPI: ${r.method} ${r.path}`);
    if (r.body) assert.ok(op.requestBody, `sem requestBody: ${r.method} ${r.path}`);
  }
  assert.deepEqual(Object.keys(buildOpenApi(s.ctx.routes()).paths).sort(), Object.keys(spec.paths).sort());
});

test('injeção SQL em parâmetros de caminho e consulta nunca causa 500', async (t) => {
  const s = await application(t);
  const { client } = await signUp(s);
  const evil = "' OR 1=1--";
  const attacks = [encodeURIComponent(evil), encodeURIComponent("1; DROP TABLE users;--"), '99999999999999999999'];
  const gets = s.ctx.routes().filter((r) => r.method === 'GET' && r.path !== '/docs');
  for (const r of gets)
    for (const payload of attacks) {
      const path = `/api${fill(r.path, payload)}?q=${payload}&city=${payload}&category=${payload}&status=${payload}&page=${payload}`;
      const res = await client.get(path);
      assert.ok(res.status < 500, `${r.path} com ${payload} => ${res.status}`);
    }
  assert.equal((await s.db.one('SELECT count(*)::int n FROM users')).n, 1);
});

test('corpo grande, JSON inválido, CORS e cabeçalhos de segurança', async (t) => {
  const s = await application(t);
  const big = await s.client.request('POST', '/api/v1/auth/login', { email: 'a@b.com', password: 'x'.repeat(800_000) });
  assert.equal(big.status, 413);
  const raw = await fetch(`${s.base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{inválido' });
  assert.equal(raw.status, 400);
  assert.equal((await raw.json()).error.code, 'INVALID_JSON');

  const evil = await fetch(`${s.base}/api/v1/health`, { headers: { Origin: 'https://evil.example' } });
  assert.equal(evil.status, 403);
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
  const good = await fetch(`${s.base}/api/v1/health`, { headers: { Origin: 'http://localhost:5173' } });
  assert.equal(good.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.equal(good.headers.get('access-control-allow-credentials'), 'true');
  const preflight = await fetch(`${s.base}/api/v1/auth/login`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-csrf-token' } });
  assert.ok(preflight.status < 300);
  assert.match(preflight.headers.get('access-control-allow-headers'), /X-CSRF-Token/i);

  for (const [name, value] of [['x-content-type-options', 'nosniff'], ['x-frame-options', 'DENY'], ['referrer-policy', 'no-referrer'], ['cache-control', 'no-store']])
    assert.equal(good.headers.get(name), value, name);
  assert.ok(good.headers.get('content-security-policy'));
  assert.equal(good.headers.get('x-powered-by'), null);
  assert.ok(good.headers.get('x-request-id'));
});

async function isolated(t, db, extra) {
  const app = await createApp({ db, ...extra });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await app.locals.close();
  });
  return new ApiClient(`http://127.0.0.1:${server.address().port}`);
}

test('erro 500 não vaza detalhes internos e é registrado com requestId', async (t) => {
  const s = await application(t);
  const lines = [];
  const logger = { debug() {}, info() {}, warn() {}, error: (m, f) => lines.push({ m, f }) };
  const client = await isolated(t, s.db, {
    config: testConfig(),
    logger,
    modulesOverride: [() => [{ method: 'GET', path: '/v1/boom', auth: 'public', summary: 'x', handler: async () => { throw new Error('senha=segredo SELECT * FROM users'); } }]],
  });
  const res = await client.get('/api/v1/boom');
  assert.equal(res.status, 500);
  assert.equal(res.data.error.code, 'INTERNAL_ERROR');
  assert.doesNotMatch(res.text, /segredo|SELECT|stack|\.js/);
  assert.ok(res.data.error.requestId);
  assert.equal(lines.length, 1);
});

test('Swagger e OpenAPI ficam indisponíveis em produção', async (t) => {
  const s = await application(t);
  const production = loadConfig({ ENVIRONMENT: 'production', DATABASE_URL: 'postgres://u:p@localhost/db', PUBLIC_URL: 'https://api.exemplo.com', LOG_LEVEL: 'silent' });
  assert.equal(production.swaggerEnabled, false);
  const client = await isolated(t, s.db, { config: production });
  assert.equal((await client.get('/api/docs')).status, 404);
  assert.equal((await client.get('/api/openapi.json')).status, 404);
  assert.equal((await client.get('/api/health')).status, 200);
  const res = await fetch(`${client.base}/api/health`);
  assert.match(res.headers.get('strict-transport-security'), /max-age/);
  // CORS em produção aceita só a origem pública
  const dev = await fetch(`${client.base}/api/health`, { headers: { Origin: 'http://localhost:5173' } });
  assert.equal(dev.status, 403);
});

test('configuração de produção insegura é recusada', () => {
  const base = { ENVIRONMENT: 'production', DATABASE_URL: 'postgres://u:p@localhost/db', PUBLIC_URL: 'https://api.exemplo.com' };
  assert.throws(() => loadConfig({ ...base, DATABASE_URL: undefined }), /DATABASE_URL/);
  assert.throws(() => loadConfig({ ...base, PUBLIC_URL: 'http://api.exemplo.com' }), /HTTPS/);
  assert.throws(() => loadConfig({ ...base, CORS_ORIGINS: '*' }), /CORS_ORIGINS/);
  assert.throws(() => loadConfig({ ...base, PORT: 'abc' }), /inválidas/);
});

test('mass assignment em /v1/auth/me é rejeitado e papéis não mudam', async (t) => {
  const s = await application(t);
  const { client, user } = await signUp(s);
  for (const extra of [{ roles: ['admin'] }, { status: 'active' }, { email: 'outro@example.com' }, { emailVerified: true }, { id: 999 }])
    assert.equal(errorCode(await client.patch('/api/v1/auth/me', { name: 'Nome Novo', ...extra }), 422), 'VALIDATION_ERROR');
  assert.deepEqual((await s.db.one('SELECT array_agg(role) r FROM user_roles WHERE user_id=$1', [user.id])).r, ['client']);
  assert.equal(ok(await client.patch('/api/v1/auth/me', { name: 'Nome Novo' })).name, 'Nome Novo');
});

test('respostas não enumeram usuários (login, recuperação, cadastro)', async (t) => {
  const s = await application(t);
  const { data } = await signUp(s);
  const c = s.newClient();
  const strip = (r) => ({ status: r.status, body: JSON.stringify(r.data).replace(/"requestId":"[^"]+"/, '') });
  assert.deepEqual(
    strip(await c.post('/api/v1/auth/login', { email: data.email, password: 'errada123' })),
    strip(await c.post('/api/v1/auth/login', { email: 'ninguem@example.com', password: 'errada123' })),
  );
  assert.deepEqual(
    strip(await c.post('/api/v1/auth/password/forgot', { email: data.email })),
    strip(await c.post('/api/v1/auth/password/forgot', { email: 'ninguem@example.com' })),
  );
  const fresh = { ...data, email: 'novo@example.com' };
  assert.deepEqual(strip(await c.post('/api/v1/auth/register', fresh)), strip(await c.post('/api/v1/auth/register', data)));
});

test('credenciais não aparecem em logs estruturados', async () => {
  const { redact } = await import('../src/utils/logger.js');
  const out = JSON.stringify(redact({ email: 'a@b.com', password: 'x', nested: { authorization: 'Bearer y', token: 't', csrfToken: 'c' } }));
  assert.doesNotMatch(out, /"x"|Bearer y|"t"|"c"/);
  assert.match(out, /a@b.com/);
});
