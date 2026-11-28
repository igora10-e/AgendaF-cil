import { z } from 'zod';
import { normalizePhone } from '../config/validation.js';

export const email = z
  .string({ error: 'Informe o e-mail.' })
  .trim()
  .toLowerCase()
  .max(254, 'E-mail muito longo.')
  .pipe(z.email({ error: 'Informe um e-mail válido.' }));

export const phone = z.string({ error: 'Informe o telefone.' }).transform((value, ctx) => {
  try {
    return normalizePhone(value);
  } catch (error) {
    ctx.addIssue({ code: 'custom', message: error.message });
    return z.NEVER;
  }
});

export const name = z.string({ error: 'Informe o nome.' }).trim().min(2, 'Informe seu nome.').max(100)
  .refine((value) => !/\p{Cc}/u.test(value), 'O nome não pode conter caracteres de controle.');

/** Política de senha: 8 a 128 caracteres. Verificação contra o e-mail ocorre no serviço. */
export const password = z
  .string({ error: 'Informe a senha.' })
  .min(8, 'A senha deve ter ao menos 8 caracteres.')
  .max(128, 'A senha deve ter no máximo 128 caracteres.');

export const slug = z
  .string()
  .min(3)
  .max(60)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use letras minúsculas, números e hífens.');

export const uf = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'Informe a UF com 2 letras.');

export const id = z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const idParam = z.object({ id });
export const uuid = z.string().uuid();

/** Valor monetário em centavos (inteiro). */
export const cents = z.number().int().min(0).max(100_000_000);

export const pagination = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1).describe('Página (inicia em 1)'),
  pageSize: z.coerce.number().int().min(1).max(100).default(20).describe('Itens por página (máx. 100)'),
});

export const offset = ({ page, pageSize }) => (page - 1) * pageSize;

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use o formato AAAA-MM-DD.');
export const isoDateTime = z.string().datetime({ offset: true, error: 'Use data/hora ISO 8601 com fuso.' });

export const boolQuery = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');
