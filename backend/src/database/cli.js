/** CLI de banco: `node src/database/cli.js migrate|status` (usa DATABASE_URL). */
import { getConfig } from '../config/env.js';
import { createDatabase } from './index.js';
import { migrate, migrationStatus } from './migrate.js';

const command = process.argv[2];
if (!['migrate', 'status'].includes(command)) {
  console.error('Uso: node src/database/cli.js <migrate|status>');
  process.exit(2);
}
const config = getConfig();
const db = await createDatabase({ url: config.databaseUrl, ssl: config.databaseSsl, max: 2 });
try {
  if (command === 'migrate') {
    const ran = await migrate(db, { log: (m) => console.log(m) });
    console.log(ran.length ? `${ran.length} migração(ões) aplicada(s).` : 'Banco já está atualizado.');
  } else {
    for (const m of await migrationStatus(db)) console.log(`${m.applied ? '[x]' : '[ ]'} ${m.name}`);
  }
} catch (error) {
  console.error(`Falha: ${error.message}`);
  process.exitCode = 1;
} finally {
  await db.close();
}
