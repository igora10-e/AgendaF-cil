/**
 * Camada de acesso ao PostgreSQL.
 * - Produção/desenvolvimento: driver `pg` (Pool).
 * - Testes sem servidor: PGlite (PostgreSQL real compilado para WASM, em memória).
 * Ambos expõem a mesma interface: query/one/many/exec/tx/close.
 */
import pg from 'pg';

// bigint (int8) -> number. Os identificadores do sistema cabem em inteiros seguros.
pg.types.setTypeParser(20, (value) => Number(value));

function wrap(runner, exec) {
  return {
    exec,
    query: (sql, params = []) => runner(sql, params),
    async one(sql, params = []) {
      const result = await runner(sql, params);
      return result.rows[0] ?? null;
    },
    async many(sql, params = []) {
      return (await runner(sql, params)).rows;
    },
  };
}

function pgDriver({ url, max = 10, ssl = false, schema, statementTimeoutMs = 30_000 }) {
  const pool = new pg.Pool({
    connectionString: url,
    max,
    ssl: ssl ? { rejectUnauthorized: true } : undefined,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: statementTimeoutMs,
    ...(schema ? { options: `-c search_path=${schema},public` } : {}),
  });
  pool.on('error', () => {});
  const run = async (sql, params) => {
    const result = await pool.query(sql, params);
    return { rows: result.rows, rowCount: result.rowCount ?? 0 };
  };
  return {
    driver: 'pg',
    runner: run,
    exec: async (sql) => {
      await pool.query(sql);
    },
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const scoped = wrap(async (sql, params) => {
          const result = await client.query(sql, params);
          return { rows: result.rows, rowCount: result.rowCount ?? 0 };
        }, async (sql) => {
          await client.query(sql);
        });
        const result = await fn(scoped);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // preserva o erro original
        }
        throw error;
      } finally {
        client.release();
      }
    },
    ping: () => pool.query('SELECT 1'),
    close: () => pool.end(),
    pool,
  };
}

async function pgliteDriver({ dataDir } = {}) {
  const { PGlite } = await import('@electric-sql/pglite');
  const { btree_gist } = await import('@electric-sql/pglite/contrib/btree_gist');
  const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm');
  const lite = new PGlite({ dataDir, extensions: { btree_gist, pg_trgm } });
  await lite.waitReady;
  const run = async (sql, params) => {
    const result = await lite.query(sql, params);
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
  };
  return {
    driver: 'pglite',
    runner: run,
    exec: async (sql) => {
      await lite.exec(sql);
    },
    async tx(fn) {
      return lite.transaction(async (t) =>
        fn(
          wrap(async (sql, params) => {
            const result = await t.query(sql, params);
            return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
          }, async (sql) => {
            await t.exec(sql);
          }),
        ),
      );
    },
    ping: () => lite.query('SELECT 1'),
    close: () => lite.close(),
  };
}

/** Cria o banco. `driver: 'pglite'` apenas para testes/desenvolvimento sem servidor. */
export async function createDatabase(options = {}) {
  const base =
    options.driver === 'pglite' ? await pgliteDriver(options) : pgDriver(options);
  return { ...wrap(base.runner, base.exec), ...base };
}

export const isUniqueViolation = (error, constraint) =>
  error?.code === '23505' && (!constraint || String(error.constraint || '').includes(constraint));
export const isExclusionViolation = (error) => error?.code === '23P01';
export const isForeignKeyViolation = (error) => error?.code === '23503';

