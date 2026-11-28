import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import bcrypt from 'bcryptjs';
import { importSqlite } from '../src/database/importSqlite.js';
import { application, expectStatus } from './helpers.js';

const LEGACY_SCHEMA = `
  CREATE TABLE professionals (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
    phone TEXT NOT NULL, slug TEXT UNIQUE NOT NULL, business TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', photo TEXT NOT NULL DEFAULT '',
    auto_approve INTEGER NOT NULL DEFAULT 1, schedule TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Beleza e cuidados', city TEXT NOT NULL DEFAULT '');
  CREATE TABLE sessions (token TEXT PRIMARY KEY, professional_id INTEGER, expires TEXT NOT NULL);
  CREATE TABLE client_accounts (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, phone TEXT UNIQUE NOT NULL, password TEXT NOT NULL);
  CREATE TABLE services (id INTEGER PRIMARY KEY, professional_id INTEGER NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL,
    duration INTEGER NOT NULL, price INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1, color TEXT NOT NULL DEFAULT 'sage');
  CREATE TABLE clients (id INTEGER PRIMARY KEY, professional_id INTEGER NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL,
    history_token TEXT NOT NULL UNIQUE, UNIQUE(professional_id,email), UNIQUE(professional_id,phone));
  CREATE TABLE appointments (id INTEGER PRIMARY KEY, professional_id INTEGER NOT NULL, client_id INTEGER NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
    services TEXT NOT NULL, total INTEGER NOT NULL, status TEXT NOT NULL, token TEXT NOT NULL UNIQUE, notes TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL, reminded INTEGER NOT NULL DEFAULT 0, account_id INTEGER);
  CREATE TABLE blocks (id INTEGER PRIMARY KEY, professional_id INTEGER NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, reason TEXT NOT NULL);
  CREATE TABLE notifications (id INTEGER PRIMARY KEY, professional_id INTEGER NOT NULL, recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued', created TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '');
`;
const SCHEDULE = JSON.stringify(Array.from({ length: 7 }, (_, i) => ({ enabled: i < 6, start: '09:00', end: '18:00', has_break: true, break_start: '12:00', break_end: '13:00' })));
const SNAPSHOT = JSON.stringify([{ id: 7, name: 'Consulta', duration: 60, price: 100, color: 'sage' }]);

async function legacyDatabase(directory, { overlap = false } = {}) {
  const file = join(directory, 'legacy.sqlite3');
  const db = new DatabaseSync(file);
  db.exec(LEGACY_SCHEMA);
  const h1 = await bcrypt.hash('Agenda@123', 4);
  const h2 = await bcrypt.hash('Cliente@123', 4);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  run('INSERT INTO professionals VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', 5, 'Marina Almeida', 'marina@example.com', h1, '11987654321', 'studio-marina', 'Studio Marina', 'Bio', '', 1, SCHEDULE, 'Estética', 'São Paulo');
  run('INSERT INTO professionals VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', 9, 'Caio Moreira', 'caio@example.com', h1, '11987770000', 'caio-barbearia', 'Caio Barbearia', '', '', 0, SCHEDULE, 'Barbearia', 'Campinas');
  run('INSERT INTO client_accounts VALUES (?,?,?,?,?)', 3, 'Ana Carolina', 'ana@example.com', '11999998888', h2);
  run('INSERT INTO client_accounts VALUES (?,?,?,?,?)', 4, 'Marina Almeida', 'MARINA@example.com', '11987654321', h1);
  run('INSERT INTO services VALUES (?,?,?,?,?,?,?,?)', 7, 5, 'Consulta', 'Atendimento inicial', 60, 10000, 1, 'sage');
  run('INSERT INTO services VALUES (?,?,?,?,?,?,?,?)', 8, 9, 'Corte', 'Corte masculino', 45, 7500, 1, 'blue');
  run('INSERT INTO clients VALUES (?,?,?,?,?,?)', 11, 5, 'Ana Carolina', 'ana@example.com', '11999998888', 'hist-token-ana');
  run('INSERT INTO appointments VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', 21, 5, 11, '2026-10-06T10:00:00-03:00', '2026-10-06T11:00:00-03:00', SNAPSHOT, 10000, 'completed', 'tok-21', '', '2026-10-01T09:00:00-03:00', 1, 3);
  run('INSERT INTO appointments VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', 22, 5, 11, overlap ? '2026-10-06T10:30:00-03:00' : '2026-10-06T14:00:00-03:00', overlap ? '2026-10-06T11:30:00-03:00' : '2026-10-06T15:00:00-03:00', SNAPSHOT, 10000, 'confirmed', 'tok-22', 'obs', '2026-10-01T09:05:00-03:00', 0, null);
  run('INSERT INTO blocks VALUES (?,?,?,?,?)', 31, 5, '2026-10-07T09:00:00-03:00', '2026-10-07T10:00:00-03:00', 'Descanso');
  run('INSERT INTO notifications VALUES (?,?,?,?,?,?,?,?,?)', 41, 5, 'ana@example.com', 'Confirmado', 'Corpo', 'local', '2026-10-01T09:00:00-03:00', 1, '');
  db.close();
  return file;
}

