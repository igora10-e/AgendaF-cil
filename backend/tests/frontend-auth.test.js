import assert from 'node:assert/strict';
import test from 'node:test';
import { application, ok, signUp } from './helpers.js';
import { loadConfig } from '../src/config/env.js';

test('links de autenticação usam a origem do frontend e CORS de desenvolvimento inclui a porta 3001', async (t) => {
  const s = await application(t, { env: { FRONTEND_URL: 'https://agenda.example.test/' } });
  const customer = await signUp(s);
  const verification = await s.lastMail(customer.data.email);
  assert.ok(verification.body.includes('https://agenda.example.test/verificar-email/'));
  ok(await customer.client.post('/api/v1/auth/password/forgot', { email: customer.data.email }), 202);
  const reset = await s.lastMail(customer.data.email);
  assert.ok(reset.body.includes('https://agenda.example.test/redefinir/'));
  const config = loadConfig({ ENVIRONMENT: 'development' });
  assert.ok(config.corsOrigins.includes('http://localhost:3001'));
  assert.ok(config.corsOrigins.includes('http://127.0.0.1:3001'));
  assert.throws(() => loadConfig({ ENVIRONMENT: 'production', PUBLIC_URL: 'https://api.example.test', FRONTEND_URL: 'http://frontend.example.test', DATABASE_URL: 'postgres://example/example' }), /FRONTEND_URL deve usar HTTPS/);
});
