/** Servidor exclusivo de QA. Dados efêmeros PGlite; não lê DATABASE_URL nem usa o banco local. */
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createDatabase } from '../src/database/index.js';
import { migrate } from '../src/database/migrate.js';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';

if (!process.argv.includes('--ephemeral'))
  throw new Error('Use --ephemeral para confirmar que este é o servidor isolado de QA.');
const directory = await mkdtemp(join(tmpdir(), 'agenda-preview-'));
const db = await createDatabase({ driver: 'pglite' });
await migrate(db);
const config = loadConfig({
  ENVIRONMENT: 'test',
  LOG_LEVEL: 'silent',
  SCRYPT_COST: '10',
  PUBLIC_URL: 'http://127.0.0.1:3001',
  CORS_ORIGINS: 'http://127.0.0.1:3001,http://localhost:3001',
  STORAGE_DIR: directory,
});
const app = await createApp({ db, config, mailer: null, startWorker: false, rateLimits: false });
const server = createServer((req, res) => {
  res.setHeader('X-Agenda-QA', 'ephemeral');
  app(req, res);
}).listen(8002, '127.0.0.1');
await once(server, 'listening');

function browserClient() {
  const cookies = new Map();
  return async (path, body) => {
    const response = await fetch(`http://127.0.0.1:8002/api/v1${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json',
        Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        ...(cookies.has('agenda_csrf') ? { 'X-CSRF-Token': cookies.get('agenda_csrf') } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    for (const value of response.headers.getSetCookie()) {
      const pair = value.split(';')[0];
      const i = pair.indexOf('=');
      cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const result = await response.json();
    if (!response.ok) throw new Error(`QA setup ${path}: ${result.error?.code}`);
    return result.data;
  };
}
const customer = browserClient();
const professional = browserClient();
// Credenciais exclusivas de teste, válidas apenas neste processo e banco em memória.
for (const [client, name, email, phone] of [
  [customer, 'Ana Lima', 'cliente@agendafacil.test', '11999998888'],
  [professional, 'Marina Souza', 'profissional@agendafacil.test', '11977776666'],
]) {
  await client('/auth/register', {
    name,
    email,
    phone,
    password: 'AgendaTeste2026!',
    acceptTerms: true,
  });
  await client('/auth/login', { email, password: 'AgendaTeste2026!' });
}
const provider = await professional('/providers', {
  kind: 'individual',
  slug: 'marina-servicos',
  displayName: 'Marina Serviços',
  headline: 'Reformas e reparos com atenção aos detalhes',
  bio: 'Perfil exclusivo do ambiente isolado de testes. Instalações e manutenção residencial.',
  city: 'São Paulo',
  state: 'SP',
  categoryId: 1,
  specialties: ['Instalações', 'Manutenção'],
  experienceYears: 8,
});
await professional(`/providers/${provider.id}/services`, {
  name: 'Instalações e pequenos reparos',
  description: 'Visita técnica e execução do serviço conforme proposta.',
  categoryId: 1,
  priceType: 'quote',
  durationMinutes: 60,
  modalities: ['home'],
  active: true,
});
const request = await customer('/requests', {
  title: 'Instalar luminárias na sala',
  description: 'Preciso instalar três luminárias no teto e conferir a fiação existente.',
  categoryId: 1,
  city: 'São Paulo',
  state: 'SP',
  modality: 'home',
});
await professional(`/requests/${request.id}/proposals`, {
  providerId: provider.id,
  priceCents: 45000,
  executionDays: 2,
  conditions: 'Materiais por conta do cliente. Horário a combinar.',
});
const user = await professional('/auth/me');
await db.query("INSERT INTO user_roles(user_id, role) VALUES ($1,'admin')", [user.id]);
process.stdout.write('API isolada de QA pronta em http://127.0.0.1:8002 (PGlite em memória).\n');
async function close() {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await app.locals.close();
  await db.close();
  await rm(directory, { recursive: true, force: true });
  process.exit(0);
}
process.on('SIGINT', close);
process.on('SIGTERM', close);
