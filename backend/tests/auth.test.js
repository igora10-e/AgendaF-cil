import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { createGoogleVerifier } from '../src/utils/google.js';
import { hashPassword, verifyPassword } from '../src/utils/password.js';
import { application, errorCode, expectStatus, ok, signUp, userData } from './helpers.js';

test('cadastro, e-mail de verificação e login', async (t) => {
  const s = await application(t);
  const data = userData();
  const res = await s.client.post('/api/v1/auth/register', data);
  assert.equal(res.status, 202);
  const mail = await s.lastMail(data.email);
  assert.match(mail.subject, /Confirme/);
  assert.equal(expectStatus(await s.client.post('/api/v1/auth/email/verify', { token: mail.token }), 200).data.ok, true);
  assert.equal(errorCode(await s.client.post('/api/v1/auth/email/verify', { token: mail.token }), 400), 'INVALID_TOKEN');
  const login = await s.client.post('/api/v1/auth/login', { email: data.email.toUpperCase(), password: data.password });
  const body = ok(login);
  assert.equal(body.user.emailVerified, true);
  assert.deepEqual(body.user.roles, ['client']);
  assert.equal(body.token, undefined, 'token só no corpo para mobile');
  const [sessionCookie, csrfCookie] = login.headers.getSetCookie();
  assert.match(sessionCookie, /^agenda_session=.*HttpOnly.*SameSite=Lax/);
  assert.doesNotMatch(csrfCookie, /HttpOnly/);
  const me = ok(await s.client.get('/api/v1/auth/me'));
  assert.equal(me.email, data.email);
  assert.equal(me.password_hash, undefined);
});

test('cadastro duplicado não revela existência e valida entradas', async (t) => {
  const s = await application(t);
  const data = userData();
  const first = await s.client.post('/api/v1/auth/register', data);
  const second = await s.client.post('/api/v1/auth/register', data);
  assert.deepEqual(first.data, second.data);
  assert.equal(second.status, 202);
  assert.equal((await s.db.one('SELECT count(*)::int n FROM users')).n, 1);
  assert.equal(errorCode(await s.client.post('/api/v1/auth/register', { ...data, email: 'x', acceptTerms: false }), 422), 'VALIDATION_ERROR');
  // mass assignment: campos extras são rejeitados
  assert.equal(errorCode(await s.client.post('/api/v1/auth/register', { ...userData(), roles: ['admin'] }), 422), 'VALIDATION_ERROR');
});

test('login falho é genérico, bloqueia após tentativas e libera após o prazo', async (t) => {
  const s = await application(t);
  const { data } = await signUp(s);
  const c = s.newClient();
  const unknown = await c.post('/api/v1/auth/login', { email: 'nao@existe.com', password: 'qualquer123' });
  const wrong = await c.post('/api/v1/auth/login', { email: data.email, password: 'errada123' });
  assert.equal(unknown.status, 401);
  assert.deepEqual(unknown.data.error.message, wrong.data.error.message);
  for (let i = 0; i < 4; i++) await c.post('/api/v1/auth/login', { email: data.email, password: 'errada123' });
  const locked = await c.post('/api/v1/auth/login', { email: data.email, password: data.password });
  assert.equal(errorCode(locked, 429), 'ACCOUNT_LOCKED');
  assert.ok(Number(locked.headers.get('retry-after')) > 0);
  s.advance(16 * 60_000);
  assert.equal((await c.post('/api/v1/auth/login', { email: data.email, password: data.password })).status, 200);
});

test('sessões: listar, revogar, logout e Bearer para mobile', async (t) => {
  const s = await application(t);
  const { data } = await signUp(s);
  const web = s.newClient();
  ok(await web.post('/api/v1/auth/login', { email: data.email, password: data.password }));
  const mobile = s.newClient();
  const m = ok(await mobile.post('/api/v1/auth/login', { email: data.email, password: data.password, clientType: 'mobile' }));
  assert.ok(m.token);
  const bearer = s.newClient();
  bearer.bearer = m.token;
  assert.equal((await bearer.get('/api/v1/auth/me')).status, 200); // Bearer dispensa CSRF
  const sessions = ok(await web.get('/api/v1/auth/sessions'));
  assert.equal(sessions.filter((x) => x.current).length, 1);
  assert.equal(sessions.length, 3);
  for (const other of sessions.filter((x) => !x.current))
    expectStatus(await web.delete(`/api/v1/auth/sessions/${other.id}`), 204);
  assert.equal((await bearer.get('/api/v1/auth/me')).status, 401);
  ok(await web.post('/api/v1/auth/logout'));
  assert.equal((await web.get('/api/v1/auth/me')).status, 401);
});

