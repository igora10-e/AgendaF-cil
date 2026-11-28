import { createMessagingService } from '../services/messagingService.js';
import { Paged, paged } from '../utils/routes.js';
import { idParam, pagination } from '../validators/common.js';
import * as v from '../validators/marketplaceValidators.js';

export default function messagingRoutes(ctx) {
  const s = createMessagingService(ctx);
  ctx.services.messaging = s;
  const me = (req) => req.auth.user;
  const page = (result, q) => paged(result.rows, { page: q.page, pageSize: q.pageSize, total: result.total });
  const M = 'Mensagens';
  const N = 'Notificações';
  return [
    { method: 'POST', path: '/v1/conversations', tag: M, auth: 'user', summary: 'Abre (ou retorna) a conversa vinculada a solicitação, contrato ou agendamento', description: 'Só existe com vínculo legítimo entre o cliente e o prestador. Retorna 201 ao criar e 200 se já existia.', body: v.createConversationBody, limit: { name: 'conv-open', max: 60, windowMs: 3_600_000, by: 'user' }, handler: (req, res) => s.open(me(req), req.valid.body, res) },
    { method: 'GET', path: '/v1/conversations', tag: M, auth: 'user', summary: 'Lista conversas do usuário com mensagens não lidas', query: pagination, handler: async (req) => page(await s.list(me(req), req.valid.query), req.valid.query) },
    { method: 'GET', path: '/v1/conversations/:id', tag: M, auth: 'user', summary: 'Detalhe da conversa (participantes)', params: idParam, handler: (req) => s.get(me(req), req.valid.params.id) },
    { method: 'GET', path: '/v1/conversations/:id/messages', tag: M, auth: 'user', summary: 'Mensagens da conversa (cursor `before`, ordem cronológica)', params: idParam, query: v.messagesQuery, handler: async (req) => {
      const r = await s.messages(me(req), req.valid.params.id, req.valid.query);
      return new Paged(r.rows, { hasMore: r.hasMore, nextBefore: r.nextBefore, limit: req.valid.query.limit });
    } },
    { method: 'POST', path: '/v1/conversations/:id/messages', tag: M, auth: 'user', summary: 'Envia mensagem', params: idParam, body: v.sendMessageBody, status: 201, limit: { name: 'message-send', max: 30, windowMs: 60_000, by: 'user' }, handler: (req) => s.send(me(req), req.valid.params.id, req.valid.body.body) },
    { method: 'POST', path: '/v1/conversations/:id/read', tag: M, auth: 'user', summary: 'Marca como lidas as mensagens recebidas', params: idParam, body: v.emptyBody, handler: (req) => s.markRead(me(req), req.valid.params.id) },
    { method: 'GET', path: '/v1/notifications', tag: N, auth: 'user', summary: 'Notificações internas do usuário', query: v.notificationsQuery, handler: async (req) => page(await s.notifications(me(req), req.valid.query), req.valid.query) },
    { method: 'GET', path: '/v1/notifications/unread-count', tag: N, auth: 'user', summary: 'Quantidade de notificações não lidas', handler: (req) => s.unreadCount(me(req)) },
    { method: 'POST', path: '/v1/notifications/read-all', tag: N, auth: 'user', summary: 'Marca todas como lidas', body: v.emptyBody, handler: (req) => s.readAllNotifications(me(req)) },
    { method: 'POST', path: '/v1/notifications/:id/read', tag: N, auth: 'user', summary: 'Marca uma notificação como lida', params: idParam, body: v.emptyBody, handler: (req) => s.readNotification(me(req), req.valid.params.id) },
  ];
}
