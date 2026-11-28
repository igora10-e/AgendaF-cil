/** Lê as últimas mensagens da caixa de saída (outbox) do PostgreSQL. Uso: npm run outbox */
import { getConfig } from './config/env.js';
import { createDatabase } from './database/index.js';

const config = getConfig();
const db = await createDatabase({ url: config.databaseUrl, ssl: config.databaseSsl, max: 1 });
try {
  for (const n of await db.many('SELECT recipient, subject, body, status FROM outbox ORDER BY id DESC LIMIT 20')) {
    console.log(`\nPara: ${n.recipient}\nAssunto: ${n.subject}\nEstado: ${n.status}\n\n${n.body}\n`);
  }
} finally {
  await db.close();
}
