import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { createGoogleVerifier } from '../src/utils/google.js';
import { createRateLimiter } from '../src/utils/rateLimit.js';
import { png, upload } from './helpers.catalog.js';
import { application, errorCode, ok, signUp, userData } from './helpers.js';
import { makeProvider, requestBody } from './helpers.marketplace.js';

test('equipe: membro com "team" não altera o próprio acesso nem concede permissões que não possui', async (t) => {
  const s = await application(t);
  const owner = await makeProvider(s, { kind: 'company', slug: 'empresa-x' });
  const staff = await signUp(s);
  await s.db.query("INSERT INTO provider_members(provider_id,user_id,role,permissions) VALUES ($1,$2,'staff','{team,services}')", [owner.provider.id, staff.user.id]);
  const target = await signUp(s);
  await s.db.query("INSERT INTO provider_members(provider_id,user_id,role,permissions) VALUES ($1,$2,'staff','{services}')", [owner.provider.id, target.user.id]);
  const base = `/api/v1/providers/${owner.provider.id}/members`;
  assert.equal(errorCode(await staff.client.patch(`${base}/${staff.user.id}`, { permissions: ['team', 'services', 'finance'] }), 403), 'FORBIDDEN');
  assert.equal(errorCode(await staff.client.patch(`${base}/${target.user.id}`, { permissions: ['services', 'finance'] }), 403), 'FORBIDDEN');
  assert.equal((await staff.client.patch(`${base}/${target.user.id}`, { permissions: ['services'] })).status, 200);
  assert.equal(errorCode(await staff.client.post(base, { email: target.data.email, role: 'staff', permissions: ['finance'] }), 403), 'FORBIDDEN');
});

test('anexos privados: só o cliente, prestadores com proposta ou compatíveis com solicitação aberta', async (t) => {
  const s = await application(t);
  const customer = await signUp(s);
  const compatible = await makeProvider(s, { categoryId: 1 });
  const unrelated = await makeProvider(s, { categoryId: 2 });
  const file = ok(await upload(customer.client, 'request_attachment', png()), 201);
  const request = ok(await customer.client.post('/api/v1/requests', requestBody({ attachmentFileIds: [file.id] })), 201);
  const read = (who) => who.client.get(`/api/v1/files/${file.id}`);
  assert.equal((await read(customer)).status, 200);
  assert.equal((await read(compatible)).status, 200);
  assert.equal((await read(unrelated)).status, 404);
  assert.equal((await read(await signUp(s))).status, 404);
  ok(await customer.client.post(`/api/v1/requests/${request.id}/cancel`));
  assert.equal((await read(compatible)).status, 404, 'solicitação encerrada: prestador sem proposta perde o acesso');
});

test('mensagens e contratos: membro sem permissão relevante não acessa', async (t) => {
  const s = await application(t);
  const owner = await makeProvider(s, { kind: 'company', slug: 'empresa-y' });
  const customer = await signUp(s);
  const request = ok(await customer.client.post('/api/v1/requests', requestBody()), 201);
  const proposal = ok(await owner.client.post(`/api/v1/requests/${request.id}/proposals`, { providerId: owner.provider.id, priceCents: 90000, executionDays: 5, validUntil: '2026-10-20T00:00:00-03:00', conditions: 'ok' }), 201);
  const contract = ok(await customer.client.post(`/api/v1/proposals/${proposal.id}/accept`));
  const intern = await signUp(s);
  await s.db.query("INSERT INTO provider_members(provider_id,user_id,role,permissions) VALUES ($1,$2,'staff','{services}')", [owner.provider.id, intern.user.id]);
  assert.equal((await intern.client.get(`/api/v1/contracts/${contract.id}`)).status, 404);
  assert.equal((await owner.client.get(`/api/v1/contracts/${contract.id}`)).status, 200);
});

test('nomes com caracteres de controle são rejeitados (v1)', async (t) => {
  const s = await application(t);
  assert.equal(errorCode(await s.client.post('/api/v1/auth/register', userData({ name: 'Ana\nClique http://evil' })), 422), 'VALIDATION_ERROR');
});

