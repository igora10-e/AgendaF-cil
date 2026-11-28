import assert from 'node:assert/strict';
import test from 'node:test';
import { application, errorCode, expectStatus, ok, signUp } from './helpers.js';
import { completedContract, insertAppointment, makeProvider, proposalBody, requestBody } from './helpers.marketplace.js';

test('avaliação: só cliente de atendimento concluído, uma vez, reputação recalculada', async (t) => {
  const s = await application(t);
  const customer = await signUp(s, { name: 'Maria Souza Lima' });
  const pro = await makeProvider(s);
  // contrato não concluído -> inelegível
  const req = ok(await customer.client.post('/api/v1/requests', requestBody()), 201);
  const proposal = ok(await pro.client.post(`/api/v1/requests/${req.id}/proposals`, proposalBody(pro.provider.id)), 201);
  const contract = ok(await customer.client.post(`/api/v1/proposals/${proposal.id}/accept`));
  assert.equal(errorCode(await customer.client.post('/api/v1/reviews', { contractId: contract.id, rating: 5 }), 403), 'REVIEW_NOT_ELIGIBLE');
  ok(await pro.client.post(`/api/v1/contracts/${contract.id}/start`));
  ok(await pro.client.post(`/api/v1/contracts/${contract.id}/complete`));

  const stranger = await signUp(s);
  assert.equal(errorCode(await stranger.client.post('/api/v1/reviews', { contractId: contract.id, rating: 5 }), 403), 'REVIEW_NOT_ELIGIBLE');
  assert.equal(errorCode(await pro.client.post('/api/v1/reviews', { contractId: contract.id, rating: 5 }), 403), 'REVIEW_NOT_ELIGIBLE');
  assert.equal(errorCode(await customer.client.post('/api/v1/reviews', { contractId: contract.id, rating: 6 }), 422), 'VALIDATION_ERROR');
  assert.equal(errorCode(await customer.client.post('/api/v1/reviews', { contractId: contract.id, appointmentId: 1, rating: 5 }), 422), 'VALIDATION_ERROR');
  assert.equal(errorCode(await customer.client.post('/api/v1/reviews', { contractId: contract.id, rating: 4, reputation: 5 }), 422), 'VALIDATION_ERROR');

  const review = ok(await customer.client.post('/api/v1/reviews', { contractId: contract.id, rating: 4, comment: 'Ótimo trabalho' }), 201);
  assert.equal(review.author, 'Maria L.');
  assert.equal(errorCode(await customer.client.post('/api/v1/reviews', { contractId: contract.id, rating: 1 }), 409), 'REVIEW_EXISTS');
  let row = await s.db.one('SELECT rating_avg::float AS avg, rating_count FROM providers');
  assert.deepEqual([row.avg, row.rating_count], [4, 1]);

  // segundo atendimento (agendamento) com outra nota
  const appt = await insertAppointment(s, pro.provider.id, customer.user.id);
  ok(await customer.client.post('/api/v1/reviews', { appointmentId: appt.id, rating: 5 }), 201);
  row = await s.db.one('SELECT rating_avg::float AS avg, rating_count FROM providers');
  assert.deepEqual([row.avg, row.rating_count], [4.5, 2]);
  // agendamento não concluído ou de outro cliente
  const pending = await insertAppointment(s, pro.provider.id, customer.user.id, { status: 'confirmed' });
  assert.equal(errorCode(await customer.client.post('/api/v1/reviews', { appointmentId: pending.id, rating: 5 }), 403), 'REVIEW_NOT_ELIGIBLE');
  const others = await insertAppointment(s, pro.provider.id, stranger.user.id);
  assert.equal(errorCode(await customer.client.post('/api/v1/reviews', { appointmentId: others.id, rating: 5 }), 403), 'REVIEW_NOT_ELIGIBLE');

  // listagem pública (sem login) mostra só visíveis, com nome abreviado
  const anon = s.newClient();
  const list = expectStatus(await anon.get(`/api/v1/providers/${pro.provider.id}/reviews`), 200);
  assert.equal(list.data.length, 2);
  assert.equal(list.meta.summary.average, 4.5);
  assert.ok(!JSON.stringify(list).includes(customer.data.email));
  await s.db.query("UPDATE reviews SET status='hidden' WHERE id=$1", [review.id]);
  assert.equal(expectStatus(await anon.get(`/api/v1/providers/${pro.provider.id}/reviews`), 200).data.length, 1);
});

