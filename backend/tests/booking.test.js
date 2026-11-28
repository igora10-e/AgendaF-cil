import assert from 'node:assert/strict';
import test from 'node:test';
import { sendReminders } from '../src/jobs/reminderJob.js';
import { createProvider } from '../src/services/providerService.js';
import { application, errorCode, expectStatus, ok, signUp } from './helpers.js';

const MON_10 = '2026-10-05T10:00:00-03:00';
let n = 0;
const person = (s) => signUp(s, { phone: `119${String(++n).padStart(8, '0')}` });

/** Cria prestador (via serviço de domínio) com um serviço de R$ 100 / 60 min e o dono autenticado. */
async function makeProvider(s, { kind = 'individual', autoApprove = true } = {}) {
  const owner = await person(s);
  n++;
  const provider = await s.db.tx((t) =>
    createProvider(t, s.ctx, { id: owner.user.id, phone: '11999990000' }, { kind, slug: `studio-${n}`, displayName: `Studio ${n}`, autoApprove }),
  );
  const service = await s.db.one(
    "INSERT INTO services(provider_id,name,description,duration_minutes,price_cents) VALUES ($1,'Consulta','Atendimento',60,10000) RETURNING *",
    [provider.id],
  );
  return { owner, provider, service };
}
const book = (client, p, extra = {}) =>
  client.post('/api/v1/appointments', { providerId: p.provider.id, serviceIds: [p.service.id], startsAt: MON_10, ...extra });

test('slots, agendamento online, listagens e isolamento (BOLA)', async (t) => {
  const s = await application(t);
  const p = await makeProvider(s);
  const anon = s.newClient();
  const q = `/api/v1/booking/slots?providerId=${p.provider.id}&day=2026-10-05&serviceIds=${p.service.id}`;
  const before = ok(await anon.get(q)).slots;
  assert.ok(before.includes('2026-10-05T10:00:00-03:00'));
  assert.equal(before.includes('2026-10-05T09:00:00-03:00'), false, 'antecedência mínima de 2h');
  assert.equal(errorCode(await anon.get(`${q.replace(/serviceIds=.*/, 'serviceIds=a')}`), 422), 'VALIDATION_ERROR');

  assert.equal((await anon.post('/api/v1/appointments', {})).status, 401);
  const ana = await person(s);
  const a = ok(await book(ana.client, p), 201);
  assert.equal(a.status, 'confirmed');
  assert.equal(a.totalCents, 10000);
  assert.equal(a.startsAt, '2026-10-05T13:00:00.000Z');
  assert.equal(ok(await anon.get(q)).slots.includes('2026-10-05T10:00:00-03:00'), false);

  // cliente vê o seu; sem contato de terceiros
  const mine = await ana.client.get('/api/v1/appointments/mine');
  assert.equal(mine.data.meta.total, 1);
  assert.equal(mine.data.data[0].provider.slug, p.provider.slug);
  assert.equal(mine.data.data[0].client.email, undefined);
  // prestador vê com contato do cliente
  const list = await p.owner.client.get(`/api/v1/providers/${p.provider.id}/appointments?status=confirmed`);
  assert.equal(list.data.data[0].client.email, ana.data.email);

  // BOLA: terceiros não leem nem alteram
  const eve = await person(s);
  assert.equal((await eve.client.get(`/api/v1/appointments/${a.id}`)).status, 404);
  assert.equal((await eve.client.post(`/api/v1/appointments/${a.id}/cancel`, {})).status, 404);
  assert.equal((await eve.client.post(`/api/v1/appointments/${a.id}/reschedule`, { startsAt: '2026-10-05T14:00:00-03:00' })).status, 404);
  assert.equal((await eve.client.get(`/api/v1/providers/${p.provider.id}/appointments`)).status, 404);
  assert.equal((await eve.client.post(`/api/v1/appointments/${a.id}/confirm`, {})).status, 404);
  assert.equal((await ana.client.post(`/api/v1/appointments/${a.id}/complete`, {})).status, 403, 'cliente não conclui');
  assert.equal(ok(await p.owner.client.get(`/api/v1/appointments/${a.id}`)).side, 'provider');
  // dono não agenda o próprio serviço
  assert.equal(errorCode(await book(p.owner.client, p, { startsAt: '2026-10-05T14:00:00-03:00' }), 403), 'SELF_BOOKING');
  // mass assignment / validação
  assert.equal(errorCode(await book(ana.client, p, { status: 'completed' }), 422), 'VALIDATION_ERROR');
  assert.equal(errorCode(await book(ana.client, p, { startsAt: '2026-10-05T14:10:00-03:00' }), 422), 'VALIDATION_ERROR');
});

