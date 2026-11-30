import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequestService } from '../src/services/requestService.js';
import { application, errorCode, expectStatus, ok, signUp } from './helpers.js';
import { upload } from './helpers.catalog.js';
import { makeProvider, proposalBody, requestBody } from './helpers.marketplace.js';

async function setup(t) {
  const s = await application(t);
  const customer = await signUp(s, { name: 'Maria Souza Lima' });
  const pro = await makeProvider(s);
  return { s, customer, pro };
}

test('cliente cria, lista, vê e cancela solicitação; terceiros não acessam (BOLA)', async (t) => {
  const { s, customer } = await setup(t);
  const created = ok(await customer.client.post('/api/v1/requests', requestBody()), 201);
  assert.equal(created.status, 'open');
  assert.equal(created.categoryName, 'Reformas e reparos');
  const list = expectStatus(await customer.client.get('/api/v1/requests'), 200);
  assert.equal(list.meta.total, 1);
  const other = await signUp(s);
  assert.equal(errorCode(await other.client.get(`/api/v1/requests/${created.id}`), 404), 'NOT_FOUND');
  assert.equal(errorCode(await other.client.post(`/api/v1/requests/${created.id}/cancel`), 404), 'NOT_FOUND');
  assert.equal((await s.newClient().get('/api/v1/requests')).status, 401);
  assert.equal(ok(await customer.client.post(`/api/v1/requests/${created.id}/cancel`)).status, 'cancelled');
  assert.equal(errorCode(await customer.client.post(`/api/v1/requests/${created.id}/cancel`), 409), 'INVALID_TRANSITION');
  const history = ok(await customer.client.get(`/api/v1/history/request/${created.id}`));
  assert.deepEqual(history.map((h) => h.to), ['open', 'cancelled']);
});

test('validações da solicitação e anexos de terceiros', async (t) => {
  const { s, customer } = await setup(t);
  const c = customer.client;
  assert.equal(errorCode(await c.post('/api/v1/requests', requestBody({ categoryId: 9999 })), 422), 'INVALID_CATEGORY');
  assert.equal(errorCode(await c.post('/api/v1/requests', requestBody({ title: 'x' })), 422), 'VALIDATION_ERROR');
  assert.equal(errorCode(await c.post('/api/v1/requests', requestBody({ budgetMinCents: 10, budgetMaxCents: 5 })), 422), 'VALIDATION_ERROR');
  assert.equal(errorCode(await c.post('/api/v1/requests', requestBody({ desiredDate: '2026-01-01' })), 422), 'INVALID_DATE');
  assert.equal(errorCode(await c.post('/api/v1/requests', { ...requestBody(), customerUserId: 1 }), 422), 'VALIDATION_ERROR');
  const stranger = await signUp(s);
  const file = await s.db.one(
    `INSERT INTO files(owner_user_id, purpose, visibility, mime_type, size_bytes, sha256, storage_key)
     VALUES ($1,'request_attachment','private','image/png',10,'x','k1') RETURNING id`,
    [stranger.user.id],
  );
  assert.equal(errorCode(await c.post('/api/v1/requests', requestBody({ attachmentFileIds: [file.id] })), 422), 'INVALID_ATTACHMENT');
  const mine = await s.db.one(
    `INSERT INTO files(owner_user_id, purpose, visibility, mime_type, size_bytes, sha256, storage_key)
     VALUES ($1,'request_attachment','private','image/png',10,'x','k2') RETURNING id`,
    [customer.user.id],
  );
  const withFile = ok(await c.post('/api/v1/requests', requestBody({ attachmentFileIds: [mine.id] })), 201);
  assert.equal(withFile.attachments.length, 1);
});