test('autoavaliação é bloqueada', async (t) => {
  const s = await application(t);
  const pro = await makeProvider(s);
  const appt = await insertAppointment(s, pro.provider.id, pro.user.id);
  assert.equal(errorCode(await pro.client.post('/api/v1/reviews', { appointmentId: appt.id, rating: 5 }), 403), 'SELF_REVIEW');
  assert.equal((await s.db.one('SELECT count(*)::int n FROM reviews')).n, 0);
});

test('resposta do prestador: apenas dono/gerente, uma vez', async (t) => {
  const s = await application(t);
  const customer = await signUp(s);
  const pro = await makeProvider(s);
  const staff = await signUp(s);
  await s.db.query("INSERT INTO provider_members(provider_id, user_id, role, permissions) VALUES ($1,$2,'staff','{services}')", [pro.provider.id, staff.user.id]);
  const appt = await insertAppointment(s, pro.provider.id, customer.user.id);
  const review = ok(await customer.client.post('/api/v1/reviews', { appointmentId: appt.id, rating: 3, comment: 'Ok' }), 201);
  assert.equal(errorCode(await customer.client.post(`/api/v1/reviews/${review.id}/reply`, { reply: 'Obrigado!' }), 404), 'NOT_FOUND');
  assert.equal(errorCode(await staff.client.post(`/api/v1/reviews/${review.id}/reply`, { reply: 'Obrigado!' }), 403), 'FORBIDDEN');
  assert.equal(ok(await pro.client.post(`/api/v1/reviews/${review.id}/reply`, { reply: 'Obrigado pela avaliação!' })).reply, 'Obrigado pela avaliação!');
  assert.equal(errorCode(await pro.client.post(`/api/v1/reviews/${review.id}/reply`, { reply: 'De novo' }), 409), 'ALREADY_REPLIED');
});

test('denúncias: alvo existente, uma aberta por denunciante, mensagens só para participantes', async (t) => {
  const s = await application(t);
  const customer = await signUp(s);
  const pro = await makeProvider(s);
  const stranger = await signUp(s);
  const contract = await completedContract(s, customer, pro);
  const body = { targetType: 'provider', targetId: pro.provider.id, reason: 'fraud', details: 'Suspeito' };
  assert.equal((await s.newClient().post('/api/v1/reports', body)).status, 401);
  ok(await customer.client.post('/api/v1/reports', body), 201);
  assert.equal(errorCode(await customer.client.post('/api/v1/reports', body), 409), 'REPORT_EXISTS');
  assert.equal(errorCode(await customer.client.post('/api/v1/reports', { ...body, targetId: 9999 }), 404), 'NOT_FOUND');
  assert.equal(errorCode(await customer.client.post('/api/v1/reports', { targetType: 'user', targetId: customer.user.id, reason: 'spam' }), 422), 'INVALID_TARGET');
  assert.equal(errorCode(await customer.client.post('/api/v1/reports', { ...body, reason: 'x' }), 422), 'VALIDATION_ERROR');
  const conv = ok(await customer.client.post('/api/v1/conversations', { providerId: pro.provider.id, contractId: contract.id }), 201);
  const msg = ok(await customer.client.post(`/api/v1/conversations/${conv.id}/messages`, { body: 'oi' }), 201);
  assert.equal(errorCode(await stranger.client.post('/api/v1/reports', { targetType: 'message', targetId: msg.id, reason: 'abuse' }), 404), 'NOT_FOUND');
  ok(await pro.client.post('/api/v1/reports', { targetType: 'message', targetId: msg.id, reason: 'abuse' }), 201);
});
