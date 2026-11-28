import assert from 'node:assert/strict';
import test from 'node:test';
import { runRetention } from '../src/jobs/retentionJob.js';
import { application, errorCode, expectStatus, ok, signUp } from './helpers.js';

test('exportação contém só dados do próprio usuário e nenhum segredo', async (t) => {
  const s = await application(t);
  const a = await signUp(s);
  const b = await signUp(s);
  await s.db.query("INSERT INTO service_requests(customer_user_id,category_id,title,description,city,state,expires_at) VALUES ($1,1,'Pedido da B','Descrição longa o bastante','Palmas','TO',now())", [b.user.id]);
  await s.db.query("INSERT INTO service_requests(customer_user_id,category_id,title,description,city,state,expires_at) VALUES ($1,1,'Pedido da A','Descrição longa o bastante','Palmas','TO',now())", [a.user.id]);
  const res = await a.client.get('/api/v1/me/privacy/export');
  const data = ok(res);
  assert.equal(data.profile.email, a.data.email);
  assert.deepEqual(data.serviceRequests.map((r) => r.title), ['Pedido da A']);
  assert.ok(data.consents.some((c) => c.purpose === 'terms'));
  assert.doesNotMatch(res.text, /password|token_hash|scrypt\$|Pedido da B/i);
  assert.equal((await s.newClient().get('/api/v1/me/privacy/export')).status, 401);
});

test('consentimentos: conceder (idempotente), listar e revogar', async (t) => {
  const s = await application(t);
  const { client } = await signUp(s);
  ok(await client.put('/api/v1/me/consents/marketing_email', {}));
  ok(await client.put('/api/v1/me/consents/marketing_email', {}));
  const active = ok(await client.get('/api/v1/me/consents')).filter((c) => c.purpose === 'marketing_email');
  assert.equal(active.length, 1);
  expectStatus(await client.delete('/api/v1/me/consents/marketing_email'), 204);
  assert.equal(errorCode(await client.delete('/api/v1/me/consents/marketing_email'), 404), 'NOT_FOUND');
  assert.equal(errorCode(await client.put('/api/v1/me/consents/terms', {}), 422), 'VALIDATION_ERROR');
});

test('exclusão: exige senha, tem carência, é cancelável e anonimiza após o prazo', async (t) => {
  const s = await application(t);
  const { client, user, data } = await signUp(s);
  const other = await signUp(s);
  assert.equal(errorCode(await client.post('/api/v1/me/privacy/deletion', { password: 'errada123' }), 403), 'INVALID_CURRENT_PASSWORD');
  const req = ok(await client.post('/api/v1/me/privacy/deletion', { password: data.password }), 202);
  assert.ok(new Date(req.scheduledFor) > s.ctx.now());
  assert.equal((await client.get('/api/v1/auth/me')).status, 401, 'sessões revogadas');
  // dentro da carência nada é anonimizado
  assert.equal((await runRetention(s.ctx)).anonymized, 0);
  // login reativa e permite cancelar
  const again = s.newClient();
  ok(await again.post('/api/v1/auth/login', { email: data.email, password: data.password }));
  assert.equal(errorCode(await again.post('/api/v1/me/privacy/deletion', { password: data.password }), 409), 'DELETION_ALREADY_REQUESTED');
  expectStatus(await again.delete('/api/v1/me/privacy/deletion'), 204);
  assert.equal(errorCode(await again.delete('/api/v1/me/privacy/deletion'), 404), 'NOT_FOUND');

  // nova solicitação e passagem do prazo
  ok(await again.post('/api/v1/me/privacy/deletion', { password: data.password }), 202);
  s.advance(31 * 86_400_000);
  assert.equal((await runRetention(s.ctx)).anonymized, 1);
  const row = await s.db.one('SELECT * FROM users WHERE id=$1', [user.id]);
  assert.equal(row.status, 'deleted');
  assert.equal(row.email, `removido-${user.id}@anonimizado.invalid`);
  assert.equal(row.password_hash, null);
  assert.equal(row.phone, null);
  assert.equal((await s.newClient().post('/api/v1/auth/login', { email: data.email, password: data.password })).status, 401);
  assert.equal((await s.db.one('SELECT status FROM users WHERE id=$1', [other.user.id])).status, 'active');
  assert.equal((await s.db.one("SELECT status FROM data_requests WHERE user_id=$1 AND kind='deletion' ORDER BY id DESC LIMIT 1", [user.id])).status, 'completed');
});

test('retenção apaga registros operacionais vencidos', async (t) => {
  const s = await application(t);
  await s.db.query("INSERT INTO login_attempts(identifier,success,created_at) VALUES ('a@b.com',false,$1)", [new Date(s.ctx.now().getTime() - 40 * 86_400_000)]);
  await s.db.query("INSERT INTO login_attempts(identifier,success,created_at) VALUES ('a@b.com',false,$1)", [s.ctx.now()]);
  await s.db.query("INSERT INTO idempotency_keys(scope,key,method,path,request_hash,created_at) VALUES ('ip:1','k1','POST','/x','h',$1)", [new Date(s.ctx.now().getTime() - 2 * 86_400_000)]);
  const result = await runRetention(s.ctx);
  assert.equal(result.loginAttempts, 1);
  assert.equal(result.idempotencyKeys, 1);
  assert.equal((await s.db.one('SELECT count(*)::int n FROM login_attempts')).n, 1);
});
