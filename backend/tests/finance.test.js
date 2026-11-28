import assert from 'node:assert/strict';
import test from 'node:test';
import { csvCell } from '../src/services/financeService.js';
import { application, errorCode, expectStatus, ok, signUp } from './helpers.js';
import { completedContract, insertAppointment, makeProvider } from './helpers.marketplace.js';

async function scenario(t) {
  const s = await application(t);
  const customer = await signUp(s);
  const pro = await makeProvider(s);
  await insertAppointment(s, pro.provider.id, customer.user.id, { start: '2026-10-02T10:00:00-03:00', totalCents: 10000, name: 'Corte' });
  await insertAppointment(s, pro.provider.id, customer.user.id, { start: '2026-10-03T10:00:00-03:00', status: 'cancelled', totalCents: 7000 });
  await insertAppointment(s, pro.provider.id, customer.user.id, { start: '2026-09-28T10:00:00-03:00', totalCents: 50000, name: 'Corte' });
  await completedContract(s, customer, pro, { priceCents: 120000, title: 'Pintura da sala grande' });
  await completedContract(s, customer, pro, { priceCents: 80000, title: 'Pintura do quarto' });
  return { s, customer, pro };
}
const base = (pro) => `/api/v1/providers/${pro.provider.id}/finance`;

test('resumo: faturamento, ticket médio, recorrentes, cancelados, pendentes e comparativo', async (t) => {
  const { pro } = await scenario(t);
  const summary = ok(await pro.client.get(`${base(pro)}/summary?from=2026-10-01&to=2026-10-05`));
  assert.equal(summary.revenueCents, 210000);
  assert.equal(summary.servicesDone, 3);
  assert.equal(summary.averageTicketCents, 70000);
  assert.equal(summary.recurringClients, 1);
  assert.equal(summary.cancelledCount, 1);
  assert.equal(summary.pendingCents, 210000);
  assert.equal(summary.receivedCents, 0);
  assert.equal(summary.pendingTotalCents, 260000);
  assert.deepEqual(summary.comparison.revenueCents, { current: 210000, previous: 50000, changePercent: 320 });
  assert.equal(summary.monthly[0].month, '2026-10');
  assert.equal(summary.byService[0].name, 'Orçamento: Pintura da sala grande');
  assert.ok(summary.byService.some((e) => e.name === 'Corte' && e.revenueCents === 10000));
  assert.match(summary.notice, /declarado pelo prestador/);
  // padrão = mês corrente
  assert.equal(ok(await pro.client.get(`${base(pro)}/summary`)).period.from, '2026-10-01');
  assert.equal(errorCode(await pro.client.get(`${base(pro)}/summary?from=2024-01-01&to=2026-01-01`), 422), 'INVALID_PERIOD');
  assert.equal(errorCode(await pro.client.get(`${base(pro)}/summary?from=ontem`), 422), 'VALIDATION_ERROR');
});

test('controle de acesso: BOLA entre prestadores e permissão finance da equipe', async (t) => {
  const { s, pro } = await scenario(t);
  const other = await makeProvider(s);
  const staff = await signUp(s);
  await s.db.query("INSERT INTO provider_members(provider_id, user_id, role, permissions) VALUES ($1,$2,'staff','{services}')", [pro.provider.id, staff.user.id]);
  const finance = await signUp(s);
  await s.db.query("INSERT INTO provider_members(provider_id, user_id, role, permissions) VALUES ($1,$2,'staff','{finance}')", [pro.provider.id, finance.user.id]);
  assert.equal((await s.newClient().get(`${base(pro)}/summary`)).status, 401);
  assert.equal(errorCode(await other.client.get(`${base(pro)}/summary`), 404), 'NOT_FOUND');
  assert.equal(errorCode(await other.client.get(`${base(pro)}/entries`), 404), 'NOT_FOUND');
  assert.equal(errorCode(await other.client.get(`${base(pro)}/export.csv`), 404), 'NOT_FOUND');
  assert.equal(errorCode(await staff.client.get(`${base(pro)}/summary`), 403), 'FORBIDDEN');
  assert.equal((await finance.client.get(`${base(pro)}/summary`)).status, 200);
  const entry = (await s.db.one('SELECT id FROM financial_entries LIMIT 1')) ?? {};
  void entry;
});

test('lançamentos: listar, declarar recebimento, estados e lançamento manual idempotente', async (t) => {
  const { s, pro } = await scenario(t);
  const other = await makeProvider(s);
  const list = expectStatus(await pro.client.get(`${base(pro)}/entries?pageSize=2`), 200);
  assert.equal(list.meta.total, 4);
  assert.equal(list.data.length, 2);
  const target = list.data.find((e) => e.contractId) ?? list.data[0];
  assert.equal(errorCode(await other.client.post(`${base(other)}/entries/${target.id}/receive`, {}), 404), 'NOT_FOUND');
  const received = ok(await pro.client.post(`${base(pro)}/entries/${target.id}/receive`, {}));
  assert.equal(received.status, 'received');
  assert.equal(received.declaredByProvider, true);
  assert.equal(errorCode(await pro.client.post(`${base(pro)}/entries/${target.id}/receive`, {}), 409), 'INVALID_TRANSITION');
  assert.equal(errorCode(await pro.client.post(`${base(pro)}/entries/9999/receive`, {}), 404), 'NOT_FOUND');
  assert.equal(expectStatus(await pro.client.get(`${base(pro)}/entries?status=received`), 200).meta.total, 1);

  const key = { 'Idempotency-Key': 'lancamento-manual-01' };
  const body = { description: 'Venda avulsa', amountCents: 2500 };
  const first = ok(await pro.client.post(`${base(pro)}/entries`, body, key), 201);
  const replay = await pro.client.post(`${base(pro)}/entries`, body, key);
  assert.equal(replay.data.data.id, first.id);
  assert.equal((await s.db.one("SELECT count(*)::int n FROM financial_entries WHERE source='manual'")).n, 1);
  assert.equal(errorCode(await pro.client.post(`${base(pro)}/entries`, { description: 'x', amountCents: -1 }), 422), 'VALIDATION_ERROR');
  assert.equal(errorCode(await pro.client.post(`${base(pro)}/entries`, { ...body, status: 'received' }), 422), 'VALIDATION_ERROR');
});

test('exportação CSV neutraliza fórmulas e escapa campos', async (t) => {
  const { pro } = await scenario(t);
  ok(await pro.client.post(`${base(pro)}/entries`, { description: '=HYPERLINK("http://evil","x"),a', amountCents: 150 }), 201);
  const res = await pro.client.get(`${base(pro)}/export.csv?from=2026-10-01&to=2026-10-05`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/csv/);
  assert.match(res.headers.get('content-disposition'), /attachment/);
  const lines = res.text.replace('﻿', '').trim().split('\r\n');
  assert.equal(lines[0], 'data,origem,descricao,valor_brl,status,declarado_pelo_prestador');
  assert.equal(lines.length, 5); // 3 concluídos + 1 manual + cabeçalho
  assert.ok(lines.some((l) => l.includes('"\'=HYPERLINK(""http://evil"",""x""),a"') && l.includes(',1.50,pending,nao')));
  assert.ok(lines.some((l) => l.includes(',1200.00,pending,nao')));
  assert.equal(csvCell('+1'), "'+1");
  assert.equal(csvCell('@x'), "'@x");
  assert.equal(csvCell('-2'), "'-2");
  assert.equal(csvCell('normal'), 'normal');
});
