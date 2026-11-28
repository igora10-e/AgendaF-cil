import { createRequestService } from '../services/requestService.js';

/** Expira solicitações e propostas vencidas (com histórico e notificação). */
export default {
  name: 'marketplace-expiration',
  intervalMs: 5 * 60_000,
  run: (ctx) => (ctx.services.requests ?? createRequestService(ctx)).expireDue(),
};
