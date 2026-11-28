import { createSearchService } from '../services/searchService.js';
import { paged } from '../utils/routes.js';
import * as v from '../validators/catalogValidators.js';

export default function searchRoutes(ctx) {
  const s = createSearchService(ctx);
  const limit = { name: 'search', max: 120, windowMs: 60_000, by: 'ip' };
  return [
    {
      method: 'GET', path: '/v1/search/providers', tag: 'Busca', auth: 'public', summary: 'Busca profissionais e empresas',
      description: 'Filtros combinados (mesmo serviço ativo satisfaz categoria/modalidade/preço). Ordenação: relevance|rating|price. Paginação obrigatória (pageSize ≤ 100).',
      query: v.searchQuery, limit,
      handler: async (req) => {
        const { rows, total } = await s.searchProviders(req.valid.query);
        return paged(rows, { page: req.valid.query.page, pageSize: req.valid.query.pageSize, total });
      },
    },
    { method: 'GET', path: '/v1/search/suggestions', tag: 'Busca', auth: 'public', summary: 'Sugestões de pesquisa (categorias, prestadores e serviços)', query: v.suggestionsQuery, limit, handler: async (req) => s.suggestions(req.valid.query.q) },
  ];
}
