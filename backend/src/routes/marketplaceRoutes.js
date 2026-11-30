import { createMarketplaceController } from '../controllers/marketplaceController.js';
import { createRequestService } from '../services/requestService.js';
import { createReviewService } from '../services/reviewService.js';
import * as v from '../validators/marketplaceValidators.js';

const user = (name, max, windowMs = 3_600_000) => ({ name, max, windowMs, by: 'user' });

export default function marketplaceRoutes(ctx) {
  const requests = createRequestService(ctx);
  const reviews = createReviewService(ctx);
  ctx.services.requests = requests;
  ctx.services.reviews = reviews;
  const c = createMarketplaceController({ requests, reviews });
  const RQ = 'Solicitações de orçamento';
  const PR = 'Propostas';
  const CT = 'Contratos';
  const params = v.requestProposalsParams;
  return [
    { method: 'POST', path: '/v1/requests', tag: RQ, auth: 'user', permission: 'request:create', summary: 'Cria solicitação de orçamento', description: 'Notifica até 50 prestadores compatíveis (categoria + região). Anexos: ids de arquivos do próprio cliente (purpose `request_attachment`).', body: v.createRequestBody, status: 201, idempotent: true, limit: user('request-create', 20), handler: c.createRequest },
    { method: 'GET', path: '/v1/requests', tag: RQ, auth: 'user', summary: 'Lista as solicitações do cliente autenticado', query: v.requestListQuery, handler: c.listRequests },
    { method: 'GET', path: '/v1/requests/:id', tag: RQ, auth: 'user', summary: 'Detalhe de uma solicitação própria', params, handler: c.getRequest },
    { method: 'POST', path: '/v1/requests/:id/cancel', tag: RQ, auth: 'user', summary: 'Cancela solicitação aberta (open → cancelled)', description: 'Propostas enviadas são recusadas. Para encerrar após aceite use o cancelamento do contrato.', params, body: v.emptyBody, handler: c.cancelRequest },
    { method: 'GET', path: '/v1/opportunities', tag: RQ, auth: 'user', summary: 'Oportunidades para um prestador (solicitações abertas compatíveis)', description: 'Exige `providerId` de um perfil ativo do qual o usuário é membro com permissão `requests`. Inclui o nome cadastrado do solicitante em `customerName`. CPF, telefone, e-mail e endereço residencial cadastrados ficam fora da resposta.', query: v.opportunitiesQuery, handler: c.opportunities },
    { method: 'GET', path: '/v1/opportunities/:id', tag: RQ, auth: 'user', summary: 'Detalhe de uma oportunidade', description: 'Aplica as regras de acesso da listagem. Inclui `customerName` e `customerPhotoUrl` (nulo quando não há foto de perfil cadastrada), além de `city` e `state` da solicitação.', params, query: v.opportunityDetailQuery, handler: c.opportunity },
    { method: 'GET', path: '/v1/opportunities/:id/requester-photo', tag: RQ, auth: 'user', summary: 'Exibe a foto de perfil do solicitante', description: 'Retorna a imagem com as mesmas permissões do detalhe. Retorna 404 se a oportunidade ou a foto estiver indisponível para esse perfil.', params, query: v.opportunityDetailQuery, handler: c.opportunityPhoto },

    { method: 'POST', path: '/v1/requests/:id/proposals', tag: PR, auth: 'user', summary: 'Envia proposta comercial', description: 'Membro com permissão `proposals`. Uma proposta ativa por prestador. Validade padrão 7 dias.', params, body: v.createProposalBody, status: 201, idempotent: true, limit: user('proposal-create', 60), handler: c.propose },
    { method: 'GET', path: '/v1/requests/:id/proposals', tag: PR, auth: 'user', summary: 'Cliente compara as propostas recebidas', params, handler: c.requestProposals },
    { method: 'GET', path: '/v1/proposals', tag: PR, auth: 'user', summary: 'Propostas enviadas por um prestador', query: v.myProposalsQuery, handler: c.myProposals },
    { method: 'PATCH', path: '/v1/proposals/:id', tag: PR, auth: 'user', summary: 'Edita proposta enviada (grava histórico)', params, body: v.editProposalBody, handler: c.editProposal },
    { method: 'POST', path: '/v1/proposals/:id/withdraw', tag: PR, auth: 'user', summary: 'Prestador retira proposta (sent → withdrawn)', params, body: v.emptyBody, handler: c.withdraw },
    { method: 'POST', path: '/v1/proposals/:id/accept', tag: PR, auth: 'user', summary: 'Cliente aceita a proposta e gera o contrato', description: 'Operação atômica: as demais propostas são recusadas e a solicitação passa a `awarded`. Aceites simultâneos resultam em um único sucesso (409 `REQUEST_CLOSED` para os demais).', params, body: v.emptyBody, idempotent: true, limit: user('proposal-accept', 30), handler: c.accept },
    { method: 'POST', path: '/v1/proposals/:id/reject', tag: PR, auth: 'user', summary: 'Cliente recusa a proposta', params, body: v.emptyBody, handler: c.reject },
    { method: 'GET', path: '/v1/history/:entityType/:id', tag: PR, auth: 'user', summary: 'Histórico de status (request | proposal | contract) para os participantes', params: v.historyParams, handler: c.history },

    { method: 'GET', path: '/v1/contracts', tag: CT, auth: 'user', summary: 'Contratos do usuário (como cliente ou como membro de prestador)', query: v.contractListQuery, handler: c.contracts },
    { method: 'GET', path: '/v1/contracts/:id', tag: CT, auth: 'user', summary: 'Detalhe do contrato (participantes)', params, handler: c.contract },
    { method: 'POST', path: '/v1/contracts/:id/start', tag: CT, auth: 'user', summary: 'Prestador inicia o atendimento (awarded → in_progress)', params, body: v.emptyBody, handler: c.contractAction('start') },
    { method: 'POST', path: '/v1/contracts/:id/complete', tag: CT, auth: 'user', summary: 'Prestador conclui o serviço (in_progress → completed)', description: 'Gera lançamento financeiro pendente e libera a avaliação do cliente. O cliente pode contestar via `POST /v1/reports` (targetType `request`).', params, body: v.emptyBody, handler: c.contractAction('complete') },
    { method: 'POST', path: '/v1/contracts/:id/cancel', tag: CT, auth: 'user', summary: 'Cliente ou prestador cancela o contrato (com motivo)', params, body: v.contractCancelBody, handler: c.contractAction('cancel') },

    { method: 'POST', path: '/v1/reviews', tag: 'Avaliações', auth: 'user', permission: 'review:create', summary: 'Avalia um atendimento ou contrato concluído', description: 'Somente o cliente do atendimento concluído; uma avaliação por atendimento.', body: v.createReviewBody, status: 201, idempotent: true, limit: user('review-create', 30), handler: c.createReview },
    { method: 'POST', path: '/v1/reviews/:id/reply', tag: 'Avaliações', auth: 'user', summary: 'Prestador (dono/gerente) responde uma avaliação, uma única vez', params, body: v.replyBody, handler: c.replyReview },
    { method: 'GET', path: '/v1/providers/:id/reviews', tag: 'Avaliações', auth: 'public', summary: 'Avaliações públicas visíveis de um prestador', params, query: v.providerReviewsQuery, handler: c.providerReviews },
    { method: 'POST', path: '/v1/reports', tag: 'Denúncias', auth: 'user', summary: 'Denuncia avaliação, prestador, usuário, mensagem, serviço ou solicitação', body: v.createReportBody, status: 201, limit: user('report-create', 20), handler: c.report },
  ];
}