test('reservas simultâneas: exatamente uma vence; Idempotency-Key repete a resposta', async (t) => {
  const s = await application(t);
  const p = await makeProvider(s);
  const users = await Promise.all([person(s), person(s), person(s)]);
  const results = await Promise.all(users.map((u) => book(u.client, p)));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
  for (const r of results.filter((x) => x.status === 409)) assert.equal(r.data.error.code, 'SLOT_UNAVAILABLE');
  assert.equal((await s.db.one("SELECT count(*)::int n FROM appointments WHERE status<>'cancelled'")).n, 1);

  const u = users[0].client;
  const body = { providerId: p.provider.id, serviceIds: [p.service.id], startsAt: '2026-10-05T14:00:00-03:00' };
  const first = await u.post('/api/v1/appointments', body, { 'Idempotency-Key': 'chave-unica-123' });
  const replay = await u.post('/api/v1/appointments', body, { 'Idempotency-Key': 'chave-unica-123' });
  assert.equal(first.status, 201);
  assert.equal(replay.status, 201);
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  assert.equal(replay.data.data.id, first.data.data.id);
  assert.equal(errorCode(await u.post('/api/v1/appointments', { ...body, startsAt: '2026-10-05T15:00:00-03:00' }, { 'Idempotency-Key': 'chave-unica-123' }), 422), 'IDEMPOTENCY_KEY_REUSED');
  assert.equal((await s.db.one("SELECT count(*)::int n FROM appointments WHERE starts_at>'2026-10-05T16:00:00Z'")).n, 1);
});

test('restrição de banco impede sobreposição mesmo sem a checagem da aplicação', async (t) => {
  const s = await application(t);
  const p = await makeProvider(s);
  const ana = await person(s);
  ok(await book(ana.client, p), 201);
  const agenda = await s.db.one('SELECT id FROM agendas WHERE provider_id=$1', [p.provider.id]);
  const client = await s.db.one('SELECT id FROM provider_clients LIMIT 1');
  await assert.rejects(
    s.db.query(
      "INSERT INTO appointments(provider_id,agenda_id,client_id,starts_at,ends_at,services,total_cents,status,token) VALUES ($1,$2,$3,'2026-10-05T13:30:00Z','2026-10-05T14:30:00Z','[]',0,'confirmed','tok-x')",
      [p.provider.id, agenda.id, client.id],
    ),
    (e) => e.code === '23P01',
  );
});

