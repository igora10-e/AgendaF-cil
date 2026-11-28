import assert from 'node:assert/strict';
import test from 'node:test';
import { application, errorCode, expectStatus, makeAdmin, ok, signUp } from './helpers.js';

async function setup(t) {
  const s = await application(t);
  const admin = await signUp(s);
  await makeAdmin(s, admin.user.id);
  // sessão criada antes do papel não carrega permissões: reautentica
  const adminClient = s.newClient();
  ok(await adminClient.post('/api/v1/auth/login', { email: admin.data.email, password: admin.data.password }));
  const common = await signUp(s);
  return { s, admin: { ...admin, client: adminClient }, common };
}

async function provider(s, ownerId, name = 'Studio Teste') {
  const slug = `${name.toLowerCase().replace(/\W+/g, '-')}-${ownerId}`;
  const { createProvider } = await import('../src/services/providerService.js');
  return s.db.tx((t) => createProvider(t, s.ctx, { id: ownerId, phone: '11999998888' }, { displayName: name, slug }));
}

test('usuário comum e anônimo não acessam o admin', async (t) => {
  const { s, common } = await setup(t);
  assert.equal((await s.newClient().get('/api/v1/admin/users')).status, 401);
  for (const path of ['users', 'providers', 'categories', 'reviews', 'reports', 'verifications', 'metrics', 'audit'])
    assert.equal(errorCode(await common.client.get(`/api/v1/admin/${path}`), 403), 'FORBIDDEN', path);
  assert.equal(errorCode(await common.client.post('/api/v1/admin/users/1/suspend', { reason: 'abc' }), 403), 'FORBIDDEN');
});

test('suspender/reativar usuário: revoga sessões, bloqueia login e audita', async (t) => {
  const { s, admin, common } = await setup(t);
  const list = ok(await admin.client.get('/api/v1/admin/users?q=ana&pageSize=1'));
  assert.equal(list.length, 1);
  assert.equal(errorCode(await admin.client.post(`/api/v1/admin/users/${admin.user.id}/suspend`, { reason: 'teste' }), 409), 'CANNOT_SUSPEND_SELF');
  assert.equal(errorCode(await admin.client.post(`/api/v1/admin/users/${common.user.id}/suspend`, { reason: 'x' }), 422), 'VALIDATION_ERROR');
  ok(await admin.client.post(`/api/v1/admin/users/${common.user.id}/suspend`, { reason: 'Fraude confirmada' }));
  assert.equal((await common.client.get('/api/v1/auth/me')).status, 401);
  assert.equal(errorCode(await s.newClient().post('/api/v1/auth/login', { email: common.data.email, password: common.data.password }), 403), 'ACCOUNT_SUSPENDED');
  ok(await admin.client.post(`/api/v1/admin/users/${common.user.id}/reactivate`));
  assert.equal((await s.newClient().post('/api/v1/auth/login', { email: common.data.email, password: common.data.password })).status, 200);
  assert.equal(errorCode(await admin.client.post(`/api/v1/admin/users/${common.user.id}/reactivate`), 409), 'INVALID_STATE');
  const audit = ok(await admin.client.get('/api/v1/admin/audit?category=admin'));
  assert.deepEqual(audit.map((a) => a.action).slice(0, 2), ['user.reactivated', 'user.suspended'].slice(0, 2));
  assert.ok(audit.every((a) => a.actorUserId === admin.user.id));
});

test('papel admin: concessão, revogação e proteção do último administrador', async (t) => {
  const { admin, common } = await setup(t);
  assert.equal(errorCode(await admin.client.delete(`/api/v1/admin/users/${admin.user.id}/roles/admin`), 409), 'LAST_ADMIN');
  ok(await admin.client.put(`/api/v1/admin/users/${common.user.id}/roles/admin`));
  assert.equal(ok(await admin.client.get(`/api/v1/admin/users/${common.user.id}`)).roles.includes('admin'), true);
  assert.equal(errorCode(await admin.client.post(`/api/v1/admin/users/${common.user.id}/suspend`, { reason: 'abc' }), 409), 'CANNOT_SUSPEND_ADMIN');
  ok(await admin.client.delete(`/api/v1/admin/users/${common.user.id}/roles/admin`));
});

test('categorias: CRUD, slug único, subcategoria e bloqueio de remoção em uso', async (t) => {
  const { s, admin, common } = await setup(t);
  assert.equal(ok(await admin.client.get('/api/v1/admin/categories')).length, 16);
  const cat = ok(await admin.client.post('/api/v1/admin/categories', { name: 'Pets', slug: 'pets' }), 201);
  assert.equal(errorCode(await admin.client.post('/api/v1/admin/categories', { name: 'Pets 2', slug: 'pets' }), 409), 'SLUG_TAKEN');
  const sub = ok(await admin.client.post('/api/v1/admin/categories', { name: 'Banho', slug: 'banho', parentId: cat.id }), 201);
  assert.equal(errorCode(await admin.client.post('/api/v1/admin/categories', { name: 'Neto', slug: 'neto', parentId: sub.id }), 422), 'VALIDATION_ERROR');
  assert.equal(errorCode(await admin.client.post('/api/v1/admin/categories', { name: 'X1', slug: 'x1', role: 'admin' }), 422), 'VALIDATION_ERROR');
  assert.equal(ok(await admin.client.patch(`/api/v1/admin/categories/${cat.id}`, { active: false, sortOrder: 5 })).active, false);
  assert.equal(errorCode(await admin.client.delete(`/api/v1/admin/categories/${cat.id}`), 409), 'CATEGORY_IN_USE');
  expectStatus(await admin.client.delete(`/api/v1/admin/categories/${sub.id}`), 204);
  expectStatus(await admin.client.delete(`/api/v1/admin/categories/${cat.id}`), 204);
  await s.db.query("INSERT INTO service_requests(customer_user_id,category_id,title,description,city,state,expires_at) VALUES ($1,2,'Preciso de ajuda','Descrição longa o bastante','Palmas','TO',now())", [common.user.id]);
  assert.equal(errorCode(await admin.client.delete('/api/v1/admin/categories/2'), 409), 'CATEGORY_IN_USE');
});

