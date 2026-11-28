import assert from 'node:assert/strict';
import test from 'node:test';
import { application, errorCode, ok, signUp } from './helpers.js';
import { makeProvider, proposalBody, requestBody } from './helpers.marketplace.js';

async function setup(t) {
  const s = await application(t);
  const customer = await signUp(s);
  const pro = await makeProvider(s);
  const service = await s.db.one(
    "UPDATE services SET price_type='quote', price_cents=NULL WHERE provider_id=$1 RETURNING id",
    [pro.provider.id],
  );
  const request = ok(await customer.client.post('/api/v1/requests', requestBody()), 201);
  const proposal = ok(
    await pro.client.post(
      `/api/v1/requests/${request.id}/proposals`,
      proposalBody(pro.provider.id, { priceCents: 45000 }),
    ),
    201,
  );
  const contract = ok(await customer.client.post(`/api/v1/proposals/${proposal.id}/accept`));
  const body = {
    providerId: pro.provider.id,
    contractId: contract.id,
    serviceIds: [service.id],
    startsAt: '2026-10-06T09:00:00-03:00',
  };
  return { s, customer, pro, contract, body };
}

test('orçamento aceito vincula agenda, preserva valor e conclui uma única vez no financeiro/reputação/avaliação', async (t) => {
  const { s, customer, pro, contract, body } = await setup(t);
  const appointment = ok(await customer.client.post('/api/v1/appointments', body), 201);
  assert.equal(appointment.contractId, contract.id);
  assert.equal(appointment.totalCents, 45000);
  assert.equal(
    errorCode(
      await customer.client.post('/api/v1/appointments', {
        ...body,
        startsAt: '2026-10-06T14:00:00-03:00',
      }),
      409,
    ),
    'CONTRACT_ALREADY_SCHEDULED',
  );
  ok(await pro.client.post(`/api/v1/contracts/${contract.id}/start`));
  assert.equal(
    errorCode(await pro.client.post(`/api/v1/contracts/${contract.id}/complete`), 422),
    'TOO_EARLY',
  );
  assert.equal(
    errorCode(await pro.client.post(`/api/v1/appointments/${appointment.id}/complete`), 409),
    'CONTRACT_COMPLETION_REQUIRED',
  );
  s.setClock('2026-10-06T11:00:00-03:00');
  ok(await pro.client.post(`/api/v1/contracts/${contract.id}/complete`));
  assert.equal(
    ok(await customer.client.get(`/api/v1/appointments/${appointment.id}`)).status,
    'completed',
  );
  const summary = ok(await pro.client.get(`/api/v1/providers/${pro.provider.id}/finance/summary`));
  assert.equal(summary.revenueCents, 45000);
  assert.equal(summary.servicesDone, 1);
  assert.equal(
    (await s.db.one('SELECT completed_count FROM providers WHERE id=$1', [pro.provider.id]))
      .completed_count,
    1,
  );
  assert.equal((await s.db.one('SELECT count(*)::int n FROM financial_entries')).n, 1);
  assert.equal(
    errorCode(
      await customer.client.post('/api/v1/reviews', { appointmentId: appointment.id, rating: 5 }),
      403,
    ),
    'REVIEW_NOT_ELIGIBLE',
  );
  ok(
    await customer.client.post('/api/v1/reviews', {
      contractId: contract.id,
      rating: 5,
      comment: 'Ótimo atendimento.',
    }),
    201,
  );
  assert.equal(
    errorCode(
      await customer.client.post('/api/v1/reviews', { contractId: contract.id, rating: 4 }),
      409,
    ),
    'REVIEW_EXISTS',
  );
});

test('agendamento por orçamento exige contrato próprio, prestador correto e estado permitido', async (t) => {
  const { s, customer, pro, contract, body } = await setup(t);
  const { contractId, ...withoutContract } = body;
  assert.equal(contractId, contract.id);
  assert.equal(
    errorCode(await customer.client.post('/api/v1/appointments', withoutContract), 422),
    'QUOTE_REQUIRES_CONTRACT',
  );
  const stranger = await signUp(s);
  assert.equal(
    errorCode(await stranger.client.post('/api/v1/appointments', body), 404),
    'NOT_FOUND',
  );
  const other = await makeProvider(s);
  const otherService = await s.db.one('SELECT id FROM services WHERE provider_id=$1', [
    other.provider.id,
  ]);
  assert.equal(
    errorCode(
      await customer.client.post('/api/v1/appointments', {
        ...body,
        providerId: other.provider.id,
        serviceIds: [otherService.id],
      }),
      404,
    ),
    'NOT_FOUND',
  );
  ok(
    await customer.client.post(`/api/v1/contracts/${contract.id}/cancel`, {
      reason: 'Mudança de planos',
    }),
  );
  assert.equal(
    errorCode(await customer.client.post('/api/v1/appointments', body), 409),
    'INVALID_TRANSITION',
  );
  assert.equal(
    (
      await s.db.one('SELECT count(*)::int n FROM appointments WHERE provider_id=$1', [
        pro.provider.id,
      ])
    ).n,
    0,
  );
});

test('cancelar horário libera novo agendamento e cancelar contrato cancela o horário ativo', async (t) => {
  const { customer, pro, contract, body } = await setup(t);
  const first = ok(await customer.client.post('/api/v1/appointments', body), 201);
  ok(
    await customer.client.post(`/api/v1/appointments/${first.id}/cancel`, {
      reason: 'Outro horário',
    }),
  );
  const second = ok(
    await customer.client.post('/api/v1/appointments', {
      ...body,
      startsAt: '2026-10-06T14:00:00-03:00',
    }),
    201,
  );
  ok(
    await pro.client.post(`/api/v1/contracts/${contract.id}/cancel`, {
      reason: 'Indisponibilidade',
    }),
  );
  assert.equal(
    ok(await customer.client.get(`/api/v1/appointments/${second.id}`)).status,
    'cancelled',
  );
  const history = ok(await customer.client.get(`/api/v1/appointments/${second.id}/history`));
  assert.equal(history.at(-1).to, 'cancelled');
});
