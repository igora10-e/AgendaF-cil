import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeCnpj } from '../src/utils/cnpj.js';
import { application, errorCode, ok, signUp } from './helpers.js';
import { CNPJ, addService, makeProvider, png, upload } from './helpers.catalog.js';

test('CNPJ: valida dígitos verificadores', () => {
  assert.equal(normalizeCnpj(CNPJ), '11222333000181');
  assert.equal(normalizeCnpj('11.222.333/0001-82'), null);
  assert.equal(normalizeCnpj('11111111111111'), null);
});

test('cria perfil individual e empresa; papéis e unicidade de slug', async (t) => {
  const s = await application(t);
  const a = await makeProvider(s, { slug: 'studio-a' });
  assert.equal(a.provider.kind, 'individual');
  assert.equal(a.provider.memberRole, 'owner');
  assert.ok((await a.client.get('/api/v1/auth/me')).data.data.roles.includes('professional'));
  assert.equal(errorCode(await a.client.post('/api/v1/providers', { kind: 'individual', slug: 'outro', displayName: 'Outro' }), 409), 'PROVIDER_EXISTS');
  const b = await signUp(s);
  assert.equal(errorCode(await b.client.post('/api/v1/providers', { kind: 'individual', slug: 'studio-a', displayName: 'Copia' }), 409), 'SLUG_TAKEN');
  assert.equal(errorCode(await b.client.post('/api/v1/providers', { kind: 'company', slug: 'emp', displayName: 'Emp', document: '11.222.333/0001-82' }), 422), 'VALIDATION_ERROR');
  assert.equal(errorCode(await b.client.post('/api/v1/providers', { kind: 'individual', slug: 'ind', displayName: 'Ind', document: CNPJ }), 422), 'VALIDATION_ERROR');
  const company = ok(await b.client.post('/api/v1/providers', { kind: 'company', slug: 'emp', displayName: 'Empresa', legalName: 'Empresa LTDA', document: CNPJ }), 201);
  assert.equal(company.document, '11222333000181');
  assert.ok((await b.client.get('/api/v1/auth/me')).data.data.roles.includes('company'));
  assert.equal(ok(await b.client.get('/api/v1/providers/me')).length, 1);
  // mass assignment
  assert.equal(errorCode(await b.client.post('/api/v1/providers', { kind: 'individual', slug: 'zz-zz', displayName: 'Zz', verified_at: 'now', status: 'active' }), 422), 'VALIDATION_ERROR');
});

test('perfil público não expõe dados privados; telefone só se autorizado', async (t) => {
  const s = await application(t);
  const a = await makeProvider(s, { kind: 'company', slug: 'loja', publicPhone: '63999990000' });
  await addService(a.client, a.provider.id);
  const anon = s.newClient();
  let pub = ok(await anon.get('/api/v1/providers/loja'));
  assert.equal(pub.phone, null);
  const text = JSON.stringify(pub);
  for (const secret of ['11222333000181', 'legalName', a.data.email, 'owner_user_id', 'document']) assert.ok(!text.includes(secret), secret);
  assert.equal(pub.services.length, 1);
  ok(await a.client.patch(`/api/v1/providers/${a.provider.id}/profile`, { showPhone: true, headline: 'Os melhores', contactLinks: { instagram: 'loja.oficial' } }));
  pub = ok(await anon.get('/api/v1/providers/loja'));
  assert.equal(pub.phone, '63999990000');
  assert.equal(pub.headline, 'Os melhores');
  assert.equal((await anon.get('/api/v1/providers/inexistente')).status, 404);
  // inativo é ocultado após suspensão
  await s.db.query("UPDATE providers SET status='suspended'");
  assert.equal((await anon.get('/api/v1/providers/loja')).status, 404);
});

test('atualização de perfil: whitelist e BOLA', async (t) => {
  const s = await application(t);
  const a = await makeProvider(s);
  const b = await makeProvider(s);
  assert.equal(errorCode(await a.client.patch(`/api/v1/providers/${a.provider.id}/profile`, { verified_at: '2020-01-01' }), 422), 'VALIDATION_ERROR');
  assert.equal(errorCode(await a.client.patch(`/api/v1/providers/${a.provider.id}/profile`, { ratingAvg: 5 }), 422), 'VALIDATION_ERROR');
  assert.equal(errorCode(await a.client.patch(`/api/v1/providers/${b.provider.id}/profile`, { bio: 'invadido' }), 404), 'NOT_FOUND');
  assert.equal(errorCode(await a.client.patch(`/api/v1/providers/${a.provider.id}/profile`, { document: CNPJ }), 422), 'VALIDATION_ERROR');
  // avatar de outro usuário é rejeitado
  const file = ok(await upload(b.client, 'avatar', png()), 201);
  assert.equal(errorCode(await a.client.patch(`/api/v1/providers/${a.provider.id}/profile`, { avatarFileId: file.id }), 422), 'INVALID_FILE');
  const mine = ok(await upload(a.client, 'avatar', png()), 201);
  const updated = ok(await a.client.patch(`/api/v1/providers/${a.provider.id}/profile`, { avatarFileId: mine.id, availability: 'busy', specialties: ['Corte'], experienceYears: 5 }));
  assert.equal(updated.photoUrl, mine.url);
  assert.equal(updated.availability, 'busy');
  const row = await s.db.one('SELECT verified_at, rating_count FROM providers WHERE id=$1', [a.provider.id]);
  assert.equal(row.verified_at, null);
});

