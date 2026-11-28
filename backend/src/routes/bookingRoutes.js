/** Agenda e agendamentos (v1). Fluxo completo em docs/flows/booking.md. */
import { createBookingController } from '../controllers/bookingController.js';
import { createAgendaService } from '../services/agendaService.js';
import { createAppointmentService } from '../services/appointmentService.js';
import { idParam } from '../validators/common.js';
import * as v from '../validators/bookingValidators.js';

const AG = 'Agenda';
const AP = 'Agendamentos';

export default function bookingRoutes(ctx) {
  const c = createBookingController(createAgendaService(ctx), createAppointmentService(ctx));
  const user = { auth: 'user' };
  const act = (path, summary, handler, body, description) => ({ ...user, method: 'POST', path: `/v1/appointments/:id/${path}`, tag: AP, summary, description, params: idParam, ...(body ? { body } : {}), handler });
  const byUser = (name, max) => ({ name, max, windowMs: 10 * 60_000, by: 'user' });
  return [
    { method: 'GET', path: '/v1/booking/slots', tag: AP, auth: 'public', summary: 'Horários disponíveis de um prestador/agenda para um ou mais serviços', description: 'Considera jornada, pausas, bloqueios, agendamentos, antecedência mínima de 2h e horizonte de 90 dias. Retorna instantes ISO (-03:00).', query: v.slotsQuery, limit: { name: 'slots', max: 120, windowMs: 60_000, by: 'ip' }, handler: c.slots, example: { data: { providerId: 1, agendaId: 1, day: '2026-10-06', slots: ['2026-10-06T09:00:00-03:00'] } } },
    { ...user, method: 'POST', path: '/v1/appointments', tag: AP, summary: 'Agenda um atendimento (cliente autenticado)', description: 'Contato = dados da conta. Status inicial `confirmed` (aprovação automática) ou `pending`. Horário ocupado: 409 `SLOT_UNAVAILABLE`.', permission: 'booking:create', body: v.bookBody, idempotent: true, status: 201, limit: byUser('book', 30), handler: c.book },
    { ...user, method: 'GET', path: '/v1/appointments/mine', tag: AP, summary: 'Meus agendamentos como cliente (paginado)', query: v.listQuery, handler: c.mine },
    { ...user, method: 'GET', path: '/v1/appointments/:id', tag: AP, summary: 'Detalhe do agendamento (cliente ou membro do prestador)', params: idParam, handler: c.get },
    { ...user, method: 'GET', path: '/v1/appointments/:id/history', tag: AP, summary: 'Histórico de status do agendamento', params: idParam, handler: c.history },
    act('cancel', 'Cancela (cliente até 3h antes; prestador a qualquer momento)', c.cancel, v.reasonBody),
    act('reschedule', 'Reagenda mantendo serviços e duração', c.reschedule, v.rescheduleBody, 'Cliente: até 3h antes. Reaplica regras de jornada e conflito na mesma transação.'),
    act('confirm', 'Confirma agendamento pendente (prestador)', c.confirm),
    act('decline', 'Recusa agendamento pendente (prestador)', c.decline, v.reasonBody),
    act('complete', 'Marca atendimento como concluído (prestador, após o término)', c.complete, undefined, 'Gera lançamento financeiro pendente e libera avaliação.'),
    act('no-show', 'Registra ausência do cliente (prestador, após o horário)', c.noShow),
    act('assign', 'Redistribui o atendimento para outra agenda/profissional da empresa', c.assign, v.assignBody),
    { ...user, method: 'GET', path: '/v1/providers/:providerId/appointments', tag: AP, summary: 'Agendamentos do prestador (membro com permissão `appointments`)', params: v.params.provider, query: v.listQuery, handler: c.forProvider },
    { ...user, method: 'POST', path: '/v1/providers/:providerId/appointments', tag: AP, summary: 'Agendamento manual pelo prestador', params: v.params.provider, body: v.manualBody, idempotent: true, status: 201, handler: c.bookManual },
    { ...user, method: 'GET', path: '/v1/providers/:providerId/agendas', tag: AG, summary: 'Agendas do prestador (principal e por profissional)', params: v.params.provider, handler: c.listAgendas },
    { ...user, method: 'POST', path: '/v1/providers/:providerId/agendas', tag: AG, summary: 'Cria agenda de um profissional da empresa (permissão `team`)', params: v.params.provider, body: v.createAgendaBody, status: 201, handler: c.createAgenda },
    { ...user, method: 'POST', path: '/v1/providers/:providerId/blocks', tag: AG, summary: 'Bloqueio/férias/feriado em TODAS as agendas do prestador', description: 'Tudo ou nada: conflito com atendimento existente retorna 409.', params: v.params.provider, body: v.blockBody, status: 201, handler: c.createProviderBlock },
    { ...user, method: 'GET', path: '/v1/agendas/:id', tag: AG, summary: 'Agenda e horários de trabalho', params: idParam, handler: c.getAgenda },
    { ...user, method: 'PUT', path: '/v1/agendas/:id/schedule', tag: AG, summary: 'Define horários de trabalho e intervalos (7 dias, segunda=0)', params: idParam, body: v.scheduleBody, handler: c.updateSchedule },
    { ...user, method: 'GET', path: '/v1/agendas/:id/blocks', tag: AG, summary: 'Bloqueios futuros da agenda', params: idParam, handler: c.listBlocks },
    { ...user, method: 'POST', path: '/v1/agendas/:id/blocks', tag: AG, summary: 'Cria bloqueio/férias/feriado na agenda', params: idParam, body: v.blockBody, status: 201, handler: c.createBlock },
    { ...user, method: 'DELETE', path: '/v1/agendas/:id/blocks/:blockId', tag: AG, summary: 'Remove bloqueio', params: v.params.block, status: 204, handler: c.deleteBlock },
  ];
}
