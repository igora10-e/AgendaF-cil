import { z } from 'zod';
import { cents, id, idParam, isoDate, isoDateTime, pagination, uf, uuid } from './common.js';

const modality = z.enum(['presential', 'remote', 'home']);

export const createRequestBody = z
  .object({
    title: z.string().trim().min(5, 'Título muito curto.').max(120),
    description: z.string().trim().min(10, 'Descreva melhor o serviço.').max(4000),
    categoryId: id,
    city: z.string().trim().min(2).max(100),
    state: uf,
    region: z.string().trim().max(100).default(''),
    modality: modality.default('presential'),
    desiredDate: isoDate.optional(),
    budgetMinCents: cents.optional(),
    budgetMaxCents: cents.optional(),
    attachmentFileIds: z.array(uuid).max(10).default([]),
    expiresInDays: z.number().int().min(1).max(90).default(30),
  })
  .strict()
  .refine((d) => d.budgetMinCents == null || d.budgetMaxCents == null || d.budgetMaxCents >= d.budgetMinCents, {
    path: ['budgetMaxCents'],
    message: 'O orçamento máximo deve ser maior ou igual ao mínimo.',
  });

export const requestListQuery = pagination.extend({
  status: z.enum(['open', 'awarded', 'in_progress', 'completed', 'cancelled', 'expired']).optional(),
});

export const opportunitiesQuery = pagination.extend({
  providerId: id,
  categoryId: id.optional(),
  city: z.string().trim().max(100).optional(),
});
export const opportunityDetailQuery = z.object({ providerId: id });

export const createProposalBody = z
  .object({
    providerId: id,
    priceCents: cents.refine((v) => v > 0, 'O valor deve ser maior que zero.'),
    executionDays: z.number().int().min(1).max(730),
    conditions: z.string().trim().max(2000).default(''),
    validUntil: isoDateTime.optional(),
  })
  .strict();

export const editProposalBody = z
  .object({
    priceCents: cents.refine((v) => v > 0, 'O valor deve ser maior que zero.').optional(),
    executionDays: z.number().int().min(1).max(730).optional(),
    conditions: z.string().trim().max(2000).optional(),
    validUntil: isoDateTime.optional(),
  })
  .strict()
  .refine((d) => Object.keys(d).length > 0, 'Informe ao menos um campo.');

export const myProposalsQuery = pagination.extend({
  providerId: id,
  status: z.enum(['sent', 'accepted', 'rejected', 'withdrawn', 'expired']).optional(),
});

export const contractListQuery = pagination.extend({
  status: z.enum(['awarded', 'in_progress', 'completed', 'cancelled']).optional(),
});
export const contractCancelBody = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
export const emptyBody = z.object({}).strict();

export const historyParams = z.object({ entityType: z.enum(['request', 'proposal', 'contract']), id });
export const requestProposalsParams = idParam;

// ===== Avaliações e denúncias =====
export const createReviewBody = z
  .object({
    appointmentId: id.optional(),
    contractId: id.optional(),
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().max(2000).default(''),
  })
  .strict()
  .refine((d) => Boolean(d.appointmentId) !== Boolean(d.contractId), {
    message: 'Informe appointmentId ou contractId (apenas um).',
    path: ['appointmentId'],
  });
export const replyBody = z.object({ reply: z.string().trim().min(2).max(2000) }).strict();
export const providerReviewsQuery = pagination.extend({ rating: z.coerce.number().int().min(1).max(5).optional() });

export const createReportBody = z
  .object({
    targetType: z.enum(['review', 'provider', 'user', 'message', 'service', 'request']),
    targetId: id,
    reason: z.enum(['spam', 'abuse', 'fraud', 'inappropriate', 'fake_review', 'other']),
    details: z.string().trim().max(2000).default(''),
  })
  .strict();

// ===== Mensagens e notificações =====
export const createConversationBody = z
  .object({ providerId: id, requestId: id.optional(), contractId: id.optional(), appointmentId: id.optional() })
  .strict()
  .refine((d) => [d.requestId, d.contractId, d.appointmentId].filter(Boolean).length === 1, {
    message: 'Informe exatamente um vínculo: requestId, contractId ou appointmentId.',
    path: ['requestId'],
  });
export const messagesQuery = z.object({
  before: id.optional().describe('Retorna mensagens com id menor que este (rolagem para o passado)'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export const sendMessageBody = z.object({ body: z.string().trim().min(1).max(4000) }).strict();
export const notificationsQuery = pagination.extend({
  unread: z.enum(['true', 'false']).optional(),
});

// ===== Finanças =====
const period = z.object({ from: isoDate.optional(), to: isoDate.optional() });
export const financeSummaryQuery = period;
export const financeEntriesQuery = pagination.merge(period).extend({
  status: z.enum(['pending', 'received', 'cancelled']).optional(),
});
export const financeExportQuery = period;
export const manualEntryBody = z
  .object({ description: z.string().trim().min(2).max(200), amountCents: cents })
  .strict();
export const entryParams = z.object({ id, entryId: id });
