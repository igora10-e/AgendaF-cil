/**
 * Importa o banco SQLite legado do AgendaFácil para o PostgreSQL (operação NÃO destrutiva).
 *
 *   npm run db:import-sqlite -- --from ./data/agenda.sqlite3
 *
 * - Lê o SQLite somente leitura; grava tudo em UMA transação (qualquer divergência desfaz tudo).
 * - Recusa importar se o destino já tem usuários/prestadores.
 * - Preserva ids de prestadores (providers.id = professionals.id), clientes, serviços, agendamentos,
 *   bloqueios e notificações; usuários recebem ids novos (legacy_*_id guarda a origem).
 * - Preserva hashes bcrypt ($2a/$2b/$2y); o login os aceita e migra para scrypt no primeiro acesso.
 * - Sessões e tokens de recuperação NÃO são migrados (usuários entram novamente).
 */
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { fold } from '../utils/text.js';

const bcryptLike = (hash) => /^\$2[aby]\$/.test(hash ?? '');
const when = (value) => (value ? new Date(value) : new Date());

export async function importSqlite(db, sqlitePath, { log = () => {} } = {}) {
  const source = new DatabaseSync(sqlitePath, { readOnly: true });
  const all = (sql) => source.prepare(sql).all();
  const has = (table) => Boolean(source.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
  try {
    const professionals = has('professionals') ? all('SELECT * FROM professionals ORDER BY id') : [];
    const accounts = has('client_accounts') ? all('SELECT * FROM client_accounts ORDER BY id') : [];
    const clients = has('clients') ? all('SELECT * FROM clients ORDER BY id') : [];
    const services = has('services') ? all('SELECT * FROM services ORDER BY id') : [];
    const appointments = has('appointments') ? all('SELECT * FROM appointments ORDER BY id') : [];
    const blocks = has('blocks') ? all('SELECT * FROM blocks ORDER BY id') : [];
    const notifications = has('notifications') ? all('SELECT * FROM notifications ORDER BY id') : [];

    return await db.tx(async (t) => {
      const existing = await t.one('SELECT (SELECT count(*) FROM users)::int AS users, (SELECT count(*) FROM providers)::int AS providers');
      if (existing.users || existing.providers)
        throw new Error('Importação recusada: o PostgreSQL de destino já contém usuários ou prestadores (a importação nunca sobrescreve dados).');

      const report = { merged: [], withoutUsableHash: [], counts: {} };
      const emailToUser = new Map();
      const professionalUser = new Map();
      const accountUser = new Map();
      const hashByUser = new Map();

      const insertUser = async (row, legacyColumn) => {
        const email = String(row.email).trim().toLowerCase();
        const usable = bcryptLike(row.password);
        const user = await t.one(
          `INSERT INTO users(name, email, phone, password_hash, password_algo, password_changed_at, ${legacyColumn}, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,now(),$6,now(),now()) RETURNING id`,
          [row.name, email, row.phone, usable ? row.password : null, usable ? 'bcrypt' : null, row.id],
        );
        if (!usable) report.withoutUsableHash.push(email);
        emailToUser.set(email, user.id);
        hashByUser.set(user.id, usable ? row.password : null);
        await t.query("INSERT INTO user_roles(user_id, role) VALUES ($1,'client') ON CONFLICT DO NOTHING", [user.id]);
        return user.id;
      };

      for (const p of professionals) {
        if (emailToUser.has(String(p.email).trim().toLowerCase())) throw new Error(`E-mail duplicado (sem diferenciar maiúsculas) entre profissionais: ${p.email}`);
        const id = await insertUser(p, 'legacy_professional_id');
        professionalUser.set(p.id, id);
        await t.query("INSERT INTO user_roles(user_id, role) VALUES ($1,'professional') ON CONFLICT DO NOTHING", [id]);
      }
      for (const a of accounts) {
        const email = String(a.email).trim().toLowerCase();
        const merged = emailToUser.get(email);
        if (merged) {
          // Mesmo e-mail como profissional e cliente: uma única conta (relatado; senha do profissional prevalece).
          await t.query('UPDATE users SET legacy_client_account_id=$2 WHERE id=$1', [merged, a.id]);
          accountUser.set(a.id, merged);
          report.merged.push({ email, sameHash: hashByUser.get(merged) === a.password });
        } else accountUser.set(a.id, await insertUser(a, 'legacy_client_account_id'));
      }

      const agendaOf = new Map();
      for (const p of professionals) {
        const userId = professionalUser.get(p.id);
        const providerServices = services.filter((s) => s.professional_id === p.id && s.active);
        await t.query(
          `INSERT INTO providers(id, kind, owner_user_id, slug, display_name, bio, photo, public_phone, show_phone, category, city,
             auto_approve, search_text, legacy_professional_id, created_at, updated_at)
           VALUES ($1,'individual',$2,$3,$4,$5,$6,$7,true,$8,$9,$10,$11,$1,now(),now())`,
          [p.id, userId, p.slug, p.business, p.bio ?? '', p.photo ?? '', p.phone, p.category ?? 'Beleza e cuidados', p.city ?? '', Boolean(p.auto_approve),
            fold([p.business, p.bio, p.category, p.city, ...providerServices.flatMap((s) => [s.name, s.description])].join(' '))],
        );
        await t.query("INSERT INTO provider_members(provider_id, user_id, role, permissions) VALUES ($1,$2,'owner','{services,agenda,requests,proposals,team,finance,appointments}')", [p.id, userId]);
        const agenda = await t.one('INSERT INTO agendas(provider_id, name, schedule) VALUES ($1,$2,$3) RETURNING id', [p.id, p.business, p.schedule]);
        agendaOf.set(p.id, agenda.id);
      }
      for (const c of clients)
        await t.query('INSERT INTO provider_clients(id, provider_id, name, email, phone, history_token) VALUES ($1,$2,$3,$4,$5,$6)', [c.id, c.professional_id, c.name, c.email, c.phone, c.history_token]);
      for (const s of services)
        await t.query(
          `INSERT INTO services(id, provider_id, name, description, price_type, price_cents, duration_minutes, active, color, search_text)
           VALUES ($1,$2,$3,$4,'fixed',$5,$6,$7,$8,$9)`,
          [s.id, s.professional_id, s.name, s.description, s.price, s.duration, Boolean(s.active), s.color, fold(`${s.name} ${s.description}`)],
        );
      for (const a of appointments)
        await t.query(
          `INSERT INTO appointments(id, provider_id, agenda_id, client_id, customer_user_id, starts_at, ends_at, services, total_cents, status,
             token, notes, source, reminded_at, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'online',$13,$14,$14)`,
          [a.id, a.professional_id, agendaOf.get(a.professional_id), a.client_id, a.account_id ? (accountUser.get(a.account_id) ?? null) : null,
            new Date(a.start), new Date(a.end), a.services, a.total, a.status, a.token, a.notes ?? '', a.reminded ? when(a.created) : null, when(a.created)],
        );
      for (const b of blocks)
        await t.query('INSERT INTO agenda_blocks(id, agenda_id, starts_at, ends_at, reason) VALUES ($1,$2,$3,$4,$5)', [b.id, agendaOf.get(b.professional_id), new Date(b.start), new Date(b.end), b.reason]);
      for (const n of notifications)
        await t.query(
          `INSERT INTO outbox(id, kind, recipient, subject, body, provider_id, status, attempts, last_error, next_attempt_at, created_at)
           VALUES ($1,'email',$2,$3,$4,$5,$6,$7,$8,$9,$9)`,
          [n.id, n.recipient, n.subject, n.body, n.professional_id, ['queued', 'sent', 'failed', 'local'].includes(n.status) ? n.status : 'failed', n.attempts, n.error ?? '', when(n.created)],
        );
      // Sequências continuam após o maior id importado.
      for (const table of ['providers', 'provider_clients', 'services', 'appointments', 'agenda_blocks', 'outbox'])
        await t.query(`SELECT setval(pg_get_serial_sequence('${table}','id'), GREATEST((SELECT COALESCE(max(id),0) FROM ${table}), 1), (SELECT max(id) IS NOT NULL FROM ${table}))`);

      // ===== Validação (qualquer divergência cancela a transação inteira) =====
      const expected = {
        users: professionals.length + accounts.length - report.merged.length,
        providers: professionals.length,
        provider_clients: clients.length,
        services: services.length,
        appointments: appointments.length,
        agenda_blocks: blocks.length,
        outbox: notifications.length,
      };
      for (const [table, count] of Object.entries(expected)) {
        const actual = (await t.one(`SELECT count(*)::int AS n FROM ${table}`)).n;
        report.counts[table] = { source: count, target: actual };
        if (actual !== count) throw new Error(`Divergência em ${table}: origem ${count}, destino ${actual}.`);
      }
      const totals = await t.one('SELECT COALESCE(sum(total_cents),0)::bigint AS sum FROM appointments');
      const sourceTotal = appointments.reduce((sum, a) => sum + a.total, 0);
      if (Number(totals.sum) !== sourceTotal) throw new Error(`Divergência na soma de totais: origem ${sourceTotal}, destino ${totals.sum}.`);
      for (const p of professionals) {
        const row = await t.one('SELECT u.password_hash FROM providers pr JOIN users u ON u.id=pr.owner_user_id WHERE pr.id=$1', [p.id]);
        if (bcryptLike(p.password) && row.password_hash !== p.password) throw new Error(`Hash divergente para o profissional ${p.id}.`);
      }
      report.sampleIds = { providers: professionals.slice(0, 3).map((p) => p.id), appointments: appointments.slice(0, 3).map((a) => a.id) };
      log(`Importação validada: ${JSON.stringify(expected)}`);
      return report;
    });
  } finally {
    source.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { getConfig } = await import('./../config/env.js');
  const { createDatabase } = await import('./index.js');
  const { migrate } = await import('./migrate.js');
  const from = process.argv[process.argv.indexOf('--from') + 1];
  if (!from || from.startsWith('--')) {
    console.error('Uso: npm run db:import-sqlite -- --from caminho/agenda.sqlite3');
    process.exit(2);
  }
  const config = getConfig();
  const db = await createDatabase({ url: config.databaseUrl, ssl: config.databaseSsl, max: 2 });
  try {
    await migrate(db, { log: console.log });
    const report = await importSqlite(db, from, { log: console.log });
    console.log(JSON.stringify(report, null, 2));
    console.log('OK: importação concluída e validada.');
  } catch (error) {
    console.error(`FALHA (nenhum dado foi gravado): ${error.message}`);
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}