test('oportunidades: solicitante real para prestadores compatíveis, sem dados de contato', async (t) => {
  const { s, customer, pro } = await setup(t);
  const farAway = await makeProvider(s, { city: 'Recife', state: 'PE' });
  const otherCategory = await makeProvider(s, { categoryId: 2 });
  const req = ok(await customer.client.post('/api/v1/requests', requestBody()), 201);
  const listPath = `/api/v1/opportunities?providerId=${pro.provider.id}`;
  const detailPath = `/api/v1/opportunities/${req.id}?providerId=${pro.provider.id}`;
  const res = expectStatus(await pro.client.get(listPath), 200);
  assert.equal(res.data.length, 1);
  assert.equal(res.data[0].id, req.id);
  assert.equal(res.data[0].customerName, customer.user.name);
  assert.equal(Object.hasOwn(res.data[0], 'customerPhotoUrl'), false);
  const withoutPhoto = ok(await pro.client.get(detailPath));
  assert.equal(withoutPhoto.customerName, customer.user.name);
  assert.equal(withoutPhoto.customerPhotoUrl, null);
  assert.equal(withoutPhoto.city, req.city);
  assert.equal(withoutPhoto.state, req.state);

  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/bkAAAAASUVORK5CYII=', 'base64');
  const avatar = ok(await upload(customer.client, 'avatar', image), 201);
  // A conta de cliente não tem formulário para vincular o avatar. Simula uma foto já cadastrada.
  await s.db.query('UPDATE users SET avatar_file_id=$1 WHERE id=$2', [avatar.id, customer.user.id]);
  const detail = ok(await pro.client.get(detailPath));
  assert.equal(detail.customerPhotoUrl, `/api/v1/opportunities/${req.id}/requester-photo?providerId=${pro.provider.id}`);
  const photo = await pro.client.get(detail.customerPhotoUrl);
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get('content-type'), 'image/png');
  assert.equal(photo.headers.get('cache-control'), 'private, no-store');
  for (const item of [res.data[0], detail]) {
    assert.ok(!JSON.stringify(item).includes(customer.data.email));
    assert.ok(!JSON.stringify(item).includes(customer.data.phone));
    for (const field of ['email', 'phone', 'cpf', 'address', 'customerUserId', 'customerAvatarId'])
      assert.equal(Object.hasOwn(item, field), false);
  }
  for (const p of [farAway, otherCategory])
    assert.equal(expectStatus(await p.client.get(`/api/v1/opportunities?providerId=${p.provider.id}`), 200).data.length, 0);
  // usuário que não é membro do prestador
  for (const url of [listPath, detailPath, detail.customerPhotoUrl])
    assert.equal(errorCode(await customer.client.get(url), 404), 'NOT_FOUND');
  assert.equal((await farAway.client.get(`/api/v1/opportunities/${req.id}?providerId=${farAway.provider.id}`)).status, 404);
  assert.equal((await farAway.client.get(`/api/v1/opportunities/${req.id}/requester-photo?providerId=${farAway.provider.id}`)).status, 404);
  assert.equal((await s.newClient().get(detail.customerPhotoUrl)).status, 401);
  const notes = ok(await pro.client.get('/api/v1/notifications?unread=true'));
  assert.equal(notes.filter((n) => n.type === 'request.new').length, 1);
  assert.equal((await s.db.one("SELECT count(*)::int n FROM outbox WHERE recipient=$1 AND subject LIKE '%Nova solicitação%'", [pro.user.email])).n, 1);
  const proposal = ok(await pro.client.post(`/api/v1/requests/${req.id}/proposals`, proposalBody(pro.provider.id)), 201);
  assert.equal(ok(await customer.client.get(`/api/v1/requests/${req.id}/proposals`))[0].id, proposal.id);
  ok(await customer.client.post(`/api/v1/requests/${req.id}/cancel`));
  assert.equal((await pro.client.get(detailPath)).status, 404);
  assert.equal((await pro.client.get(detail.customerPhotoUrl)).status, 404);
});

