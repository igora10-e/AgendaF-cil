import { createCatalogController } from '../controllers/catalogController.js';
import { createCatalogService } from '../services/catalogService.js';
import * as v from '../validators/catalogValidators.js';

const P = 'Prestadores';
const idOnly = v.providerIdParam;

export default function catalogRoutes(ctx) {
  const service = createCatalogService(ctx);
  ctx.services.catalog = service;
  const c = createCatalogController(ctx, service);
  const writeLimit = { name: 'catalog-write', max: 120, windowMs: 3_600_000, by: 'user' };
  return [
    // ----- Perfis -----
    { method: 'POST', path: '/v1/providers', tag: P, auth: 'user', summary: 'Cria perfil profissional (individual) ou empresarial', description: 'Um usuário pode ter 1 perfil individual e várias empresas. CNPJ validado (dígitos verificadores). Concede o papel professional/company.', body: v.createProviderBody, idempotent: true, status: 201, limit: { name: 'provider-create', max: 10, windowMs: 3_600_000, by: 'user' }, handler: c.createProvider },
    // IMPORTANTE: /me antes de /:slug
    { method: 'GET', path: '/v1/providers/me', tag: P, auth: 'user', summary: 'Perfis de prestador do usuário autenticado (com papel e permissões)', handler: c.mine },
    { method: 'GET', path: '/v1/providers/:slug', tag: P, auth: 'public', summary: 'Perfil público por slug', description: 'Somente prestadores ativos. Sem documento, e-mail ou endereço; telefone apenas se autorizado (showPhone).', params: v.slugParam, handler: c.bySlug },
    { method: 'PATCH', path: '/v1/providers/:id/profile', tag: P, auth: 'user', summary: 'Atualiza o perfil (proprietário/gerente)', description: 'Campos de reputação, verificação, status e proprietário não são editáveis.', params: idOnly, body: v.updateProviderBody, limit: writeLimit, handler: c.update },
    // ----- Equipe -----
    { method: 'GET', path: '/v1/providers/:id/members', tag: P, auth: 'user', summary: 'Lista a equipe da empresa', params: idOnly, handler: c.members },
    { method: 'POST', path: '/v1/providers/:id/members', tag: P, auth: 'user', summary: 'Adiciona usuário existente (por e-mail) à equipe', description: 'Permissão de membro `team`. Somente o proprietário cria gerentes. Cria a agenda do membro.', params: idOnly, body: v.addMemberBody, status: 201, limit: writeLimit, handler: c.addMember },
    { method: 'PATCH', path: '/v1/providers/:id/members/:userId', tag: P, auth: 'user', summary: 'Altera papel/permissões de um membro', params: v.memberParams, body: v.updateMemberBody, handler: c.updateMember },
    { method: 'DELETE', path: '/v1/providers/:id/members/:userId', tag: P, auth: 'user', summary: 'Remove um membro da equipe', description: 'O proprietário não pode ser removido.', params: v.memberParams, status: 204, handler: c.removeMember },
    // ----- Áreas -----
    { method: 'GET', path: '/v1/providers/:id/areas', tag: P, auth: 'user', summary: 'Áreas de atendimento', params: idOnly, handler: c.areas },
    { method: 'POST', path: '/v1/providers/:id/areas', tag: P, auth: 'user', summary: 'Adiciona área de atendimento', description: 'Latitude/longitude/raio opcionais (preparação para busca geográfica sem API paga).', params: idOnly, body: v.areaBody, status: 201, limit: writeLimit, handler: c.addArea },
    { method: 'DELETE', path: '/v1/providers/:id/areas/:areaId', tag: P, auth: 'user', summary: 'Remove área de atendimento', params: v.areaParams, status: 204, handler: c.removeArea },
    // ----- Portfólio -----
    { method: 'POST', path: '/v1/providers/:id/portfolio', tag: P, auth: 'user', summary: 'Publica item de portfólio (arquivo próprio, purpose=portfolio)', params: idOnly, body: v.portfolioBody, status: 201, limit: writeLimit, handler: c.addPortfolio },
    { method: 'DELETE', path: '/v1/providers/:id/portfolio/:itemId', tag: P, auth: 'user', summary: 'Remove item de portfólio', params: v.portfolioParams, status: 204, handler: c.removePortfolio },
    // ----- Serviços -----
    { method: 'GET', path: '/v1/providers/:id/services', tag: 'Serviços', auth: 'user', summary: 'Lista serviços do prestador (inclui inativos)', params: idOnly, query: v.listQuery, handler: c.services },
    { method: 'POST', path: '/v1/providers/:id/services', tag: 'Serviços', auth: 'user', summary: 'Cadastra serviço', description: 'Permissão de membro `services`. priceType: fixed|from|hourly|quote (quote dispensa priceCents). Valores em centavos.', params: idOnly, body: v.serviceBody, status: 201, limit: writeLimit, handler: c.createService },
    { method: 'PUT', path: '/v1/providers/:id/services/:serviceId', tag: 'Serviços', auth: 'user', summary: 'Atualiza serviço (substitui os campos)', params: v.serviceParams, body: v.serviceBody, handler: c.updateService },
    { method: 'DELETE', path: '/v1/providers/:id/services/:serviceId', tag: 'Serviços', auth: 'user', summary: 'Remove serviço sem histórico', description: '409 SERVICE_HAS_HISTORY se já houve atendimentos: inative em vez de apagar.', params: v.serviceParams, status: 204, handler: c.deleteService },
    // ----- Categorias, favoritos, verificação -----
    { method: 'GET', path: '/v1/categories', tag: 'Categorias', auth: 'public', summary: 'Árvore de categorias e subcategorias ativas', handler: c.categories },
    { method: 'GET', path: '/v1/me/favorites', tag: 'Favoritos', auth: 'user', permission: 'favorite:manage', summary: 'Lista prestadores favoritos', query: v.listQuery, handler: c.favorites },
    { method: 'PUT', path: '/v1/me/favorites/:providerId', tag: 'Favoritos', auth: 'user', permission: 'favorite:manage', summary: 'Adiciona aos favoritos (idempotente)', params: v.favoriteParams, handler: c.addFavorite },
    { method: 'DELETE', path: '/v1/me/favorites/:providerId', tag: 'Favoritos', auth: 'user', permission: 'favorite:manage', summary: 'Remove dos favoritos (idempotente)', params: v.favoriteParams, status: 204, handler: c.removeFavorite },
    { method: 'POST', path: '/v1/providers/:id/verification', tag: 'Verificação', auth: 'user', summary: 'Solicita verificação com documento privado já enviado', description: 'O selo só é concedido por aprovação administrativa.', params: idOnly, body: v.verificationBody, status: 201, limit: { name: 'verification', max: 10, windowMs: 86_400_000, by: 'user' }, handler: c.requestVerification },
    { method: 'GET', path: '/v1/providers/:id/verification', tag: 'Verificação', auth: 'user', summary: 'Status de verificação e solicitações', params: idOnly, handler: c.verificationStatus },
  ];
}
