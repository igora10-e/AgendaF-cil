import { z } from 'zod';
import { validateSchedule } from '../config/validation.js';
import { email, id, isoDate, isoDateTime, name, pagination, phone } from './common.js';

const serviceIds = z.array(id).min(1, 'Selecione ao menos um serviço.').max(10, 'No máximo 10 serviços.');
const notes = z.string().max(500).default('');

export const dayShape = z.object({
  enabled: z.boolean().describe('Dia de atendimento'),
  start: z.string().describe('HH:MM (múltiplo de 15)'),
  end: z.string().describe('HH:MM'),
  has_break: z.boolean(),
  break_start: z.string(),
  break_end: z.string(),
});
/** `days[0]` = segunda-feira ... `days[6]` = domingo. Valida jornada e pausa. */
export const scheduleBody = z
  .object({ days: z.array(dayShape).length(7, 'Informe os sete dias da semana.') })
  .strict()
  .superRefine((value, ctx) => {
    try {
      validateSchedule(value);
    } catch (error) {
      ctx.addIssue({ code: 'custom', path: ['days'], message: error.message });
    }
  });

export const slotsQuery = z.object({
  providerId: id,
  agendaId: id.optional().describe('Agenda/profissional; padrão: agenda principal'),
  day: isoDate,
  serviceIds: z
    .string()
    .regex(/^\d+(,\d+){0,9}$/, 'Informe de 1 a 10 ids separados por vírgula.')
    .transform((v) => v.split(',').map(Number))
    .describe('IDs de serviço separados por vírgula'),
});

export const bookBody = z
  .object({
    providerId: id,
    contractId: id.optional().describe('Contrato de orçamento aceito do cliente e prestador; obrigatório para serviços sob orçamento'),
    agendaId: id.optional(),
    serviceIds,
    startsAt: isoDateTime.describe('Início (ISO 8601 com fuso), alinhado a 15 min'),
    notes,
    phone: phone.optional().describe('Obrigatório se a conta não tem telefone'),
  })
  .strict();

export const manualBody = z
  .object({
    agendaId: id.optional(),
    client: z.object({ name, email, phone }).strict(),
    serviceIds,
    startsAt: isoDateTime,
    notes,
    status: z.enum(['pending', 'confirmed']).default('confirmed'),
  })
  .strict();

export const listQuery = pagination.extend({
  status: z.enum(['pending', 'confirmed', 'completed', 'cancelled', 'absent']).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  agendaId: id.optional(),
});

const reason = z.string().trim().max(300).default('');
export const reasonBody = z.object({ reason }).strict();
export const rescheduleBody = z.object({ startsAt: isoDateTime }).strict();
export const assignBody = z.object({ agendaId: id }).strict();

export const createAgendaBody = z
  .object({ memberUserId: id.describe('Membro ativo da empresa dono desta agenda'), name: z.string().trim().min(2).max(100), schedule: scheduleBody.optional() })
  .strict();

export const blockBody = z
  .object({
    startsAt: isoDateTime,
    endsAt: isoDateTime,
    reason: z.string().trim().min(2).max(100),
    kind: z.enum(['block', 'vacation', 'holiday']).default('block'),
  })
  .strict()
  .refine((v) => new Date(v.endsAt) > new Date(v.startsAt), { path: ['endsAt'], message: 'O fim deve ser posterior ao início.' });

export const params = {
  provider: z.object({ providerId: id }),
  agenda: z.object({ id }),
  block: z.object({ id, blockId: id }),
};
