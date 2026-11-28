import { z } from 'zod';

export const consentPurpose = z.enum(['marketing_email', 'push_notifications']);
export const consentParams = z.object({ purpose: consentPurpose });
export const grantConsentBody = z.object({ version: z.string().trim().min(1).max(20).default('1') }).strict();
export const deletionBody = z.object({ password: z.string().max(128).optional() }).strict();