test('legado: trocar e-mail exige nova verificação e encerra outras sessões; suspenso não escreve', async (t) => {
  const s = await application(t);
  const c = s.newClient();
  const reg = { name: 'Marina Almeida', email: 'marina@example.com', phone: '11987654321', password: 'Agenda@123', business: 'Studio Marina', slug: 'studio-marina' };
  assert.equal((await c.post('/api/auth/register', reg)).status, 201);
  const other = s.newClient();
  assert.equal((await other.post('/api/auth/login', { email: reg.email, password: reg.password })).status, 200);
  const profile = (await c.get('/api/auth/me')).data;
  const body = { name: profile.name, email: 'nova@example.com', phone: reg.phone, business: profile.business, slug: profile.slug, bio: '', photo: '', auto_approve: true, category: profile.category, city: '' };
  assert.equal((await c.put('/api/profile', body)).status, 200);
  const user = await s.db.one("SELECT email_verified_at FROM users WHERE email='nova@example.com'");
  assert.equal(user.email_verified_at, null);
  assert.match((await s.lastMail('nova@example.com')).subject, /Confirme/);
  assert.equal((await other.get('/api/auth/me')).status, 401);
  await s.db.query("UPDATE providers SET status='suspended' WHERE slug='studio-marina'");
  assert.equal((await c.put('/api/profile', body)).status, 403);
});

test('Google: vincular conta com e-mail nunca verificado descarta a senha e as sessões anteriores', async (t) => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' };
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const nowMs = Date.parse('2026-10-05T11:00:00Z');
  const token = (claims) => {
    const head = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({ iss: 'accounts.google.com', aud: 'cid', sub: 'g-1', email: 'vitima@example.com', email_verified: true, iat: nowMs / 1000, exp: nowMs / 1000 + 3600, ...claims })}`;
    return `${head}.${sign('RSA-SHA256', Buffer.from(head), privateKey).toString('base64url')}`;
  };
  const s = await application(t, { googleVerifier: createGoogleVerifier({ clientId: 'cid', now: () => nowMs, fetchImpl: async () => ({ ok: true, json: async () => ({ keys: [jwk] }) }) }) });
  const attacker = await signUp(s, { email: 'vitima@example.com' }); // pré-sequestro: senha do atacante
  assert.equal(errorCode(await s.newClient().post('/api/v1/auth/google', { idToken: token() }), 409), 'ACCOUNT_LINK_REQUIRED');
  const mail = await s.lastMail('vitima@example.com');
  assert.equal((await s.newClient().post('/api/v1/auth/google/link/confirm', { token: mail.token })).status, 200);
  assert.equal((await attacker.client.get('/api/v1/auth/me')).status, 401, 'sessão do atacante revogada');
  assert.equal((await s.newClient().post('/api/v1/auth/login', { email: 'vitima@example.com', password: attacker.data.password })).status, 401, 'senha do atacante descartada');
});

test('verificador Google: kid desconhecido não força nova busca do JWKS a cada requisição; JSON null é 401', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  let fetches = 0;
  const v = createGoogleVerifier({ clientId: 'cid', now: () => Date.parse('2026-10-05T11:00:00Z'), fetchImpl: async () => (fetches++, { ok: true, json: async () => ({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] }) }) });
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unknown = `${b64({ alg: 'RS256', kid: 'zzz' })}.${b64({ sub: 'x' })}.${sign('RSA-SHA256', Buffer.from('a'), privateKey).toString('base64url')}`;
  for (let i = 0; i < 5; i++) await assert.rejects(v(unknown), (e) => e.code === 'INVALID_GOOGLE_TOKEN');
  assert.ok(fetches <= 2, `JWKS buscado ${fetches} vezes`);
  await assert.rejects(v(`${b64(null)}.${b64(null)}.abcdefghij`), (e) => e.code === 'INVALID_GOOGLE_TOKEN');
});

test('rate limit agrupa IPv6 por /64', () => {
  const limiter = createRateLimiter({ clock: () => 1000 });
  const rule = { windowMs: 60_000, max: 2 };
  limiter.hit('x', 'ip:2001:db8:1:2:aaaa:bbbb:cccc:1', rule);
  limiter.hit('x', 'ip:2001:db8:1:2:1111:2222:3333:4444', rule);
  assert.throws(() => limiter.hit('x', 'ip:2001:db8:1:2:9:9:9:9', rule), (e) => e.status === 429);
  limiter.hit('x', 'ip:2001:db8:1:3::1', rule); // outro /64
});

test('CSRF: Referer inválido não gera 500', async (t) => {
  const s = await application(t);
  const { client } = await signUp(s);
  assert.equal((await client.patch('/api/v1/auth/me', { name: 'Novo Nome' }, { Referer: 'não é url' })).status, 403);
});