test('importação SQLite -> PostgreSQL preserva ids, hashes e relacionamentos e valida contagens', async (t) => {
  const s = await application(t);
  const directory = await mkdtemp(join(tmpdir(), 'agenda-legacy-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = await legacyDatabase(directory);
  const report = await importSqlite(s.db, file);

  assert.deepEqual(report.counts.providers, { source: 2, target: 2 });
  assert.deepEqual(report.counts.users, { source: 3, target: 3 }, '2 profissionais + 2 contas - 1 e-mail em comum');
  assert.equal(report.merged.length, 1);
  assert.equal(report.merged[0].sameHash, true);
  assert.deepEqual((await s.db.many('SELECT id FROM providers ORDER BY id')).map((r) => r.id), [5, 9]);
  assert.deepEqual((await s.db.many('SELECT id FROM appointments ORDER BY id')).map((r) => r.id), [21, 22]);
  const a21 = await s.db.one('SELECT a.*, u.email AS customer FROM appointments a JOIN users u ON u.id=a.customer_user_id WHERE a.id=21');
  assert.equal(a21.customer, 'ana@example.com');
  assert.equal(a21.total_cents, 10000);
  assert.equal(new Date(a21.starts_at).toISOString(), '2026-10-06T13:00:00.000Z');
  assert.equal((await s.db.one('SELECT customer_user_id FROM appointments WHERE id=22')).customer_user_id, null);
  const hash = (await s.db.one("SELECT password_hash, password_algo FROM users WHERE email='caio@example.com'"));
  assert.equal(hash.password_algo, 'bcrypt');
  assert.match(hash.password_hash, /^\$2/);
  // novos registros continuam após o maior id importado
  const next = await s.db.one("INSERT INTO services(provider_id,name,duration_minutes,price_cents) VALUES (5,'Novo',30,100) RETURNING id");
  assert.equal(next.id, 9);

  // API legada funciona com os dados migrados: login com o hash bcrypt original
  const c = s.newClient();
  const me = expectStatus(await c.post('/api/auth/login', { email: 'marina@example.com', password: 'Agenda@123' }), 200);
  assert.equal(me.id, 5);
  assert.equal(me.business, 'Studio Marina');
  assert.equal((await s.db.one("SELECT password_algo FROM users WHERE email='marina@example.com'")).password_algo, 'scrypt', 'hash migrado no 1º login');
  assert.equal(expectStatus(await c.get('/api/appointments'), 200).length, 2);
  assert.equal(expectStatus(await c.get('/api/clients'), 200)[0].spent, 100);
  assert.equal(expectStatus(await c.get('/api/blocks'), 200).length, 1);
  assert.equal(expectStatus(await s.newClient().get('/api/history/hist-token-ana'), 200).appointments.length, 1);
  const cliente = s.newClient();
  expectStatus(await cliente.post('/api/client/auth/login', { email: 'ana@example.com', password: 'Cliente@123' }), 200);
  assert.equal(expectStatus(await cliente.get('/api/client/bookings'), 200).length, 1);
  assert.equal(expectStatus(await s.newClient().get('/api/public/caio-barbearia'), 200).profile.auto_approve, false);
});

test('importação recusa destino não vazio e é atômica (falha não deixa dados parciais)', async (t) => {
  const s = await application(t);
  const directory = await mkdtemp(join(tmpdir(), 'agenda-legacy-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bad = await legacyDatabase(directory, { overlap: true });
  await assert.rejects(importSqlite(s.db, bad), (e) => e.code === '23P01');
  assert.equal((await s.db.one('SELECT count(*)::int n FROM users')).n, 0);
  assert.equal((await s.db.one('SELECT count(*)::int n FROM providers')).n, 0);

  const directory2 = await mkdtemp(join(tmpdir(), 'agenda-legacy-'));
  t.after(() => rm(directory2, { recursive: true, force: true }));
  const good = await legacyDatabase(directory2);
  await importSqlite(s.db, good);
  await assert.rejects(importSqlite(s.db, good), /recusada/);
  assert.equal((await s.db.one('SELECT count(*)::int n FROM providers')).n, 2);
});