test('propostas: envio, duplicidade, autoproposta, edição com histórico, retirada e idempotência', async (t) => {
  const { s, customer, pro } = await setup(t);
  const req = ok(await customer.client.post('/api/v1/requests', requestBody()), 201);
  const url = `/api/v1/requests/${req.id}/proposals`;
  const key = { 'Idempotency-Key': 'chave-proposta-0001' };
  const first = await pro.client.post(url, proposalBody(pro.provider.id), key);
  const proposal = ok(first, 201);
  const replay = await pro.client.post(url, proposalBody(pro.provider.id), key);
  assert.equal(replay.status, 201);
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  assert.equal(replay.data.data.id, proposal.id);
  assert.equal(errorCode(await pro.client.post(url, proposalBody(pro.provider.id, { priceCents: 1 }), key), 422), 'IDEMPOTENCY_KEY_REUSED');
  assert.equal(errorCode(await pro.client.post(url, proposalBody(pro.provider.id)), 409), 'PROPOSAL_EXISTS');
  assert.equal(errorCode(await pro.client.post(url, proposalBody(pro.provider.id, { priceCents: 0 })), 422), 'VALIDATION_ERROR');
  // outro usuário não pode propor em nome do prestador
  const intruder = await signUp(s);
  assert.equal(errorCode(await intruder.client.post(url, proposalBody(pro.provider.id)), 404), 'NOT_FOUND');
  // autoproposta: o prestador é o cliente da solicitação
  const selfReq = ok(await pro.client.post('/api/v1/requests', requestBody()), 201);
  assert.equal(errorCode(await pro.client.post(`/api/v1/requests/${selfReq.id}/proposals`, proposalBody(pro.provider.id)), 403), 'SELF_DEALING');
  // prestador incompatível
  const far = await makeProvider(s, { city: 'Recife', state: 'PE' });
  assert.equal(errorCode(await far.client.post(url, proposalBody(far.provider.id)), 403), 'NOT_ELIGIBLE');
  // cliente vê a proposta; o prestador de fora não vê as propostas
  const seen = ok(await customer.client.get(url));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].priceCents, 120000);
  assert.equal(errorCode(await pro.client.get(url), 404), 'NOT_FOUND');
  // edição
  const edited = ok(await pro.client.patch(`/api/v1/proposals/${proposal.id}`, { priceCents: 110000 }));
  assert.equal(edited.priceCents, 110000);
  assert.equal(errorCode(await customer.client.patch(`/api/v1/proposals/${proposal.id}`, { priceCents: 1 }), 404), 'NOT_FOUND');
  const hist = ok(await pro.client.get(`/api/v1/history/proposal/${proposal.id}`));
  assert.equal(hist.length, 2);
  assert.match(hist[1].note, /editada/);
  // retirada e nova proposta
  assert.equal(ok(await pro.client.post(`/api/v1/proposals/${proposal.id}/withdraw`)).status, 'withdrawn');
  assert.equal(errorCode(await pro.client.patch(`/api/v1/proposals/${proposal.id}`, { priceCents: 5000 }), 409), 'INVALID_TRANSITION');
  assert.equal((await pro.client.post(url, proposalBody(pro.provider.id))).status, 201);
  assert.equal(ok(await pro.client.get(`/api/v1/proposals?providerId=${pro.provider.id}`)).length, 2);
});

