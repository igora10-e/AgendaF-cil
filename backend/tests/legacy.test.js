import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { FIXED, application, expectStatus } from './helpers.js';
import { booking, fixture, professionalRegistration } from './helpers.legacy.js';

const BOOK = '/api/public/studio-marina/bookings';
const count = async (db, table) => (await db.one(`SELECT count(*)::int AS n FROM ${table}`)).n;

test('autenticação do profissional: hash, sessão, logout e isolamento entre contas', async (t) => {
  const { client, db, service, professional } = await fixture(t);
  assert.equal('password' in professional, false);
  assert.ok(client.cookies.get('agenda_session'));
  const user = await db.one('SELECT password_hash, password_algo FROM users');
  assert.equal(user.password_algo, 'scrypt');
  assert.notEqual(user.password_hash, 'Agenda@123');
  const stored = (await db.one('SELECT token_hash FROM sessions')).token_hash;
  assert.equal(stored, createHash('sha256').update(client.cookies.get('agenda_session')).digest('hex'));
  expectStatus(await client.post('/api/auth/logout'), 200);
  expectStatus(await client.get('/api/services'), 401);
  expectStatus(await client.post('/api/auth/login', { email: professional.email, password: 'wrong' }), 401);
  expectStatus(await client.post('/api/auth/login', { email: professional.email.toUpperCase(), password: 'Agenda@123' }), 200);
  expectStatus(await client.post('/api/appointments', booking(service)), 201);
  expectStatus(await client.post('/api/auth/register', professionalRegistration({ name: 'Outra Conta', email: 'outra@example.com', phone: '11987776666', business: 'Outro Studio', slug: 'outro-studio' })), 201);
  assert.deepEqual(expectStatus(await client.get('/api/appointments'), 200), []);
  expectStatus(await client.put(`/api/services/${service.id}`, { ...service, name: 'Alterado', price: 1 }), 404);
  expectStatus(await client.delete(`/api/services/${service.id}`), 404);
  // cadastro duplicado (e-mail ou slug)
  expectStatus(await client.post('/api/auth/register', professionalRegistration({ slug: 'outro-slug' })), 409);
  expectStatus(await client.post('/api/auth/register', professionalRegistration({ email: 'x@example.com' })), 409);
});

test('agendamentos exigem 2h de antecedência, grade de 15 min e horizonte de 90 dias', async (t) => {
  const { client, service } = await fixture(t);
  for (const start of ['2026-10-05T09:45:00-03:00', '2026-10-05T10:01:00-03:00', '2026-10-05T10:00:01-03:00', '2026-10-05T10:00:00.001-03:00', '2026-10-05T10:00:00.000001-03:00', '2027-01-04T10:00:00-03:00', 'invalid-date'])
    expectStatus(await client.post(BOOK, booking(service, { start })), 422);
  expectStatus(await client.post(BOOK, booking(service)), 201);
  const available = expectStatus(await client.get(`/api/public/studio-marina/slots?day=2026-10-05&service_ids=${service.id}`), 200).slots;
  assert.ok(available.every((v) => new Date(v) >= new Date(FIXED).getTime() + 2 * 3_600_000));
  assert.equal(available.includes('2026-10-05T10:00:00-03:00'), false);
  assert.ok(available.includes('2026-10-05T11:00:00-03:00'));
  assert.deepEqual(expectStatus(await client.get(`/api/public/studio-marina/slots?day=2027-01-04&service_ids=${service.id}`), 200).slots, []);
});

test('horários UTC usam o expediente de São Paulo e ocupam o mesmo slot', async (t) => {
  const { client, service } = await fixture(t);
  const a = expectStatus(await client.post(BOOK, booking(service, { start: '2026-10-05T13:00:00Z' })), 201);
  assert.equal(a.start, '2026-10-05T10:00:00-03:00');
  assert.equal(a.end, '2026-10-05T11:00:00-03:00');
  const slots = expectStatus(await client.get(`/api/public/studio-marina/slots?day=2026-10-05&service_ids=${service.id}`), 200).slots;
  assert.equal(slots.includes(a.start), false);
  expectStatus(await client.post(BOOK, booking(service, { start: '2026-10-11T10:00:00-03:00' })), 409);
});