test('cancelamento: prazo de 3h para o cliente, prestador cancela, histórico de status', async (t) => {
  const s = await application(t);
  const p = await makeProvider(s);
  const ana = await person(s);
  const soon = ok(await book(ana.client, p, { startsAt: '2026-10-05T11:00:00-03:00' }), 201); // exatamente 3h: permitido
  const later = ok(await book(ana.client, p, { startsAt: '2026-10-05T14:00:00-03:00' }), 201);
  s.advance(60_000); // agora < 3h para o primeiro
  assert.equal(errorCode(await ana.client.post(`/api/v1/appointments/${soon.id}/cancel`, {}), 422), 'CANCEL_WINDOW_CLOSED');
  assert.equal(ok(await ana.client.post(`/api/v1/appointments/${later.id}/cancel`, {})).status, 'cancelled');
  assert.equal(errorCode(await ana.client.post(`/api/v1/appointments/${later.id}/cancel`, {}), 409), 'INVALID_TRANSITION');
  const cancelled = ok(await p.owner.client.post(`/api/v1/appointments/${soon.id}/cancel`, { reason: 'Imprevisto' }));
  assert.equal(cancelled.cancelReason, 'Imprevisto');
  const history = ok(await ana.client.get(`/api/v1/appointments/${soon.id}/history`));
  assert.deepEqual(history.map((h) => h.to), ['confirmed', 'cancelled']);
  // horário liberado volta a aceitar reserva
  assert.equal((await book(ana.client, p, { startsAt: '2026-10-05T11:00:00-03:00' })).status, 201);
  const mail = await s.db.one("SELECT count(*)::int n FROM outbox WHERE subject LIKE '%Cancelado%'");
  assert.ok(mail.n >= 4);
});

test('aprovação manual: pendente -> confirmar/recusar; concluir após término gera financeiro e reputação', async (t) => {
  const s = await application(t);
  const p = await makeProvider(s, { autoApprove: false });
  const ana = await person(s);
  const a = ok(await book(ana.client, p), 201);
  assert.equal(a.status, 'pending');
  assert.equal(errorCode(await p.owner.client.post(`/api/v1/appointments/${a.id}/complete`, {}), 409), 'INVALID_TRANSITION');
  assert.equal(ok(await p.owner.client.post(`/api/v1/appointments/${a.id}/confirm`, {})).status, 'confirmed');
  assert.equal(errorCode(await p.owner.client.post(`/api/v1/appointments/${a.id}/complete`, {}), 422), 'TOO_EARLY');
  const b = ok(await book(ana.client, p, { startsAt: '2026-10-05T14:00:00-03:00' }), 201);
  assert.equal(ok(await p.owner.client.post(`/api/v1/appointments/${b.id}/decline`, { reason: 'Sem vaga' })).status, 'cancelled');
  s.setClock('2026-10-05T12:00:00-03:00');
  assert.equal(ok(await p.owner.client.post(`/api/v1/appointments/${a.id}/complete`, {})).status, 'completed');
  assert.equal(errorCode(await p.owner.client.post(`/api/v1/appointments/${a.id}/no-show`, {}), 409), 'INVALID_TRANSITION');
  const fin = await s.db.one('SELECT * FROM financial_entries WHERE appointment_id=$1', [a.id]);
  assert.equal(fin.status, 'pending');
  assert.equal(fin.amount_cents, 10000);
  assert.equal((await s.db.one('SELECT completed_count FROM providers WHERE id=$1', [p.provider.id])).completed_count, 1);
  // ausência
  const c = ok(await p.owner.client.post(`/api/v1/providers/${p.provider.id}/appointments`, { client: { name: 'Zé Silva', email: 'ze@example.com', phone: '11988887777' }, serviceIds: [p.service.id], startsAt: '2026-10-05T16:00:00-03:00' }), 201);
  assert.equal(c.source, 'manual');
  assert.equal(c.client.email, 'ze@example.com');
  s.setClock('2026-10-05T16:30:00-03:00');
  assert.equal(ok(await p.owner.client.post(`/api/v1/appointments/${c.id}/no-show`, {})).status, 'absent');
});

