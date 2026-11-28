import assert from 'node:assert/strict';
import test from 'node:test';
import { application, errorCode, expectStatus, ok, signUp } from './helpers.js';
import { completedContract, insertAppointment, makeProvider, proposalBody, requestBody } from './helpers.marketplace.js';

test('conversa por contrato: participantes, leitura, não lidas e cursor', async (t) => {
  const s = await application(t);
  const customer = await signUp(s);
  const pro = await makeProvider(s);
  const teammate = await signUp(s);
  await s.db.query("INSERT INTO provider_members(provider_id, user_id, role, permissions) VALUES ($1,$2,'staff','{requests}')", [pro.provider.id, teammate.user.id]);
  const stranger = await signUp(s);
  const contract = await completedContract(s, customer, pro);
  const open = { providerId: pro.provider.id, contractId: contract.id };

  assert.equal(errorCode(await stranger.client.post('/api/v1/conversations', open), 404), 'NOT_FOUND');
  assert.equal(errorCode(await customer.client.post('/api/v1/conversations', { providerId: pro.provider.id }), 422), 'VALIDATION_ERROR');
  const conv = ok(await customer.client.post('/api/v1/conversations', open), 201);
  assert.equal(conv.side, 'customer');
  // reabrir devolve a mesma conversa (200), inclusive pelo prestador
  assert.equal(ok(await pro.client.post('/api/v1/conversations', open), 200).id, conv.id);
  assert.equal(ok(await pro.client.post('/api/v1/conversations', open), 200).side, 'provider');

  // terceiros: 404 em tudo
  for (const [method, path, data] of [
    ['get', `/api/v1/conversations/${conv.id}`],
    ['get', `/api/v1/conversations/${conv.id}/messages`],
    ['post', `/api/v1/conversations/${conv.id}/messages`, { body: 'invasor' }],
    ['post', `/api/v1/conversations/${conv.id}/read`, {}],
  ])
    assert.equal(errorCode(await stranger.client[method](path, data), 404), 'NOT_FOUND');
  assert.equal(ok(await stranger.client.get('/api/v1/conversations')).length, 0);

  for (let i = 1; i <= 3; i++) ok(await customer.client.post(`/api/v1/conversations/${conv.id}/messages`, { body: `mensagem ${i}` }), 201);
  assert.equal(errorCode(await customer.client.post(`/api/v1/conversations/${conv.id}/messages`, { body: '' }), 422), 'VALIDATION_ERROR');
  assert.equal(errorCode(await customer.client.post(`/api/v1/conversations/${conv.id}/messages`, { body: 'x'.repeat(4001) }), 422), 'VALIDATION_ERROR');

  // lado do prestador (qualquer membro) vê 3 não lidas; cliente 0
  assert.equal(ok(await teammate.client.get('/api/v1/conversations'))[0].unreadCount, 3);
  assert.equal(ok(await customer.client.get('/api/v1/conversations'))[0].unreadCount, 0);
  assert.equal(ok(await pro.client.post(`/api/v1/conversations/${conv.id}/read`, {})).marked, 3);
  assert.equal(ok(await teammate.client.get('/api/v1/conversations'))[0].unreadCount, 0);
  const reply = ok(await pro.client.post(`/api/v1/conversations/${conv.id}/messages`, { body: 'resposta' }), 201);
  assert.equal(ok(await customer.client.get('/api/v1/conversations'))[0].unreadCount, 1);

  const page = expectStatus(await customer.client.get(`/api/v1/conversations/${conv.id}/messages?limit=2`), 200);
  assert.deepEqual(page.data.map((m) => m.body), ['mensagem 3', 'resposta']);
  assert.equal(page.meta.hasMore, true);
  const older = expectStatus(await customer.client.get(`/api/v1/conversations/${conv.id}/messages?limit=2&before=${page.meta.nextBefore}`), 200);
  assert.deepEqual(older.data.map((m) => m.body), ['mensagem 1', 'mensagem 2']);
  assert.equal(older.meta.hasMore, false);
  ok(await customer.client.post(`/api/v1/conversations/${conv.id}/read`, {}));
  const messages = ok(await customer.client.get(`/api/v1/conversations/${conv.id}/messages`));
  assert.ok(messages.find((m) => m.id === reply.id).readAt);
});