test('vários serviços somam duração e preço, sem cruzar o almoço nem repetir serviço', async (t) => {
  const { client, service, db } = await fixture(t);
  expectStatus(await client.post('/api/services', { name: 'Inválido', description: 'Duração inválida', duration: 20, price: 10 }), 422);
  const second = expectStatus(await client.post('/api/services', { name: 'Massagem', description: 'Relaxante', duration: 30, price: 50 }), 201);
  expectStatus(await client.post(BOOK, booking(service, { service_ids: [service.id, second.id], start: '2026-10-05T11:00:00-03:00' })), 409);
  const a = expectStatus(await client.post(BOOK, booking(service, { service_ids: [service.id, second.id] })), 201);
  assert.equal(a.total, 150);
  assert.equal(new Date(a.end) - new Date(a.start), 90 * 60_000);
  assert.equal(a.services.length, 2);
  expectStatus(await client.post(BOOK, booking(service, { service_ids: [service.id, service.id], start: '2026-10-05T14:00:00-03:00' })), 422);
  assert.equal(await count(db, 'appointments'), 1);
});

test('requisições simultâneas no mesmo horário geram uma única reserva', async (t) => {
  const { client, service, db } = await fixture(t);
  const results = await Promise.all(
    [1, 2, 3].map((i) => client.post(BOOK, booking(service, { name: `Cliente ${i}`, email: `cliente${i}@example.com`, phone: `1198888000${i}` }))),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
  assert.equal(expectStatus(await client.get('/api/appointments'), 200).length, 1);
  assert.equal(await count(db, 'provider_clients'), 1);
  assert.equal(await count(db, 'outbox'), 2);
});

test('links privados, histórico de convidado e limite exato de 3h para cancelar', async (t) => {
  const { client, service } = await fixture(t);
  const first = expectStatus(await client.post(BOOK, booking(service, { start: '2026-10-05T11:00:00-03:00' })), 201);
  assert.equal(expectStatus(await client.get(`/api/history/${first.history_token}`), 200).name, 'Ana Carolina');
  expectStatus(await client.get('/api/reservations/not-a-valid-token'), 404);
  expectStatus(await client.get('/api/history/not-a-valid-token'), 404);
  assert.equal(expectStatus(await client.get(`/api/reservations/${first.token}`), 200).can_cancel, true);
  expectStatus(await client.post(`/api/reservations/${first.token}/cancel`), 200);
  expectStatus(await client.post(`/api/reservations/${first.token}/cancel`), 409);
  expectStatus(await client.post(BOOK, booking(service, { start: first.start })), 201);
  const second = expectStatus(await client.post(BOOK, booking(service)), 201);
  assert.equal(expectStatus(await client.get(`/api/reservations/${second.token}`), 200).can_cancel, false);
  expectStatus(await client.post(`/api/reservations/${second.token}/cancel`), 422);
  expectStatus(await client.patch(`/api/appointments/${second.id}/status`, { status: 'cancelled' }), 200);
});

test('telefone brasileiro normalizado reutiliza cliente e rejeita identidades contraditórias', async (t) => {
  const { client, service } = await fixture(t);
  expectStatus(await client.post(BOOK, booking(service, { phone: '+55 (11) 99999-8888' })), 201);
  expectStatus(await client.post(BOOK, booking(service, { start: '2026-10-05T14:00:00-03:00', email: 'different@example.com' })), 409);
  expectStatus(await client.post(BOOK, booking(service, { start: '2026-10-05T14:00:00-03:00', phone: '123' })), 422);
  expectStatus(await client.post(BOOK, booking(service, { start: '2026-10-05T14:00:00-03:00', name: 'ANA CAROLINA' })), 201);
  assert.equal(expectStatus(await client.get('/api/clients'), 200).length, 1);
});

test('bloqueios e jornada protegem reservas; serviço inativo preserva histórico', async (t) => {
  const { client, service, professional } = await fixture(t);
  expectStatus(await client.post('/api/blocks', { start: '2026-10-05T10:00', end: '2026-10-05T11:00', reason: 'Descanso' }), 201);
  expectStatus(await client.post(BOOK, booking(service)), 409);
  const block = expectStatus(await client.get('/api/blocks'), 200)[0];
  assert.deepEqual(Object.keys(block).sort(), ['end', 'id', 'professional_id', 'reason', 'start']);
  expectStatus(await client.delete(`/api/blocks/${block.id}`), 200);
  expectStatus(await client.post(BOOK, booking(service)), 201);
  expectStatus(await client.post('/api/blocks', { start: '2026-10-05T10:30', end: '2026-10-05T11:30', reason: 'Conflito' }), 409);
  const days = structuredClone(professional.schedule);
  days[0].enabled = false;
  expectStatus(await client.put('/api/schedule', { days }), 409);
  assert.deepEqual(expectStatus(await client.get('/api/auth/me'), 200).schedule, professional.schedule);
  expectStatus(await client.put(`/api/services/${service.id}`, { ...service, active: false }), 200);
  assert.deepEqual(expectStatus(await client.get('/api/public/studio-marina'), 200).services, []);
  expectStatus(await client.delete(`/api/services/${service.id}`), 409);
  expectStatus(await client.post(BOOK, booking(service, { start: '2026-10-05T14:00:00-03:00' })), 422);
});

test('transições de status, snapshot imutável de serviços e relatório de receita', async (t) => {
  const { client, service, professional, setClock } = await fixture(t);
  expectStatus(await client.put('/api/profile', { ...professional, auto_approve: false }), 200);
  const a = expectStatus(await client.post(BOOK, booking(service)), 201);
  assert.equal(a.status, 'pending');
  const status = (value) => client.patch(`/api/appointments/${a.id}/status`, { status: value });
  expectStatus(await status('completed'), 409);
  expectStatus(await status('confirmed'), 200);
  expectStatus(await status('completed'), 422);
  expectStatus(await status('absent'), 422);
  setClock('2026-10-05T12:00:00-03:00');
  expectStatus(await client.put(`/api/services/${service.id}`, { ...service, name: 'Novo nome', price: 999 }), 200);
  const completed = expectStatus(await status('completed'), 200);
  assert.equal(completed.services[0].price, 100);
  assert.equal(completed.services[0].name, 'Consulta');
  const report = expectStatus(await client.get('/api/reports?start=2026-10-05&end=2026-10-05'), 200);
  assert.equal(report.revenue, 100);
  assert.equal(report.completed, 1);
  assert.equal(report.average, 100);
  assert.deepEqual(report.daily, [{ date: '2026-10-05', revenue: 100, completed: 1 }]);
  expectStatus(await status('cancelled'), 409);
  assert.ok(expectStatus(await client.get('/api/notifications'), 200).length >= 6);
  expectStatus(await client.get('/api/reports?start=2026-10-06&end=2026-10-05'), 422);
  expectStatus(await client.get('/api/reports?start=2025-01-01&end=2026-10-05'), 422);
});

test('recuperação de senha não enumera, expira, é de uso único e revoga sessões', async (t) => {
  const { client, professional, db, setClock } = await fixture(t);
  const missing = expectStatus(await client.post('/api/auth/recover', { email: 'missing@example.com' }), 200);
  assert.deepEqual(expectStatus(await client.post('/api/auth/recover', { email: professional.email }), 200), missing);
  const resetToken = async () => (await db.one("SELECT body FROM outbox WHERE subject LIKE 'Recuperar%' ORDER BY id DESC")).body.match(/\/redefinir\/([^\s]+)/)[1];
  const expired = await resetToken();
  setClock('2026-10-05T08:30:01-03:00');
  expectStatus(await client.post('/api/auth/reset', { token: expired, password: 'NovaSenha@123' }), 400);
  expectStatus(await client.post('/api/auth/recover', { email: professional.email }), 200);
  const token = await resetToken();
  expectStatus(await client.post('/api/auth/reset', { token, password: 'NovaSenha@123' }), 200);
  expectStatus(await client.get('/api/auth/me'), 401);
  expectStatus(await client.post('/api/auth/reset', { token, password: 'OutraSenha@123' }), 400);
  expectStatus(await client.post('/api/auth/login', { email: professional.email, password: 'Agenda@123' }), 401);
  expectStatus(await client.post('/api/auth/login', { email: professional.email, password: 'NovaSenha@123' }), 200);
});

test('sessão expirada não é aceita mesmo com o cookie presente', async (t) => {
  const { client, db } = await fixture(t);
  await db.query("UPDATE sessions SET expires_at='2026-10-05T07:59:59-03:00'");
  expectStatus(await client.get('/api/auth/me'), 401);
  expectStatus(await client.get('/api/appointments'), 401);
});

test('senha limita bytes UTF-8 e tentativas excessivas de login são bloqueadas', async (t) => {
  const { client, professional } = await fixture(t);
  const tooLong = 'é'.repeat(40);
  expectStatus(await client.post('/api/auth/register', professionalRegistration({ email: 'long@example.com', slug: 'long-studio', password: tooLong })), 422);
  expectStatus(await client.post('/api/auth/reset', { token: 'unused', password: tooLong }), 422);
  expectStatus(await client.post('/api/auth/login', { email: professional.email, password: tooLong }), 401);
  for (let attempt = 0; attempt < 5; attempt++)
    expectStatus(await client.post('/api/auth/login', { email: 'unknown@example.com', password: 'wrong' }), 401);
  expectStatus(await client.post('/api/auth/login', { email: 'unknown@example.com', password: 'wrong' }), 429);
});

test('origens externas são rejeitadas e respostas públicas omitem campos privados', async (t) => {
  const { client } = await fixture(t);
  expectStatus(await client.post('/api/auth/logout', undefined, { origin: 'https://untrusted.example' }), 403);
  expectStatus(await client.get('/api/auth/me'), 200);
  const response = await client.get('/api/public/studio-marina');
  const profile = expectStatus(response, 200).profile;
  for (const key of ['email', 'password', 'schedule']) assert.equal(key in profile, false);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('validação rejeita payloads malformados sem gravar serviços nem agendamentos', async (t) => {
  const { client, db, service, professional } = await fixture(t);
  for (const changes of [{ price: -1 }, { price: 1.001 }, { duration: 0 }, { duration: 481 }, { color: 'unknown' }])
    expectStatus(await client.post('/api/services', { ...service, ...changes }), 422);
  for (const changes of [{ email: 'not-email' }, { name: ' ' }, { service_ids: [] }, { service_ids: [999999] }, { notes: 'x'.repeat(501) }])
    expectStatus(await client.post(BOOK, booking(service, changes)), 422);
  expectStatus(await client.put('/api/profile', { ...professional, photo: 'javascript:alert(1)' }), 422);
  expectStatus(await client.put('/api/schedule', { days: professional.schedule.slice(0, 6) }), 422);
  expectStatus(await client.get('/api/public/studio-marina/slots?day=2026-10-05&service_ids=1,invalid'), 422);
  expectStatus(await client.get('/api/public/studio-marina/slots?day=bad-date&service_ids=1'), 422);
  expectStatus(await client.post('/api/blocks', { start: '2026-10-05T11:00', end: '2026-10-05T10:00', reason: 'Inválido' }), 422);
  assert.equal(await count(db, 'services'), 1);
  assert.equal(await count(db, 'appointments'), 0);
});

test('health, readiness e 404 JSON; SPA servida quando há build do frontend', async (t) => {
  const { client } = await application(t);
  assert.equal(expectStatus(await client.get('/api/health'), 200).status, 'ok');
  assert.equal(expectStatus(await client.get('/api/ready'), 200).status, 'ready');
  const missing = await client.get('/api/does-not-exist');
  expectStatus(missing, 404);
  assert.match(missing.headers.get('content-type'), /application\/json/);
  assert.equal(typeof missing.data.detail, 'string');
  if (existsSync(fileURLToPath(new URL('../../frontend/dist/index.html', import.meta.url)))) {
    const spa = await client.get('/profissional/agenda');
    expectStatus(spa, 200);
    assert.match(spa.headers.get('content-type'), /text\/html/);
  }
});
