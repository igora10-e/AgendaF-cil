import { z } from 'zod';
import { email, name, password, phone } from './common.js';

const tokenField = z.string().min(20).max(200);

export const registerBody = z
  .object({
    name,
    email,
    phone,
    password,
    acceptTerms: z.literal(true, { error: 'É necessário aceitar os termos e a política de privacidade.' }),
  })
  .strict()
  .refine((d) => d.password.toLowerCase() !== d.email, { path: ['password'], message: 'A senha não pode ser igual ao e-mail.' });

export const loginBody = z
  .object({ email, password: z.string().min(1).max(128), clientType: z.enum(['web', 'mobile']).default('web') })
  .strict();

export const updateMeBody = z.object({ name: name.optional(), phone: phone.optional() }).strict();
export const forgotBody = z.object({ email }).strict();
export const resetBody = z.object({ token: tokenField, password }).strict();
export const changePasswordBody = z
  .object({ currentPassword: z.string().max(128).optional(), newPassword: password })
  .strict();
export const tokenBody = z.object({ token: tokenField }).strict();
export const googleBody = z
  .object({ idToken: z.string().min(20).max(8192), acceptTerms: z.boolean().optional(), clientType: z.enum(['web', 'mobile']).default('web') })
  .strict();
export const googleLinkBody = z.object({ idToken: z.string().min(20).max(8192) }).strict();
export const deactivateBody = z.object({ password: z.string().max(128).optional() }).strict();
export const sessionIdParam = z.object({ id: z.string().uuid() });