test('aceites simultâneos: exatamente uma proposta é aceita e um contrato é criado', async (t) => {
  const { s, customer, pro } = await setup(t);
  const pro2 = await makeProvider(s);
  const req = ok(await customer.client.post('/api/v1/requests', requestBody()), 201);
  const url = `/api/v1/requests/${req.id}/proposals`;
  const p1 = ok(await pro.client.post(url, proposalBody(pro.provider.id)), 201);
  const p2 = ok(await pro2.client.post(url, proposalBody(pro2.provider.id, { priceCents: 90000 })), 201);
  const cA = s.newClient();
  const cB = s.newClient();
  for (const c of [cA, cB]) ok(await c.post('/api/v1/auth/login', { email: customer.data.email, password: customer.data.password }));
  const [a, b] = await Promise.all([
    cA.post(`/api/v1/proposals/${p1.id}/accept`),
    cB.post(`/api/v1/proposals/${p2.id}/accept`),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const loser = a.status === 409 ? a : b;
  assert.equal(loser.data.error.code, 'REQUEST_CLOSED');
  assert.equal((await s.db.one('SELECT count(*)::int n FROM contracts')).n, 1);
  assert.equal((await s.db.one("SELECT count(*)::int n FROM proposals WHERE status='accepted'")).n, 1);
  assert.equal((await s.db.one("SELECT count(*)::int n FROM proposals WHERE status='rejected'")).n, 1);
  assert.equal((await s.db.one('SELECT status FROM service_requests')).status, 'awarded');
  assert.equal(errorCode(await customer.client.post(`/api/v1/requests/${req.id}/cancel`), 409), 'INVALID_TRANSITION');
  assert.equal(errorCode(await pro.client.post(url, proposalBody(pro.provider.id)), 409) !== undefined, true);
});

test('contrato: ciclo completo, papéis, BOLA, financeiro e contador de concluídos', async (t) => {
  const { s, customer, pro } = await setup(t);
  const req = ok(await customer.client.post('/api/v1/requests', requestBody()), 201);
  const proposal = ok(await pro.client.post(`/api/v1/requests/${req.id}/proposals`, proposalBody(pro.provider.id)), 201);
  assert.equal(errorCode(await pro.client.post(`/api/v1/proposals/${proposal.id}/accept`), 404), 'NOT_FOUND');
  const contract = ok(await customer.client.post(`/api/v1/proposals/${proposal.id}/accept`));
  assert.equal(contract.status, 'awarded');
  assert.equal(contract.priceCents, 120000);
  const stranger = await signUp(s);
  assert.equal(errorCode(await stranger.client.get(`/api/v1/contracts/${contract.id}`), 404), 'NOT_FOUND');
  assert.equal(errorCode(await stranger.client.post(`/api/v1/contracts/${contract.id}/cancel`, { reason: 'teste motivo' }), 404), 'NOT_FOUND');
  assert.equal(ok(await stranger.client.get('/api/v1/contracts')).length, 0);
  assert.equal(ok(await pro.client.get('/api/v1/contracts')).length, 1);
  // cliente não inicia/conclui; prestador não conclui antes de iniciar
  assert.equal(errorCode(await customer.client.post(`/api/v1/contracts/${contract.id}/start`), 403), 'FORBIDDEN');
  assert.equal(errorCode(await pro.client.post(`/api/v1/contracts/${contract.id}/complete`), 409), 'INVALID_TRANSITION');
  assert.equal(ok(await pro.client.post(`/api/v1/contracts/${contract.id}/start`)).status, 'in_progress');
  assert.equal((await s.db.one('SELECT status FROM service_requests')).status, 'in_progress');
  assert.equal(errorCode(await customer.client.post(`/api/v1/contracts/${contract.id}/complete`), 403), 'FORBIDDEN');
  assert.equal(ok(await pro.client.post(`/api/v1/contracts/${contract.id}/complete`)).status, 'completed');
  assert.equal(errorCode(await pro.client.post(`/api/v1/contracts/${contract.id}/cancel`, { reason: 'desisti agora' }), 409), 'INVALID_TRANSITION');
  assert.equal((await s.db.one('SELECT completed_count FROM providers')).completed_count, 1);
  const entry = await s.db.one('SELECT * FROM financial_entries');
  assert.equal(entry.amount_cents, 120000);
  assert.equal(entry.status, 'pending');
  const hist = ok(await customer.client.get(`/api/v1/history/contract/${contract.id}`));
  assert.deepEqual(hist.map((h) => h.to), ['awarded', 'in_progress', 'completed']);
  assert.ok(ok(await customer.client.get('/api/v1/notifications')).some((n) => n.type === 'contract.completed'));
});

test('cancelamento do contrato por cada parte e recusa de proposta', async (t) => {
  const { s, customer, pro } = await setup(t);
  const req = ok(await customer.client.post('/api/v1/requests', requestBody()), 201);
  const proposal = ok(await pro.client.post(`/api/v1/requests/${req.id}/proposals`, proposalBody(pro.provider.id)), 201);
  assert.equal(ok(await customer.client.post(`/api/v1/proposals/${proposal.id}/reject`)).status, 'rejected');
  assert.equal(errorCode(await customer.client.post(`/api/v1/proposals/${proposal.id}/accept`), 409), 'INVALID_TRANSITION');
  const req2 = ok(await customer.client.post('/api/v1/requests', requestBody({ title: 'Segunda obra pequena' })), 201);
  const p2 = ok(await pro.client.post(`/api/v1/requests/${req2.id}/proposals`, proposalBody(pro.provider.id)), 201);
  const contract = ok(await customer.client.post(`/api/v1/proposals/${p2.id}/accept`));
  assert.equal(errorCode(await customer.client.post(`/api/v1/contracts/${contract.id}/cancel`, {}), 422), 'VALIDATION_ERROR');
  assert.equal(ok(await customer.client.post(`/api/v1/contracts/${contract.id}/cancel`, { reason: 'mudei de ideia' })).status, 'cancelled');
  assert.equal((await s.db.one('SELECT status FROM service_requests WHERE id=$1', [req2.id])).status, 'cancelled');
});

test('expiração: proposta vencida não pode ser aceita e o job expira solicitações', async (t) => {
  const { s, customer, pro } = await setup(t);
  const req = ok(await customer.client.post('/api/v1/requests', requestBody({ expiresInDays: 30 })), 201);
  const proposal = ok(await pro.client.post(`/api/v1/requests/${req.id}/proposals`, proposalBody(pro.provider.id, { validUntil: '2026-10-07T12:00:00-03:00' })), 201);
  s.advance(3 * 86_400_000);
  assert.equal(errorCode(await customer.client.post(`/api/v1/proposals/${proposal.id}/accept`), 409), 'PROPOSAL_EXPIRED');
  const svc = createRequestService(s.ctx);
  assert.deepEqual(await svc.expireDue(), { requests: 0, proposals: 1 });
  assert.equal((await s.db.one('SELECT status FROM proposals')).status, 'expired');
  s.advance(28 * 86_400_000);
  ok(await pro.client.post('/api/v1/auth/login', { email: pro.data.email, password: pro.data.password }));
  assert.deepEqual(await svc.expireDue(), { requests: 1, proposals: 0 });
  assert.equal((await s.db.one('SELECT status FROM service_requests')).status, 'expired');
  assert.equal(errorCode(await pro.client.post(`/api/v1/requests/${req.id}/proposals`, proposalBody(pro.provider.id)), 409), 'REQUEST_CLOSED');
});
