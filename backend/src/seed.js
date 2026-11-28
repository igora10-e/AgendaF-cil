/**
 * Dados de DESENVOLVIMENTO (não rode em produção; o script recusa). Idempotente: não duplica.
 *   npm run seed      -> usuários dev com senha "Dev@12345"
 */
import { getConfig } from './config/env.js';
import { addDays, dayKey } from './config/time.js';
import { createDatabase } from './database/index.js';
import { migrate } from './database/migrate.js';
import { createAppointment, defaultAgenda } from './services/bookingService.js';
import { createProvider } from './services/providerService.js';
import { hashPassword } from './utils/password.js';

export const SEED_PASSWORD = 'Dev@12345';

export async function seed(db, config) {
  const ctx = { db, config, now: () => new Date() };
  const { hash, algo } = await hashPassword(SEED_PASSWORD, config);
  const created = [];
  const user = async (t, name, email, phone) => {
    const found = await t.one('SELECT * FROM users WHERE lower(email)=$1', [email]);
    if (found) return found;
    const row = await t.one(
      'INSERT INTO users(name,email,phone,password_hash,password_algo,email_verified_at,password_changed_at) VALUES ($1,$2,$3,$4,$5,now(),now()) RETURNING *',
      [name, email, phone, hash, algo],
    );
    await t.query("INSERT INTO user_roles(user_id, role) VALUES ($1,'client')", [row.id]);
    created.push(email);
    return row;
  };
  await db.tx(async (t) => {
    const people = [
      ['Marina Almeida', 'marina@example.com', '11987654321', 'studio-marina', 'Studio Marina', 'Estética', 'São Paulo', [['Limpeza de pele', 'Higienização facial completa', 60, 12000], ['Massagem relaxante', 'Massagem corporal', 45, 9000]]],
      ['Caio Moreira', 'caio@example.com', '11987770000', 'caio-barbearia', 'Caio Barbearia', 'Barbearia', 'Campinas', [['Corte masculino', 'Corte e acabamento', 45, 7500], ['Barba', 'Barba com toalha quente', 30, 5000]]],
    ];
    for (const [name, email, phone, slug, business, category, city, services] of people) {
      const owner = await user(t, name, email, phone);
      if (await t.one('SELECT 1 FROM providers WHERE slug=$1', [slug])) continue;
      const provider = await createProvider(t, ctx, owner, { kind: 'individual', slug, displayName: business, category, city, publicPhone: phone });
      await t.query('UPDATE providers SET show_phone=true WHERE id=$1', [provider.id]);
      for (const [serviceName, description, duration, cents] of services)
        await t.query('INSERT INTO services(provider_id,name,description,duration_minutes,price_cents) VALUES ($1,$2,$3,$4,$5)', [provider.id, serviceName, description, duration, cents]);
      created.push(`provider:${slug}`);
    }
    const ana = await user(t, 'Ana Carolina', 'ana@example.com', '11999998888');
    const marina = await t.one("SELECT * FROM providers WHERE slug='studio-marina'");
    if (!(await t.one('SELECT 1 FROM appointments WHERE provider_id=$1', [marina.id]))) {
      const service = await t.one('SELECT id FROM services WHERE provider_id=$1 ORDER BY id LIMIT 1', [marina.id]);
      const agenda = await defaultAgenda(t, marina.id);
      // próximo dia útil (segunda a sexta), às 10:00 (horário de Brasília)
      let day = addDays(dayKey(new Date()), 2);
      while ([0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay())) day = addDays(day, 1);
      await createAppointment(t, ctx, { provider: marina, agendaId: agenda.id, contact: { name: ana.name, email: ana.email, phone: ana.phone }, serviceIds: [service.id], start: `${day}T10:00:00-03:00`, customerUserId: ana.id });
      created.push('appointment');
    }
  });
  return created;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replaceAll('\\', '/')}`).href) {
  const config = getConfig();
  if (config.production) {
    console.error('Recusado: o seed é apenas para desenvolvimento.');
    process.exit(1);
  }
  const db = await createDatabase({ url: config.databaseUrl, ssl: config.databaseSsl, max: 2 });
  try {
    await migrate(db);
    console.log('Criado:', await seed(db, config), `\nSenha dos usuários de desenvolvimento: ${SEED_PASSWORD}`);
  } finally {
    await db.close();
  }
}
