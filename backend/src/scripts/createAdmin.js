/**
 * Cria ou promove um administrador.
 *   $env:ADMIN_PASSWORD='...'; npm run admin:create -- --email admin@exemplo.com --name "Admin"
 * Sem ADMIN_PASSWORD, a senha é solicitada no terminal (entrada oculta). Nada sensível é impresso.
 */
import { createInterface } from 'node:readline';
import { getConfig } from '../config/env.js';
import { createDatabase } from '../database/index.js';
import { hashPassword } from '../utils/password.js';

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index > -1 ? process.argv[index + 1] : undefined;
}

function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (text) => {
      if (text.includes(question)) process.stdout.write(question);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

const email = arg('email')?.trim().toLowerCase();
const name = arg('name')?.trim() || 'Administrador';
if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('Informe --email válido.');
  process.exit(2);
}
const config = getConfig();
const db = await createDatabase({ url: config.databaseUrl, ssl: config.databaseSsl, max: 2 });
try {
  let user = await db.one('SELECT id, password_hash FROM users WHERE lower(email)=$1', [email]);
  if (!user) {
    const password = process.env.ADMIN_PASSWORD ?? (await promptHidden('Senha do administrador (mín. 12 caracteres): '));
    if (password.length < 12 || password.length > 128) throw new Error('A senha deve ter de 12 a 128 caracteres.');
    const { hash, algo } = await hashPassword(password, config);
    user = await db.one(
      `INSERT INTO users(name, email, password_hash, password_algo, password_changed_at, email_verified_at)
       VALUES ($1,$2,$3,$4,now(),now()) RETURNING id`,
      [name, email, hash, algo],
    );
    await db.query("INSERT INTO user_roles(user_id, role) VALUES ($1,'client') ON CONFLICT DO NOTHING", [user.id]);
  }
  await db.query("INSERT INTO user_roles(user_id, role) VALUES ($1,'admin') ON CONFLICT DO NOTHING", [user.id]);
  await db.query(
    `INSERT INTO audit_logs(actor_user_id, category, action, entity_type, entity_id, metadata)
     VALUES (NULL,'admin','user.admin_granted','user',$1,'{"via":"cli"}')`,
    [String(user.id)],
  );
  console.log(`Administrador pronto: ${email} (id ${user.id}).`);
} catch (error) {
  console.error(`Falha: ${error.message}`);
  process.exitCode = 1;
} finally {
  await db.close();
}
