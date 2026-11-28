import { z } from 'zod';
import { id, isoDateTime, pagination, slug } from './common.js';

const reason = z.string().trim().min(3).max(500);
const note = z.string().trim().max(1000).default('');

export const userListQuery = pagination.extend({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'suspended', 'deactivated', 'deleted']).optional(),
  role: z.enum(['client', 'professional', 'company', 'admin']).optional(),
});
export const suspendBody = z.object({ reason }).strict();
export const roleBody = z.object({ role: z.literal('admin') }).strict();

export const providerListQuery = pagination.extend({
  q: z.string().trim().max(100).optional(),
  kind: z.enum(['individual', 'company']).optional(),
  status: z.enum(['active', 'suspended', 'hidden']).optional(),
});
export const providerStatusBody = z.object({ status: z.enum(['active', 'suspended', 'hidden']), reason: reason.optional() }).strict();

export const categoryBody = z
  .object({
    name: z.string().trim().min(2).max(80),
    slug,
    parentId: id.nullable().optional(),
    description: z.string().trim().max(500).default(''),
    active: z.boolean().default(true),
    sortOrder: z.number().int().min(0).max(10000).default(0),
  })
  .strict();
export const categoryPatch = z
  .object({
    name: z.string().trim().min(2).max(80),
    slug,
    parentId: id.nullable(),
    description: z.string().trim().max(500),
    active: z.boolean(),
    sortOrder: z.number().int().min(0).max(10000),
  })
  .partial()
  .strict();

export const reviewListQuery = pagination.extend({ status: z.enum(['visible', 'hidden', 'removed']).optional(), providerId: id.optional() });
export const reviewModerationBody = z.object({ action: z.enum(['hide', 'restore', 'remove']), reason }).strict();

export const reportListQuery = pagination.extend({ status: z.enum(['open', 'reviewing', 'resolved', 'dismissed']).optional() });
export const reportResolveBody = z
  .object({
    outcome: z.enum(['resolved', 'dismissed']),
    resolution: note,
    targetAction: z.enum(['none', 'hide_review', 'remove_review', 'suspend_provider', 'suspend_user']).default('none'),
  })
  .strict();

export const verificationListQuery = pagination.extend({ status: z.enum(['pending', 'approved', 'rejected']).default('pending') });
export const verificationDecisionBody = z
  .object({ decision: z.enum(['approve', 'reject']), reason: z.string().trim().max(500).default('') })
  .strict()
  .refine((d) => d.decision === 'approve' || d.reason.length >= 3, { path: ['reason'], message: 'Informe o motivo da rejeição.' });

export const metricsQuery = z.object({
  granularity: z.enum(['day', 'month']).default('day'),
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
});

export const auditQuery = pagination.extend({
  actorId: id.optional(),
  action: z.string().trim().max(100).optional(),
  category: z.enum(['security', 'admin', 'privacy', 'business']).optional(),
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
});
