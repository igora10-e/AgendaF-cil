/**
 * Endpoints LEGADOS (/api/...), mantidos por compatibilidade com o frontend atual.
 * Formato de resposta cru e erros `{ detail }`. Para novos clientes use /api/v1 (docs/flows/legacy.md).
 */
import { z } from 'zod';
import { createLegacyController } from '../controllers/legacyController.js';
import { validateBlock, validateBooking, validateLogin, validateProfile, validateRecovery, validateReset, validateService, validateSchedule, validateStatus } from '../config/validation.js';
import { createLegacyService } from '../services/legacyService.js';

const TAG = 'Legado';
const loose = (shape) => z.looseObject(shape);
const contact = { name: z.string(), email: z.string(), phone: z.string().describe('Telefone brasileiro com DDD') };
const docs = {
  register: loose({ ...contact, password: z.string().min(8).max(72), business: z.string(), slug: z.string() }),
  clientRegister: loose({ ...contact, password: z.string().min(8).max(72) }),
  login: loose({ email: z.string(), password: z.string() }),
  recover: loose({ email: z.string() }),
  reset: loose({ token: z.string(), password: z.string().min(8).max(72) }),
  profile: loose({ ...contact, business: z.string(), slug: z.string(), bio: z.string().optional(), photo: z.string().optional(), auto_approve: z.boolean().optional(), category: z.string().optional(), city: z.string().optional() }),
  service: loose({ name: z.string(), description: z.string(), duration: z.number().int().describe('Minutos, múltiplo de 15 (15-480)'), price: z.number().describe('Reais, até 2 casas'), active: z.boolean().optional(), color: z.enum(['sage', 'peach', 'lavender', 'blue']).optional() }),
  schedule: loose({ days: z.array(loose({ enabled: z.boolean(), start: z.string(), end: z.string(), has_break: z.boolean(), break_start: z.string(), break_end: z.string() })).length(7) }),
  block: loose({ start: z.string(), end: z.string(), reason: z.string() }),
  status: loose({ status: z.enum(['confirmed', 'completed', 'cancelled', 'absent']) }),
  booking: loose({ ...contact, service_ids: z.array(z.number().int()).min(1).max(10), start: z.string().describe('ISO 8601; sem fuso = America/Sao_Paulo'), notes: z.string().optional() }),
};
const q = (shape) => z.object(shape);
// Cadastro legado revela se o e-mail existe (409, por compatibilidade): limite estrito mitiga a enumeração.
const registerLimit = { name: 'legacy-register', windowMs: 3_600_000, max: 10, by: 'ip' };
const ipLimit = (name, max = 20) => ({ name, windowMs: 60_000, max, by: 'ip' });
const qDay = q({ start: z.string().optional(), end: z.string().optional() });