test('CSRF: cookie exige token em /api/v1 e Origin permitida', async (t) => {
  const s = await application(t);
  const { client } = await signUp(s);
  assert.equal(errorCode(await client.patch('/api/v1/auth/me', { name: 'Novo Nome' }, { 'X-CSRF-Token': 'errado' }), 403), 'CSRF_INVALID');
  assert.equal((await client.patch('/api/v1/auth/me', { name: 'Novo Nome' })).status, 200);
  assert.equal(errorCode(await client.patch('/api/v1/auth/me', { name: 'Outro Nome' }, { Origin: 'https://evil.example' }), 403) !== undefined, true);
});

test('recuperação de senha: token expira, é de uso único e revoga sessões', async (t) => {
  const s = await application(t);
  const { client, data } = await signUp(s);
  const anon = s.newClient();
  assert.equal((await anon.post('/api/v1/auth/password/forgot', { email: 'nao@existe.com' })).status, 202);
  assert.equal((await anon.post('/api/v1/auth/password/forgot', { email: data.email })).status, 202);
  const { token } = await s.lastMail(data.email);
  const stored = await s.db.one('SELECT token_hash FROM auth_tokens ORDER BY id DESC LIMIT 1');
  assert.notEqual(stored.token_hash, token, 'token armazenado apenas como hash');
  s.advance(31 * 60_000);
  assert.equal(errorCode(await anon.post('/api/v1/auth/password/reset', { token, password: 'NovaSenha@1' }), 400), 'INVALID_TOKEN');
  await anon.post('/api/v1/auth/password/forgot', { email: data.email });
  const fresh = (await s.lastMail(data.email)).token;
  assert.equal((await anon.post('/api/v1/auth/password/reset', { token: fresh, password: 'NovaSenha@1' })).status, 200);
  assert.equal(errorCode(await anon.post('/api/v1/auth/password/reset', { token: fresh, password: 'OutraSenha@1' }), 400), 'INVALID_TOKEN');
  assert.equal((await client.get('/api/v1/auth/me')).status, 401, 'sessões revogadas');
  assert.equal((await anon.post('/api/v1/auth/login', { email: data.email, password: data.password })).status, 401);
  assert.equal((await anon.post('/api/v1/auth/login', { email: data.email, password: 'NovaSenha@1' })).status, 200);
});

test('alterar senha mantém só a sessão atual', async (t) => {
  const s = await application(t);
  const { client, data } = await signUp(s);
  const second = s.newClient();
  ok(await second.post('/api/v1/auth/login', { email: data.email, password: data.password }));
  assert.equal(errorCode(await client.post('/api/v1/auth/password/change', { currentPassword: 'x', newPassword: 'NovaSenha@1' }), 403), 'INVALID_CURRENT_PASSWORD');
  ok(await client.post('/api/v1/auth/password/change', { currentPassword: data.password, newPassword: 'NovaSenha@1' }));
  assert.equal((await client.get('/api/v1/auth/me')).status, 200);
  assert.equal((await second.get('/api/v1/auth/me')).status, 401);
});

test('hash bcrypt legado é aceito e migrado para scrypt no login', async (t) => {
  const s = await application(t);
  const bcrypt = (await import('bcryptjs')).default;
  const legacy = await bcrypt.hash('Agenda@123', 4);
  await s.db.query("INSERT INTO users(name,email,password_hash,password_algo) VALUES ('Marina','marina@example.com',$1,'bcrypt')", [legacy]);
  assert.equal((await s.client.post('/api/v1/auth/login', { email: 'marina@example.com', password: 'Agenda@123' })).status, 200);
  const row = await s.db.one("SELECT password_hash, password_algo FROM users WHERE email='marina@example.com'");
  assert.equal(row.password_algo, 'scrypt');
  assert.ok((await verifyPassword('Agenda@123', row.password_hash, { scryptCost: 10 })).ok);
  assert.equal((await verifyPassword('errada', row.password_hash)).ok, false);
  assert.equal((await verifyPassword('x', 'lixo')).ok, false);
});

// ===== Google (provedor simulado com chave RSA real) =====
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const CLIENT_ID = 'cliente-teste.apps.googleusercontent.com';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken(claims = {}, { key = privateKey, kid = 'k1' } = {}) {
  const now = Math.floor(Date.parse('2026-10-05T11:00:00Z') / 1000);
  const body = { iss: 'https://accounts.google.com', aud: CLIENT_ID, sub: 'g-123', email: 'gente@example.com', email_verified: true, name: 'Gente Google', iat: now, exp: now + 3600, ...claims };
  const head = `${b64({ alg: 'RS256', kid })}.${b64(body)}`;
  return `${head}.${sign('RSA-SHA256', Buffer.from(head), key).toString('base64url')}`;
}
const verifier = () =>
  createGoogleVerifier({
    clientId: CLIENT_ID,
    now: () => Date.parse('2026-10-05T11:00:00Z'),
    fetchImpl: async () => ({ ok: true, json: async () => ({ keys: [jwk] }) }),
  });

