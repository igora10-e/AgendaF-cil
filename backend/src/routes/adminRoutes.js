import { createAdminController } from '../controllers/adminController.js';
import { createAdminService } from '../services/adminService.js';
import * as v from '../validators/adminValidators.js';
import { idParam } from '../validators/common.js';

const TAG = 'Administração';
const adm = (permission) => ({ auth: 'user', roles: ['admin'], permission, tag: TAG });

export default function adminRoutes(ctx) {
  const c = createAdminController(createAdminService(ctx));
  const P = idParam;
  return [
    { method: 'GET', path: '/v1/admin/users', ...adm('admin:users'), summary: 'Lista/busca usuários', query: v.userListQuery, handler: c.listUsers },
    { method: 'GET', path: '/v1/admin/users/:id', ...adm('admin:users'), summary: 'Detalha um usuário', params: P, handler: c.getUser },
    { method: 'POST', path: '/v1/admin/users/:id/suspend', ...adm('admin:users'), summary: 'Suspende conta (revoga sessões)', description: 'Não permite suspender a si mesmo nem outro administrador.', params: P, body: v.suspendBody, handler: c.suspendUser },
    { method: 'POST', path: '/v1/admin/users/:id/reactivate', ...adm('admin:users'), summary: 'Reativa conta suspensa', params: P, handler: c.reactivateUser },
    { method: 'PUT', path: '/v1/admin/users/:id/roles/admin', ...adm('admin:users'), summary: 'Concede o papel de administrador', params: P, handler: c.grantAdmin },
    { method: 'DELETE', path: '/v1/admin/users/:id/roles/admin', ...adm('admin:users'), summary: 'Revoga o papel de administrador (nunca o último)', params: P, handler: c.revokeAdmin },
    { method: 'GET', path: '/v1/admin/providers', ...adm('admin:providers'), summary: 'Lista profissionais e empresas', query: v.providerListQuery, handler: c.listProviders },
    { method: 'PATCH', path: '/v1/admin/providers/:id/status', ...adm('admin:providers'), summary: 'Oculta, suspende ou reativa um prestador', params: P, body: v.providerStatusBody, handler: c.setProviderStatus },
    { method: 'GET', path: '/v1/admin/categories', ...adm('admin:categories'), summary: 'Lista categorias e subcategorias (inclui inativas)', handler: c.listCategories },
    { method: 'POST', path: '/v1/admin/categories', ...adm('admin:categories'), summary: 'Cria categoria ou subcategoria', body: v.categoryBody, status: 201, handler: c.createCategory },
    { method: 'PATCH', path: '/v1/admin/categories/:id', ...adm('admin:categories'), summary: 'Atualiza categoria (nome, slug, ordem, ativa)', params: P, body: v.categoryPatch, handler: c.updateCategory },
    { method: 'DELETE', path: '/v1/admin/categories/:id', ...adm('admin:categories'), summary: 'Apaga categoria sem vínculos (409 se em uso)', params: P, status: 204, handler: c.deleteCategory },
    { method: 'GET', path: '/v1/admin/reviews', ...adm('admin:moderation'), summary: 'Lista avaliações para moderação', query: v.reviewListQuery, handler: c.listReviews },
    { method: 'POST', path: '/v1/admin/reviews/:id/moderate', ...adm('admin:moderation'), summary: 'Oculta, restaura ou remove avaliação (recalcula reputação)', params: P, body: v.reviewModerationBody, handler: c.moderateReview },
    { method: 'GET', path: '/v1/admin/reports', ...adm('admin:reports'), summary: 'Lista denúncias por status', query: v.reportListQuery, handler: c.listReports },
    { method: 'POST', path: '/v1/admin/reports/:id/claim', ...adm('admin:reports'), summary: 'Assume a denúncia (open → reviewing)', params: P, handler: c.claimReport },
    { method: 'POST', path: '/v1/admin/reports/:id/resolve', ...adm('admin:reports'), summary: 'Resolve ou descarta denúncia, com ação opcional sobre o alvo', params: P, body: v.reportResolveBody, handler: c.resolveReport },
    { method: 'GET', path: '/v1/admin/verifications', ...adm('admin:verifications'), summary: 'Lista verificações de prestadores', query: v.verificationListQuery, handler: c.listVerifications },
    { method: 'POST', path: '/v1/admin/verifications/:id/decision', ...adm('admin:verifications'), summary: 'Aprova ou rejeita a verificação (selo só após aprovação)', params: P, body: v.verificationDecisionBody, handler: c.decideVerification },
    { method: 'GET', path: '/v1/admin/metrics', ...adm('admin:metrics'), summary: 'Indicadores gerais da plataforma', query: v.metricsQuery, handler: c.metrics },
    { method: 'GET', path: '/v1/admin/audit', ...adm('admin:audit'), summary: 'Consulta registros de auditoria', query: v.auditQuery, handler: c.audit },
  ];
}