export default function legacyRoutes(ctx) {
  const service = createLegacyService(ctx);
  const c = createLegacyController(ctx, service);
  const L = { legacy: true, tag: TAG };
  const pro = { ...L, auth: 'user' };
  const pub = { ...L, auth: 'public' };
  return [
    { ...pub, method: 'POST', path: '/auth/register', summary: 'Cadastro de profissional (legado)', bodyDoc: docs.register, status: 201, limit: registerLimit, handler: c.register },
    { ...pub, method: 'POST', path: '/auth/login', summary: 'Login de profissional (legado)', parse: validateLogin, bodyDoc: docs.login, limit: ipLimit('legacy-auth'), handler: c.login },
    { ...pub, method: 'GET', path: '/auth/me', auth: 'user', summary: 'Profissional autenticado (legado)', handler: c.me },
    { ...pub, method: 'POST', path: '/auth/logout', summary: 'Encerra sessão do profissional (legado)', limit: ipLimit('legacy-auth'), handler: c.logout },
    { ...pub, method: 'POST', path: '/auth/recover', summary: 'Recuperação de senha (legado)', parse: validateRecovery, bodyDoc: docs.recover, limit: ipLimit('legacy-auth'), handler: c.recover },
    { ...pub, method: 'POST', path: '/auth/reset', summary: 'Redefinição de senha (legado)', parse: validateReset, bodyDoc: docs.reset, limit: ipLimit('legacy-auth'), handler: c.reset },
    { ...pub, method: 'POST', path: '/client/auth/register', summary: 'Cadastro de cliente (legado)', bodyDoc: docs.clientRegister, status: 201, limit: registerLimit, handler: c.registerClient },
    { ...pub, method: 'POST', path: '/client/auth/login', summary: 'Login de cliente (legado; cookie agenda_client_session)', parse: validateLogin, bodyDoc: docs.login, limit: ipLimit('legacy-client-auth'), handler: c.loginClient },
    { ...pub, method: 'GET', path: '/client/auth/me', summary: 'Cliente autenticado (legado)', handler: c.meClient },
    { ...pub, method: 'POST', path: '/client/auth/logout', summary: 'Encerra sessão do cliente (legado)', limit: ipLimit('legacy-client-auth'), handler: c.logoutClient },
    { ...pro, method: 'PUT', path: '/profile', summary: 'Atualiza perfil profissional (legado)', parse: validateProfile, bodyDoc: docs.profile, handler: c.updateProfile },
    { ...pro, method: 'GET', path: '/services', summary: 'Lista serviços do profissional (legado)', handler: c.services },
    { ...pro, method: 'POST', path: '/services', summary: 'Cria serviço (legado)', parse: validateService, bodyDoc: docs.service, status: 201, handler: c.addService },
    { ...pro, method: 'PUT', path: '/services/:id', summary: 'Edita serviço (legado)', parse: validateService, bodyDoc: docs.service, handler: c.editService },
    { ...pro, method: 'DELETE', path: '/services/:id', summary: 'Remove serviço sem histórico (legado)', handler: c.deleteService },
    { ...pro, method: 'PUT', path: '/schedule', summary: 'Salva jornada semanal (legado)', parse: validateSchedule, bodyDoc: docs.schedule, handler: c.saveSchedule },
    { ...pro, method: 'GET', path: '/blocks', summary: 'Lista bloqueios futuros (legado)', handler: c.blocks },
    { ...pro, method: 'POST', path: '/blocks', summary: 'Cria bloqueio de horário (legado)', parse: validateBlock, bodyDoc: docs.block, status: 201, handler: c.addBlock },
    { ...pro, method: 'DELETE', path: '/blocks/:id', summary: 'Remove bloqueio (legado)', handler: c.removeBlock },
    { ...pro, method: 'GET', path: '/appointments', summary: 'Lista agendamentos do profissional (legado)', query: qDay, handler: c.appointments },
    { ...pro, method: 'POST', path: '/appointments', summary: 'Agendamento manual pelo profissional (legado)', parse: validateBooking, bodyDoc: docs.booking, status: 201, handler: c.addAppointment },
    { ...pro, method: 'PATCH', path: '/appointments/:id/status', summary: 'Altera status do agendamento (legado)', parse: validateStatus, bodyDoc: docs.status, handler: c.changeStatus },
    { ...pro, method: 'GET', path: '/clients', summary: 'Clientes do profissional (legado)', handler: c.clients },
    { ...pro, method: 'GET', path: '/clients/:id/history', summary: 'Histórico de um cliente (legado)', handler: c.clientHistory },
    { ...pro, method: 'GET', path: '/reports', summary: 'Relatório de faturamento por período (legado)', query: q({ start: z.string(), end: z.string() }).loose(), handler: c.reports },
    { ...pro, method: 'GET', path: '/notifications', summary: 'Últimos e-mails da caixa de saída (legado)', handler: c.notifications },
    { ...pub, method: 'GET', path: '/explore', limit: ipLimit('legacy-explore', 60), summary: 'Busca pública de profissionais (legado)', query: q({ q: z.string().optional(), category: z.string().optional(), city: z.string().optional() }).loose(), handler: c.explore },
    { ...pub, method: 'GET', path: '/client/bookings', summary: 'Agendamentos do cliente autenticado (legado)', handler: c.clientBookings },
    { ...pub, method: 'GET', path: '/public/:slug', limit: ipLimit('legacy-public', 120), summary: 'Página pública do profissional (legado)', handler: c.profile },
    { ...pub, method: 'GET', path: '/public/:slug/slots', limit: ipLimit('legacy-slots', 120), summary: 'Horários disponíveis (legado)', query: q({ day: z.string(), service_ids: z.string().describe('IDs separados por vírgula') }).loose(), handler: c.slots },
    { ...pub, method: 'POST', path: '/public/:slug/bookings', summary: 'Agendamento público (legado)', parse: (b) => b, bodyDoc: docs.booking, status: 201, limit: ipLimit('legacy-book'), handler: c.book },
    { ...pub, method: 'GET', path: '/reservations/:token', limit: ipLimit('legacy-token', 30), summary: 'Consulta reserva por link privado (legado)', handler: c.reservation },
    { ...pub, method: 'POST', path: '/reservations/:token/cancel', limit: ipLimit('legacy-token', 30), summary: 'Cancela reserva por link privado (legado)', handler: c.cancel },
    { ...pub, method: 'GET', path: '/history/:token', limit: ipLimit('legacy-token', 30), summary: 'Histórico do convidado por link privado (legado)', handler: c.history },
  ];
}
