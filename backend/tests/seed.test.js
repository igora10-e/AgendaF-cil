import assert from 'node:assert/strict';
import test from 'node:test';
import { SEED_PASSWORD, seed } from '../src/seed.js';
import { application, expectStatus } from './helpers.js';

test('seed de desenvolvimento é idempotente e gera dados utilizáveis', async (t) => {
  const s = await application(t);
  const first = await seed(s.db, s.ctx.config);
  assert.ok(first.includes('appointment'));
  assert.deepEqual(await seed(s.db, s.ctx.config), []);
  assert.equal(expectStatus(await s.newClient().post('/api/auth/login', { email: 'marina@example.com', password: SEED_PASSWORD }), 200).slug, 'studio-marina');
  assert.equal(expectStatus(await s.newClient().get('/api/explore'), 200).professionals.length, 2);
});