test('reagendamento: grade, conflito, prazo e reaplicação de jornada', async (t) => {
  const s = await application(t);
  const p = await makeProvider(s);
  const ana = await person(s);
  const bia = await person(s);
  const a = ok(await book(ana.client, p, { startsAt: '2026-10-05T16:00:00-03:00' }), 201);
  const b = ok(await book(bia.client, p, { startsAt: '2026-10-05T14:00:00-03:00' }), 201);
  assert.equal(errorCode(await ana.client.post(`/api/v1/appointments/${a.id}/reschedule`, { startsAt: '2026-10-05T14:00:00-03:00' }), 409), 'SLOT_UNAVAILABLE');
  assert.equal(errorCode(await ana.client.post(`/api/v1/appointments/${a.id}/reschedule`, { startsAt: '2026-10-05T12:00:00-03:00' }), 409), 'OUTSIDE_SCHEDULE');
  assert.equal(errorCode(await ana.client.post(`/api/v1/appointments/${a.id}/reschedule`, { startsAt: '2026-10-05T15:07:00-03:00' }), 422), 'VALIDATION_ERROR');
  const moved = ok(await ana.client.post(`/api/v1/appointments/${a.id}/reschedule`, { startsAt: '2026-10-05T15:00:00-03:00' }));
  assert.equal(moved.startsAt, '2026-10-05T18:00:00.000Z');
  assert.equal(b.status, 'confirmed');
  assert.equal((await bia.client.get(`/api/v1/appointments/${a.id}`)).status, 404);
  // o horário antigo ficou livre
  assert.equal((await book(bia.client, p, { startsAt: '2026-10-05T16:00:00-03:00' })).status, 201);
});

test('agenda: bloqueios, férias, jornada e permissões', async (t) => {
  const s = await application(t);
  const p = await makeProvider(s);
  const ana = await person(s);
  const agenda = (await p.owner.client.get(`/api/v1/providers/${p.provider.id}/agendas`)).data.data[0];
  const a = ok(await book(ana.client, p), 201);
  const block = (extra) => p.owner.client.post(`/api/v1/agendas/${agenda.id}/blocks`, { startsAt: '2026-10-05T10:30:00-03:00', endsAt: '2026-10-05T11:30:00-03:00', reason: 'Almoço longo', ...extra });
  assert.equal(errorCode(await block(), 409), 'BLOCK_CONFLICT');
  const vac = ok(await block({ startsAt: '2026-10-12T00:00:00-03:00', endsAt: '2026-10-17T00:00:00-03:00', reason: 'Férias', kind: 'vacation' }), 201);
  assert.equal(vac.kind, 'vacation');
  const slots = ok(await s.newClient().get(`/api/v1/booking/slots?providerId=${p.provider.id}&day=2026-10-13&serviceIds=${p.service.id}`)).slots;
  assert.deepEqual(slots, []);
  assert.equal(errorCode(await book(ana.client, p, { startsAt: '2026-10-13T10:00:00-03:00' }), 409), 'SLOT_UNAVAILABLE');
  assert.equal((await ana.client.post(`/api/v1/agendas/${agenda.id}/blocks`, { startsAt: '2026-10-20T10:00:00-03:00', endsAt: '2026-10-20T11:00:00-03:00', reason: 'Invasor' })).status, 404);
  assert.equal(ok(await p.owner.client.post(`/api/v1/providers/${p.provider.id}/blocks`, { startsAt: '2026-11-02T00:00:00-03:00', endsAt: '2026-11-03T00:00:00-03:00', reason: 'Finados', kind: 'holiday' }), 201).length, 1);
  expectStatus(await p.owner.client.delete(`/api/v1/agendas/${agenda.id}/blocks/${vac.id}`), 204);
  assert.equal(ok(await p.owner.client.get(`/api/v1/agendas/${agenda.id}/blocks`)).length, 1);
  assert.equal((await ana.client.delete(`/api/v1/agendas/${agenda.id}/blocks/${vac.id}`)).status, 404);
  // jornada
  const days = structuredClone(agenda.schedule);
  const saved = ok(await p.owner.client.put(`/api/v1/agendas/${agenda.id}/schedule`, { days: days.map((d, i) => (i === 1 ? { ...d, enabled: false } : d)) }));
  assert.equal(saved.schedule[1].enabled, false);
  days[0].enabled = false;
  assert.equal(errorCode(await p.owner.client.put(`/api/v1/agendas/${agenda.id}/schedule`, { days }), 409), 'SCHEDULE_CONFLICT');
  assert.equal(errorCode(await p.owner.client.put(`/api/v1/agendas/${agenda.id}/schedule`, { days: days.slice(0, 6) }), 422), 'VALIDATION_ERROR');
  assert.equal((await ana.client.put(`/api/v1/agendas/${agenda.id}/schedule`, { days })).status, 404);
  assert.equal(a.status, 'confirmed');
});