test('conversa por solicitação exige vínculo legítimo; notificações e e-mail deduplicado', async (t) => {
  const s = await application(t);
  const customer = await signUp(s);
  const pro = await makeProvider(s);
  const other = await makeProvider(s);
  const req = ok(await customer.client.post('/api/v1/requests', requestBody()), 201);
  // sem proposta, nenhum prestador pode abrir conversa
  assert.equal(errorCode(await pro.client.post('/api/v1/conversations', { providerId: pro.provider.id, requestId: req.id }), 404), 'NOT_FOUND');
  ok(await pro.client.post(`/api/v1/requests/${req.id}/proposals`, proposalBody(pro.provider.id)), 201);
  assert.equal(errorCode(await other.client.post('/api/v1/conversations', { providerId: other.provider.id, requestId: req.id }), 404), 'NOT_FOUND');
  // usuário comum não abre em nome de prestador alheio
  assert.equal(errorCode(await other.client.post('/api/v1/conversations', { providerId: pro.provider.id, requestId: req.id }), 404), 'NOT_FOUND');
  const conv = ok(await pro.client.post('/api/v1/conversations', { providerId: pro.provider.id, requestId: req.id }), 201);
  for (let i = 0; i < 3; i++) ok(await pro.client.post(`/api/v1/conversations/${conv.id}/messages`, { body: `olá ${i}` }), 201);
  // 3 notificações internas, 1 e-mail (dedupe por conversa/hora)
  const notes = ok(await customer.client.get('/api/v1/notifications'));
  assert.equal(notes.filter((n) => n.type === 'message.new').length, 3);
  assert.equal((await s.db.one("SELECT count(*)::int n FROM outbox WHERE recipient=$1 AND subject LIKE '%Nova mensagem%'", [customer.user.email])).n, 1);
  s.advance(2 * 3_600_000);
  ok(await pro.client.post(`/api/v1/conversations/${conv.id}/messages`, { body: 'depois' }), 201);
  assert.equal((await s.db.one("SELECT count(*)::int n FROM outbox WHERE recipient=$1 AND subject LIKE '%Nova mensagem%'", [customer.user.email])).n, 2);

  // notificações: contador, ler uma, ler todas, isolamento
  const count = ok(await customer.client.get('/api/v1/notifications/unread-count')).count;
  assert.ok(count >= 4);
  const first = ok(await customer.client.get('/api/v1/notifications'))[0];
  assert.equal(errorCode(await other.client.post(`/api/v1/notifications/${first.id}/read`, {}), 404), 'NOT_FOUND');
  assert.ok(ok(await customer.client.post(`/api/v1/notifications/${first.id}/read`, {})).readAt);
  assert.equal(ok(await customer.client.get('/api/v1/notifications/unread-count')).count, count - 1);
  assert.equal(ok(await customer.client.post('/api/v1/notifications/read-all', {})).marked, count - 1);
  assert.equal(ok(await customer.client.get('/api/v1/notifications?unread=true')).length, 0);
});

test('conversa por agendamento e prestador suspenso', async (t) => {
  const s = await application(t);
  const customer = await signUp(s);
  const pro = await makeProvider(s);
  const appt = await insertAppointment(s, pro.provider.id, customer.user.id, { status: 'confirmed' });
  const stranger = await signUp(s);
  assert.equal(errorCode(await stranger.client.post('/api/v1/conversations', { providerId: pro.provider.id, appointmentId: appt.id }), 404), 'NOT_FOUND');
  assert.equal((await customer.client.post('/api/v1/conversations', { providerId: pro.provider.id, appointmentId: appt.id })).status, 201);
  const conv = (await s.db.one('SELECT id FROM conversations')).id;
  await s.db.query("UPDATE providers SET status='suspended'");
  assert.equal(errorCode(await customer.client.post(`/api/v1/conversations/${conv}/messages`, { body: 'oi' }), 403), 'PROVIDER_SUSPENDED');
});