test('serviços: CRUD, validações, BOLA, histórico impede exclusão', async (t) => {
  const s = await application(t);
  const a = await makeProvider(s);
  const b = await makeProvider(s);
  const base = `/api/v1/providers/${a.provider.id}/services`;
  assert.equal(errorCode(await a.client.post(base, { name: 'X', durationMinutes: 20, priceCents: 100 }), 422), 'VALIDATION_ERROR');
  assert.equal(errorCode(await a.client.post(base, { name: 'Serviço', durationMinutes: 30 }), 422), 'VALIDATION_ERROR');
  assert.equal(errorCode(await a.client.post(base, { name: 'Serviço', durationMinutes: 30, priceCents: 10.5 }), 422), 'VALIDATION_ERROR');
  const svc = await addService(a.client, a.provider.id, { name: 'Instalação', priceType: 'from', categoryId: 1, modalities: ['home', 'remote'] });
  assert.equal(svc.priceCents, 5000);
  const quote = await addService(a.client, a.provider.id, { name: 'Projeto', priceType: 'quote', priceCents: undefined });
  assert.equal(quote.priceCents, null);
  assert.equal(errorCode(await b.client.post(base, { name: 'Invasão', durationMinutes: 30, priceCents: 1 }), 404), 'NOT_FOUND');
  assert.equal(errorCode(await b.client.put(`${base}/${svc.id}`, { name: 'Hack', durationMinutes: 30, priceCents: 1 }), 404), 'NOT_FOUND');
  assert.equal(errorCode(await b.client.delete(`${base}/${svc.id}`), 404), 'NOT_FOUND');
  assert.equal(errorCode(await a.client.post(base, { name: 'Serviço', durationMinutes: 30, priceCents: 1, categoryId: 9999 }), 422), 'INVALID_CATEGORY');
  const edited = ok(await a.client.put(`${base}/${svc.id}`, { name: 'Instalação 2', durationMinutes: 60, priceCents: 9000, active: false }));
  assert.equal(edited.active, false);
  const list = await a.client.get(base);
  assert.equal(list.data.meta.total, 2);
  assert.equal((await s.newClient().get(`/api/v1/providers/${a.provider.slug}`)).status, 200);
  // histórico
  const client = await s.db.one("INSERT INTO provider_clients(provider_id,name,email,phone,history_token) VALUES ($1,'C','c@x.com','11999990000','tok') RETURNING id", [a.provider.id]);
  const agenda = await s.db.one('SELECT id FROM agendas WHERE provider_id=$1', [a.provider.id]);
  await s.db.query(
    `INSERT INTO appointments(provider_id,agenda_id,client_id,starts_at,ends_at,services,total_cents,status,token)
     VALUES ($1,$2,$3,'2026-10-06T12:00Z','2026-10-06T13:00Z',$4,9000,'confirmed','t1')`,
    [a.provider.id, agenda.id, client.id, JSON.stringify([{ id: svc.id, name: 'Instalação 2' }])],
  );
  assert.equal(errorCode(await a.client.delete(`${base}/${svc.id}`), 409), 'SERVICE_HAS_HISTORY');
  assert.equal((await a.client.delete(`${base}/${quote.id}`)).status, 204);
});