test('empresa: agendas por profissional, distribuição de atendimentos e permissões da equipe', async (t) => {
  const s = await application(t);
  const p = await makeProvider(s, { kind: 'company' });
  const staff = await person(s);
  await s.db.query("INSERT INTO provider_members(provider_id,user_id,role,permissions) VALUES ($1,$2,'staff','{appointments}')", [p.provider.id, staff.user.id]);
  const created = ok(await p.owner.client.post(`/api/v1/providers/${p.provider.id}/agendas`, { memberUserId: staff.user.id, name: 'Equipe 1' }), 201);
  assert.equal(errorCode(await p.owner.client.post(`/api/v1/providers/${p.provider.id}/agendas`, { memberUserId: staff.user.id, name: 'Dup' }), 409), 'AGENDA_EXISTS');
  assert.equal(errorCode(await p.owner.client.post(`/api/v1/providers/${p.provider.id}/agendas`, { memberUserId: 999999, name: 'Fantasma' }), 422), 'NOT_A_MEMBER');
  assert.equal((await staff.client.post(`/api/v1/providers/${p.provider.id}/agendas`, { memberUserId: staff.user.id, name: 'Xis' })).status, 403);
  const ana = await person(s);
  const a = ok(await book(ana.client, p), 201);
  assert.notEqual(a.agendaId, created.id);
  // mesmo horário em outra agenda (outro profissional) não conflita
  const b = ok(await book(ana.client, p, { agendaId: created.id }), 201);
  assert.equal(b.agendaId, created.id);
  const c = ok(await book(ana.client, p, { startsAt: '2026-10-05T14:00:00-03:00' }), 201);
  assert.equal(ok(await p.owner.client.post(`/api/v1/appointments/${c.id}/assign`, { agendaId: created.id })).agendaId, created.id);
  assert.equal(errorCode(await p.owner.client.post(`/api/v1/appointments/${a.id}/assign`, { agendaId: created.id }), 409), 'SLOT_UNAVAILABLE');
  assert.equal((await staff.client.post(`/api/v1/appointments/${a.id}/assign`, { agendaId: created.id })).status, 403);
  assert.equal((await ana.client.post(`/api/v1/appointments/${a.id}/assign`, { agendaId: created.id })).status, 404);
  // equipe com permissão `appointments` enxerga os atendimentos da empresa; estranho não
  assert.equal(ok(await staff.client.get(`/api/v1/appointments/${a.id}`)).side, 'provider');
  assert.equal((await ana.client.get(`/api/v1/providers/${p.provider.id}/appointments`)).status, 404);
});

test('lembretes: um e-mail por atendimento nas próximas 24h, sem duplicar', async (t) => {
  const s = await application(t);
  const p = await makeProvider(s);
  const ana = await person(s);
  ok(await book(ana.client, p), 201);
  ok(await book(ana.client, p, { startsAt: '2026-10-07T10:00:00-03:00' }), 201);
  s.setClock('2026-10-03T12:00:00-03:00');
  assert.deepEqual(await sendReminders(s.ctx), { reminded: 0 });
  s.setClock('2026-10-04T12:00:00-03:00'); // 22h antes do primeiro
  const before = (await s.db.one("SELECT count(*)::int n FROM outbox WHERE subject LIKE '%Lembrete%'")).n;
  assert.deepEqual(await sendReminders(s.ctx), { reminded: 1 });
  assert.deepEqual(await sendReminders(s.ctx), { reminded: 0 });
  const after = (await s.db.one("SELECT count(*)::int n FROM outbox WHERE subject LIKE '%Lembrete%'")).n;
  assert.equal(after - before, 2, 'cliente + prestador');
});