test('verificador Google valida assinatura, emissor, destinatário e validade', async () => {
  const v = verifier();
  assert.equal((await v(idToken())).sub, 'g-123');
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  for (const bad of [
    idToken({}, { key: other }),
    idToken({ iss: 'https://evil.example' }),
    idToken({ aud: 'outro-app' }),
    idToken({ exp: 1 }),
    idToken({}, { kid: 'desconhecida' }),
    'a.b.c',
  ])
    await assert.rejects(v(bad), (e) => e.code === 'INVALID_GOOGLE_TOKEN');
});

test('login Google: cria conta, reconhece identidade e exige confirmação para vincular conta existente', async (t) => {
  const s = await application(t, { googleVerifier: verifier() });
  const c = s.newClient();
  assert.equal(errorCode(await c.post('/api/v1/auth/google', { idToken: idToken() }), 422), 'TERMS_REQUIRED');
  const created = ok(await c.post('/api/v1/auth/google', { idToken: idToken(), acceptTerms: true }));
  assert.equal(created.user.email, 'gente@example.com');
  assert.equal(created.user.emailVerified, true);
  assert.equal(ok(await s.newClient().post('/api/v1/auth/google', { idToken: idToken() })).user.id, created.user.id);
  assert.equal(errorCode(await c.post('/api/v1/auth/google', { idToken: idToken({ email_verified: false, sub: 'g-9', email: 'novo@example.com' }) }), 422), 'GOOGLE_EMAIL_UNVERIFIED');

  // conta existente com o mesmo e-mail: NÃO vincula automaticamente
  const owner = await signUp(s, { email: 'dono@example.com' });
  const attempt = await s.newClient().post('/api/v1/auth/google', { idToken: idToken({ sub: 'g-777', email: 'dono@example.com' }) });
  assert.equal(errorCode(attempt, 409), 'ACCOUNT_LINK_REQUIRED');
  assert.equal((await s.db.one("SELECT count(*)::int n FROM auth_identities WHERE provider_user_id='g-777'")).n, 0);
  const mail = await s.lastMail('dono@example.com');
  assert.match(mail.subject, /vinculação/);
  assert.equal((await s.newClient().post('/api/v1/auth/google/link/confirm', { token: mail.token })).status, 200);
  assert.equal(ok(await s.newClient().post('/api/v1/auth/google', { idToken: idToken({ sub: 'g-777', email: 'dono@example.com' }) })).user.id, owner.user.id);
});

test('Google não configurado responde 503 e usuário suspenso não entra', async (t) => {
  const s = await application(t);
  assert.equal(errorCode(await s.client.post('/api/v1/auth/google', { idToken: 'x'.repeat(40) }), 503), 'GOOGLE_NOT_CONFIGURED');
  const { data, user } = await signUp(s);
  await s.db.query("UPDATE users SET status='suspended' WHERE id=$1", [user.id]);
  assert.equal(errorCode(await s.newClient().post('/api/v1/auth/login', { email: data.email, password: data.password }), 403), 'ACCOUNT_SUSPENDED');
});

test('desativar conta revoga sessões e login reativa', async (t) => {
  const s = await application(t);
  const { client, data } = await signUp(s);
  ok(await client.post('/api/v1/auth/deactivate', { password: data.password }));
  assert.equal((await client.get('/api/v1/auth/me')).status, 401);
  assert.equal((await s.newClient().post('/api/v1/auth/login', { email: data.email, password: data.password })).status, 200);
});

test('rate limit por IP responde 429', async (t) => {
  const s = await application(t, { rateLimits: true });
  let last;
  for (let i = 0; i < 12; i++) last = await s.client.post('/api/v1/auth/register', { email: 'inválido' });
  assert.equal(errorCode(last, 429), 'RATE_LIMITED');
  assert.ok(last.headers.get('retry-after'));
});

test('hash scrypt: formato e parâmetros', async () => {
  const { hash } = await hashPassword('Segredo@123', { scryptCost: 10 });
  assert.match(hash, /^scrypt\$10\$8\$1\$/);
  assert.equal((await verifyPassword('Segredo@123', hash, { scryptCost: 12 })).needsRehash, true);
});