test('equipe da empresa: permissões, agenda do membro, BOLA e dono protegido', async (t) => {
  const s = await application(t);
  const owner = await makeProvider(s, { kind: 'company' });
  const staff = await signUp(s);
  const outsider = await signUp(s);
  const solo = await makeProvider(s);
  const id = owner.provider.id;
  assert.equal(errorCode(await solo.client.post(`/api/v1/providers/${solo.provider.id}/members`, { email: staff.data.email }), 409), 'NOT_A_COMPANY');
  assert.equal(errorCode(await owner.client.post(`/api/v1/providers/${id}/members`, { email: 'ninguem@example.com' }), 404), 'USER_NOT_FOUND');
  assert.equal(errorCode(await owner.client.post(`/api/v1/providers/${id}/members`, { email: staff.data.email, permissions: ['root'] }), 422), 'VALIDATION_ERROR');
  const m = ok(await owner.client.post(`/api/v1/providers/${id}/members`, { email: staff.data.email, role: 'staff', permissions: ['agenda'] }), 201);
  assert.ok(m.agendaId);
  assert.equal(errorCode(await owner.client.post(`/api/v1/providers/${id}/members`, { email: staff.data.email }), 409), 'ALREADY_MEMBER');
  // staff sem 'team' não gerencia equipe nem serviços
  assert.equal(errorCode(await staff.client.get(`/api/v1/providers/${id}/members`), 403), 'FORBIDDEN');
  assert.equal(errorCode(await staff.client.post(`/api/v1/providers/${id}/services`, { name: 'Serv', durationMinutes: 30, priceCents: 100 }), 403), 'FORBIDDEN');
  assert.equal(errorCode(await staff.client.patch(`/api/v1/providers/${id}/profile`, { bio: 'x' }), 403), 'FORBIDDEN');
  assert.equal(errorCode(await outsider.client.get(`/api/v1/providers/${id}/members`), 404), 'NOT_FOUND');
  // concede permissão de serviços
  ok(await owner.client.patch(`/api/v1/providers/${id}/members/${staff.user.id}`, { permissions: ['agenda', 'services'] }));
  assert.equal((await staff.client.post(`/api/v1/providers/${id}/services`, { name: 'Serv', durationMinutes: 30, priceCents: 100 })).status, 201);
  // staff não pode se promover nem mexer no dono
  assert.equal(errorCode(await staff.client.patch(`/api/v1/providers/${id}/members/${staff.user.id}`, { role: 'manager' }), 403), 'FORBIDDEN');
  assert.equal(errorCode(await owner.client.delete(`/api/v1/providers/${id}/members/${owner.user.id}`), 403), 'FORBIDDEN');
  assert.equal(ok(await owner.client.get(`/api/v1/providers/${id}/members`)).length, 2);
  assert.equal((await owner.client.delete(`/api/v1/providers/${id}/members/${staff.user.id}`)).status, 204);
  assert.equal(errorCode(await staff.client.post(`/api/v1/providers/${id}/services`, { name: 'Serv2', durationMinutes: 30, priceCents: 100 }), 404), 'NOT_FOUND');
  assert.equal((await s.db.one('SELECT active FROM agendas WHERE id=$1', [m.agendaId])).active, false);
  // o perfil público não lista a equipe
  assert.ok(!JSON.stringify((await s.newClient().get(`/api/v1/providers/${owner.provider.slug}`)).data).includes(staff.data.email));
});

test('áreas, portfólio, categorias e favoritos', async (t) => {
  const s = await application(t);
  const a = await makeProvider(s);
  const b = await makeProvider(s);
  const area = ok(await a.client.post(`/api/v1/providers/${a.provider.id}/areas`, { city: 'Palmas', state: 'to', region: 'Centro', latitude: -10.18, longitude: -48.33, radiusKm: 15 }), 201);
  assert.equal(area.state, 'TO');
  assert.equal(errorCode(await a.client.post(`/api/v1/providers/${a.provider.id}/areas`, { city: 'Palmas', state: 'TO', region: 'centro' }), 409), 'CONFLICT');
  assert.equal(errorCode(await a.client.post(`/api/v1/providers/${a.provider.id}/areas`, { city: 'X', state: 'TO' }), 422), 'VALIDATION_ERROR');
  assert.equal(errorCode(await b.client.delete(`/api/v1/providers/${a.provider.id}/areas/${area.id}`), 404), 'NOT_FOUND');
  const file = ok(await upload(a.client, 'portfolio', png()), 201);
  const otherFile = ok(await upload(b.client, 'portfolio', png()), 201);
  assert.equal(errorCode(await a.client.post(`/api/v1/providers/${a.provider.id}/portfolio`, { title: 'Obra', fileId: otherFile.id }), 422), 'INVALID_FILE');
  const item = ok(await a.client.post(`/api/v1/providers/${a.provider.id}/portfolio`, { title: 'Obra', fileId: file.id }), 201);
  await addService(a.client, a.provider.id);
  const pub = ok(await s.newClient().get(`/api/v1/providers/${a.provider.slug}`));
  assert.equal(pub.portfolio[0].url, file.url);
  assert.equal(pub.areas[0].city, 'Palmas');
  assert.equal(errorCode(await b.client.delete(`/api/v1/providers/${a.provider.id}/portfolio/${item.id}`), 404), 'NOT_FOUND');

  const tree = ok(await s.newClient().get('/api/v1/categories'));
  assert.equal(tree.length, 16);
  await s.db.query("INSERT INTO categories(parent_id,slug,name) VALUES (2,'desenvolvimento','Desenvolvimento')");
  await s.db.query("INSERT INTO categories(slug,name,active) VALUES ('oculta','Oculta',false)");
  const tree2 = ok(await s.newClient().get('/api/v1/categories'));
  assert.equal(tree2.length, 16);
  assert.equal(tree2.find((c) => c.slug === 'tecnologia').subcategories[0].slug, 'desenvolvimento');

  // favoritos idempotentes
  const fav = `/api/v1/me/favorites/${a.provider.id}`;
  assert.equal((await b.client.put(fav)).status, 200);
  assert.equal((await b.client.put(fav)).status, 200);
  assert.equal((await b.client.get('/api/v1/me/favorites')).data.meta.total, 1);
  assert.equal((await b.client.delete(fav)).status, 204);
  assert.equal((await b.client.delete(fav)).status, 204);
  assert.equal((await b.client.get('/api/v1/me/favorites')).data.meta.total, 0);
  assert.equal((await b.client.put('/api/v1/me/favorites/99999')).status, 404);
  assert.equal((await s.newClient().get('/api/v1/me/favorites')).status, 401);
});