test('moderação de avaliações recalcula a reputação', async (t) => {
  const { s, admin, common } = await setup(t);
  const owner = await signUp(s);
  const p = await provider(s, owner.user.id);
  const r = await s.db.one("INSERT INTO reviews(provider_id,customer_user_id,rating,comment) VALUES ($1,$2,5,'Ótimo') RETURNING id", [p.id, common.user.id]);
  await s.db.query("UPDATE providers SET rating_avg=5, rating_count=1 WHERE id=$1", [p.id]);
  ok(await admin.client.post(`/api/v1/admin/reviews/${r.id}/moderate`, { action: 'hide', reason: 'Ofensiva' }));
  assert.equal((await s.db.one('SELECT rating_count n FROM providers WHERE id=$1', [p.id])).n, 0);
  ok(await admin.client.post(`/api/v1/admin/reviews/${r.id}/moderate`, { action: 'restore', reason: 'Revisada' }));
  assert.equal((await s.db.one('SELECT rating_count n, rating_avg::float a FROM providers WHERE id=$1', [p.id])).a, 5);
  assert.equal(errorCode(await admin.client.post('/api/v1/admin/reviews/9999/moderate', { action: 'hide', reason: 'abc' }), 404), 'NOT_FOUND');
});

test('denúncias: assumir, resolver com ação sobre o alvo e estados inválidos', async (t) => {
  const { s, admin, common } = await setup(t);
  const owner = await signUp(s);
  const p = await provider(s, owner.user.id);
  const rep = await s.db.one("INSERT INTO reports(reporter_user_id,target_type,target_id,reason) VALUES ($1,'provider',$2,'fraud') RETURNING id", [common.user.id, p.id]);
  assert.equal(ok(await admin.client.get('/api/v1/admin/reports?status=open')).length, 1);
  ok(await admin.client.post(`/api/v1/admin/reports/${rep.id}/claim`));
  assert.equal(errorCode(await admin.client.post(`/api/v1/admin/reports/${rep.id}/claim`), 409), 'INVALID_STATE');
  assert.equal(errorCode(await admin.client.post(`/api/v1/admin/reports/${rep.id}/resolve`, { outcome: 'resolved', targetAction: 'hide_review' }), 422), 'VALIDATION_ERROR');
  ok(await admin.client.post(`/api/v1/admin/reports/${rep.id}/resolve`, { outcome: 'resolved', resolution: 'Confirmada', targetAction: 'suspend_provider' }));
  assert.equal((await s.db.one('SELECT status FROM providers WHERE id=$1', [p.id])).status, 'suspended');
  assert.equal(errorCode(await admin.client.post(`/api/v1/admin/reports/${rep.id}/resolve`, { outcome: 'dismissed' }), 409), 'INVALID_STATE');
});

test('verificações: selo só após aprovação administrativa', async (t) => {
  const { s, admin } = await setup(t);
  const owner = await signUp(s);
  const p = await provider(s, owner.user.id);
  const file = await s.db.one("INSERT INTO files(owner_user_id,purpose,visibility,mime_type,size_bytes,sha256,storage_key) VALUES ($1,'verification_document','private','image/png',10,'x','k/1') RETURNING id", [owner.user.id]);
  const v = await s.db.one("INSERT INTO verifications(provider_id,document_type,document_file_id) VALUES ($1,'identity',$2) RETURNING id", [p.id, file.id]);
  assert.equal(ok(await admin.client.get('/api/v1/admin/verifications')).length, 1);
  assert.equal((await s.db.one('SELECT verified_at FROM providers WHERE id=$1', [p.id])).verified_at, null);
  assert.equal(errorCode(await admin.client.post(`/api/v1/admin/verifications/${v.id}/decision`, { decision: 'reject' }), 422), 'VALIDATION_ERROR');
  ok(await admin.client.post(`/api/v1/admin/verifications/${v.id}/decision`, { decision: 'approve' }));
  assert.ok((await s.db.one('SELECT verified_at FROM providers WHERE id=$1', [p.id])).verified_at);
  assert.equal(errorCode(await admin.client.post(`/api/v1/admin/verifications/${v.id}/decision`, { decision: 'approve' }), 409), 'INVALID_STATE');
});

test('prestadores, indicadores e auditoria', async (t) => {
  const { s, admin } = await setup(t);
  const owner = await signUp(s);
  const p = await provider(s, owner.user.id);
  assert.equal(ok(await admin.client.get('/api/v1/admin/providers?kind=individual')).length, 1);
  assert.equal(ok(await admin.client.patch(`/api/v1/admin/providers/${p.id}/status`, { status: 'hidden', reason: 'Revisão' })).status, 'hidden');
  assert.equal(errorCode(await admin.client.patch(`/api/v1/admin/providers/${p.id}/status`, { status: 'x' }), 422), 'VALIDATION_ERROR');
  const m = ok(await admin.client.get('/api/v1/admin/metrics?granularity=month'));
  assert.equal(m.totals.users, 3);
  assert.equal(m.totals.professionals, 1);
  assert.equal(m.userGrowth.series[0].newUsers, 3);
  const a = await admin.client.get('/api/v1/admin/audit?action=provider.hidden&pageSize=5');
  assert.equal(a.data.meta.total, 1);
});
