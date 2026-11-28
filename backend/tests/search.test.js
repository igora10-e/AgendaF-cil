import assert from 'node:assert/strict';
import test from 'node:test';
import { application, errorCode, ok } from './helpers.js';
import { addService, makeProvider } from './helpers.catalog.js';

async function seedMarket(s) {
  const barber = await makeProvider(s, { slug: 'barbearia-ze', displayName: 'Barbearia do Zé', city: 'Palmas', state: 'TO', specialties: ['Barba'] });
  await addService(barber.client, barber.provider.id, { name: 'Corte de cabelo', priceCents: 4000, categoryId: 4, modalities: ['presential'] });
  const tech = await makeProvider(s, { slug: 'tech-ana', displayName: 'Ana Informática', city: 'Goiânia', state: 'GO' });
  await addService(tech.client, tech.provider.id, { name: 'Formatação de notebook', description: 'Instalação do Windows', priceCents: 15000, categoryId: 2, modalities: ['remote', 'home'] });
  const clean = await makeProvider(s, { slug: 'limpa-tudo', displayName: 'Limpa Tudo', city: 'Palmas', state: 'TO' });
  await addService(clean.client, clean.provider.id, { name: 'Faxina completa', priceCents: 20000, categoryId: 5, modalities: ['home'] });
  await addService(clean.client, clean.provider.id, { name: 'Limpeza pós-obra', priceType: 'quote', priceCents: undefined, categoryId: 5 });
  // sem serviço ativo: nunca aparece
  await makeProvider(s, { slug: 'sem-servico', displayName: 'Sem Serviço' });
  await s.db.query("UPDATE providers SET rating_avg=4.8, rating_count=10, verified_at=now() WHERE slug='tech-ana'");
  await s.db.query("UPDATE providers SET rating_avg=3.5, rating_count=4 WHERE slug='barbearia-ze'");
  await s.db.query("UPDATE providers SET availability='busy' WHERE slug='limpa-tudo'");
  return { barber, tech, clean };
}
const names = (res) => ok(res).map((p) => p.slug);

test('busca: texto sem acento, categoria, cidade, modalidade, preço, nota, verificados', async (t) => {
  const s = await application(t);
  await seedMarket(s);
  const c = s.newClient();
  const get = (qs) => c.get(`/api/v1/search/providers?${qs}`);
  assert.deepEqual((names(await get(''))).sort(), ['barbearia-ze', 'limpa-tudo', 'tech-ana']);
  assert.deepEqual(names(await get('q=informatica')), ['tech-ana']);
  assert.deepEqual(names(await get('q=FORMATACAO%20notebook')), ['tech-ana']);
  assert.deepEqual(names(await get('q=barba')), ['barbearia-ze']);
  assert.deepEqual(names(await get('category=tecnologia')), ['tech-ana']);
  assert.deepEqual((names(await get('city=palmas'))).sort(), ['barbearia-ze', 'limpa-tudo']);
  assert.deepEqual(names(await get('city=goiania')), ['tech-ana']);
  assert.deepEqual(names(await get('state=GO')), ['tech-ana']);
  assert.deepEqual((names(await get('modality=home'))).sort(), ['limpa-tudo', 'tech-ana']);
  assert.deepEqual(names(await get('minPriceCents=10000&maxPriceCents=16000')), ['tech-ana']);
  assert.deepEqual(names(await get('minRating=4')), ['tech-ana']);
  assert.deepEqual(names(await get('verified=true')), ['tech-ana']);
  assert.deepEqual((names(await get('available=true'))).sort(), ['barbearia-ze', 'tech-ana']);
  // filtros de serviço valem para o MESMO serviço: home + preço baixo não existe
  assert.deepEqual(names(await get('modality=home&maxPriceCents=5000')), []);
  assert.equal((await get('state=tocantins')).status, 422);
});

