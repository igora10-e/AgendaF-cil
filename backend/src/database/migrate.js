/** Executor de migrações versionadas (arquivos SQL em src/database/migrations). */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

export async function listMigrations() {
  const files = (await readdir(directory)).filter((name) => /^\d{3}_.+\.sql$/.test(name)).sort();
  return Promise.all(
    files.map(async (name) => {
      const sql = await readFile(join(directory, name), 'utf8');
      return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
    }),
  );
}

export async function migrate(db, { log = () => {} } = {}) {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const applied = new Map(
    (await db.many('SELECT name, checksum FROM schema_migrations')).map((r) => [r.name, r.checksum]),
  );
  const ran = [];
  for (const migration of await listMigrations()) {
    if (applied.has(migration.name)) {
      if (applied.get(migration.name) !== migration.checksum)
        throw new Error(`Migração ${migration.name} foi alterada após ser aplicada.`);
      continue;
    }
    // Cada migração roda em uma única transação (DDL transacional do PostgreSQL).
    await db.tx(async (t) => {
      await t.query('SELECT pg_advisory_xact_lock(7140231)');
      await t.exec(migration.sql);
      await t.query('INSERT INTO schema_migrations(name, checksum) VALUES ($1,$2)', [
        migration.name,
        migration.checksum,
      ]);
    });
    log(`Migração aplicada: ${migration.name}`);
    ran.push(migration.name);
  }
  return ran;
}

export async function migrationStatus(db) {
  const exists = await db.one(`SELECT to_regclass('schema_migrations') AS t`);
  const applied = new Set(
    exists?.t ? (await db.many('SELECT name FROM schema_migrations')).map((r) => r.name) : [],
  );
  return (await listMigrations()).map((m) => ({ name: m.name, applied: applied.has(m.name) }));
}

