import { escapeLike, fold } from '../utils/text.js';
import { publicProvider, publicService } from './catalogService.js';
import { fileUrl } from './fileService.js';

// Comparação sem acento/caixa em SQL, sem depender da extensão unaccent.
const FOLD = (col) => `translate(lower(${col}), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn')`;

export function createSearchService(ctx) {
  const { db } = ctx;

  async function searchProviders(f) {
    const params = [];
    const add = (value) => (params.push(value), `$${params.length}`);

    // Filtros ao nível de serviço (aplicados ao MESMO serviço ativo via EXISTS).
    const svc = ['s.provider_id = p.id', 's.active'];
    if (f.category) {
      const cat = await db.one('SELECT id FROM categories WHERE slug=$1 AND active', [f.category]);
      const ph = add(cat?.id ?? 0);
      svc.push(`s.category_id IN (SELECT id FROM categories WHERE id=${ph} OR parent_id=${ph})`);
    }
    if (f.modality) svc.push(`s.modalities @> ARRAY[${add(f.modality)}]::text[]`);
    if (f.minPriceCents !== undefined) svc.push(`s.price_cents >= ${add(f.minPriceCents)}`);
    if (f.maxPriceCents !== undefined) svc.push(`s.price_cents <= ${add(f.maxPriceCents)}`);

    const where = ["p.status = 'active'", `EXISTS (SELECT 1 FROM services s WHERE ${svc.join(' AND ')})`];
    const tokens = fold(f.q ?? '').split(' ').filter(Boolean).slice(0, 6);
    for (const token of tokens) where.push(`p.search_text LIKE ${add(`%${escapeLike(token)}%`)}`);
    if (f.state) {
      const ph = add(f.state);
      where.push(`(p.state = ${ph} OR EXISTS (SELECT 1 FROM service_areas a WHERE a.provider_id=p.id AND a.state=${ph}))`);
    }
    if (f.city) {
      const ph = add(fold(f.city));
      where.push(`(${FOLD('p.city')} = ${ph} OR EXISTS (SELECT 1 FROM service_areas a WHERE a.provider_id=p.id AND ${FOLD('a.city')} = ${ph}))`);
    }
    if (f.minRating !== undefined) where.push(`p.rating_count > 0 AND p.rating_avg >= ${add(f.minRating)}`);
    if (f.available) where.push("p.availability = 'available'");
    if (f.verified) where.push('p.verified_at IS NOT NULL');
    const whereSql = where.join(' AND ');

    const total = (await db.one(`SELECT count(*)::int AS n FROM providers p WHERE ${whereSql}`, params)).n;
    const minPrice = `(SELECT min(s.price_cents) FROM services s WHERE s.provider_id=p.id AND s.active AND s.price_cents IS NOT NULL)`;
    let order;
    if (f.sort === 'rating') order = 'p.rating_avg DESC, p.rating_count DESC, p.id';
    else if (f.sort === 'price') order = `min_price ASC NULLS LAST, p.rating_avg DESC, p.id`;
    else {
      const sim = tokens.length ? `word_similarity(${add(tokens.join(' '))}, p.search_text) DESC,` : '';
      order = `${sim} (p.verified_at IS NOT NULL) DESC, p.rating_avg DESC, p.rating_count DESC, p.completed_count DESC, p.id`;
    }
    const limit = add(f.pageSize);
    const offset = add((f.page - 1) * f.pageSize);
    const rows = await db.many(
      `SELECT p.*, ${minPrice} AS min_price FROM providers p WHERE ${whereSql} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`,
      params,
    );
    // Serviços de toda a página em UMA consulta (sem N+1).
    const services = rows.length
      ? await db.many(
          'SELECT * FROM services WHERE provider_id = ANY($1::bigint[]) AND active ORDER BY provider_id, id',
          [rows.map((r) => r.id)],
        )
      : [];
    const byProvider = new Map();
    for (const s of services) byProvider.set(s.provider_id, [...(byProvider.get(s.provider_id) ?? []), publicService(s)]);
    return {
      rows: rows.map((r) => ({
        ...publicProvider(r),
        minPriceCents: r.min_price,
        services: byProvider.get(r.id) ?? [],
      })),
      total,
    };
  }

  async function suggestions(q) {
    const term = `${escapeLike(fold(q))}%`;
    const word = `% ${escapeLike(fold(q))}%`;
    const [providers, services, categories] = await Promise.all([
      db.many(
        `SELECT DISTINCT display_name AS text, slug FROM providers
         WHERE status='active' AND (${FOLD('display_name')} LIKE $1 OR ${FOLD('display_name')} LIKE $2) LIMIT 5`,
        [term, word],
      ),
      db.many(
        `SELECT DISTINCT ON (${FOLD('s.name')}) s.name AS text FROM services s JOIN providers p ON p.id=s.provider_id
         WHERE s.active AND p.status='active' AND (${FOLD('s.name')} LIKE $1 OR ${FOLD('s.name')} LIKE $2) LIMIT 5`,
        [term, word],
      ),
      db.many(`SELECT name AS text, slug FROM categories WHERE active AND (${FOLD('name')} LIKE $1 OR ${FOLD('name')} LIKE $2) LIMIT 5`, [term, word]),
    ]);
    return [
      ...categories.map((c) => ({ type: 'category', text: c.text, slug: c.slug })),
      ...providers.map((p) => ({ type: 'provider', text: p.text, slug: p.slug })),
      ...services.map((s) => ({ type: 'service', text: s.text })),
    ];
  }

  return { searchProviders, suggestions, fileUrl };
}