test('busca: subcategoria inclui filhas, ordenação e paginação', async (t) => {
  const s = await application(t);
  await seedMarket(s);
  const sub = await s.db.one("INSERT INTO categories(parent_id,slug,name) VALUES (2,'redes','Redes') RETURNING id");
  const extra = await makeProvider(s, { slug: 'redes-pro', displayName: 'Redes Pro', city: 'Palmas', state: 'TO' });
  await addService(extra.client, extra.provider.id, { name: 'Cabeamento', priceCents: 900, categoryId: sub.id });
  const c = s.newClient();
  assert.deepEqual((names(await c.get('/api/v1/search/providers?category=tecnologia'))).sort(), ['redes-pro', 'tech-ana']);
  assert.deepEqual(names(await c.get('/api/v1/search/providers?category=redes')), ['redes-pro']);
  assert.deepEqual(names(await c.get('/api/v1/search/providers?sort=rating')).slice(0, 2), ['tech-ana', 'barbearia-ze']);
  assert.deepEqual(names(await c.get('/api/v1/search/providers?sort=price')).slice(0, 2), ['redes-pro', 'barbearia-ze']);
  const page1 = await c.get('/api/v1/search/providers?pageSize=2&page=1&sort=rating');
  const page2 = await c.get('/api/v1/search/providers?pageSize=2&page=2&sort=rating');
  assert.equal(page1.data.meta.total, 4);
  assert.equal(page1.data.meta.totalPages, 2);
  assert.equal(page1.data.data.length, 2);
  assert.equal(page2.data.data.length, 2);
  assert.equal(new Set([...page1.data.data, ...page2.data.data].map((p) => p.id)).size, 4);
  assert.equal((await c.get('/api/v1/search/providers?pageSize=101')).status, 422);
  assert.equal((await c.get('/api/v1/search/providers?sort=hack')).status, 422);
});

test('busca: resposta pública sem dados privados, só ativos', async (t) => {
  const s = await application(t);
  const { clean } = await seedMarket(s);
  const body = JSON.stringify((await s.newClient().get('/api/v1/search/providers')).data);
  for (const secret of ['email', 'document', 'owner', 'password', 'legal']) assert.ok(!body.toLowerCase().includes(secret), secret);
  await s.db.query("UPDATE providers SET status='suspended' WHERE id=$1", [clean.provider.id]);
  assert.ok(!names(await s.newClient().get('/api/v1/search/providers')).includes('limpa-tudo'));
  // serviço inativo não conta
  await s.db.query("UPDATE services SET active=false WHERE name='Corte de cabelo'");
  assert.ok(!names(await s.newClient().get('/api/v1/search/providers')).includes('barbearia-ze'));
});

test('busca: SQL injection e curingas são tratados como texto', async (t) => {
  const s = await application(t);
  await seedMarket(s);
  const c = s.newClient();
  for (const q of ["'; DROP TABLE providers; --", "' OR '1'='1", '%', '_', '\\', 'a%b']) {
    const r = await c.get(`/api/v1/search/providers?q=${encodeURIComponent(q)}`);
    assert.equal(r.status, 200, q);
    assert.deepEqual(r.data.data, [], q);
  }
  for (const city of ["x' OR '1'='1", "'; DELETE FROM users;--"]) {
    const r = await c.get(`/api/v1/search/providers?city=${encodeURIComponent(city)}&category=${encodeURIComponent(city)}`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.data, []);
  }
  assert.equal((await s.db.one('SELECT count(*)::int n FROM providers')).n, 4);
});

test('sugestões de pesquisa', async (t) => {
  const s = await application(t);
  await seedMarket(s);
  const c = s.newClient();
  const sug = ok(await c.get('/api/v1/search/suggestions?q=tec'));
  assert.ok(sug.some((x) => x.type === 'category' && x.slug === 'tecnologia'));
  const byName = ok(await c.get('/api/v1/search/suggestions?q=informatica'));
  assert.ok(byName.some((x) => x.type === 'provider' && x.slug === 'tech-ana'));
  assert.ok(ok(await c.get('/api/v1/search/suggestions?q=format')).some((x) => x.type === 'service'));
  assert.equal(errorCode(await c.get('/api/v1/search/suggestions?q=a'), 422), 'VALIDATION_ERROR');
  assert.deepEqual(ok(await c.get("/api/v1/search/suggestions?q=zz'--")), []);
});
