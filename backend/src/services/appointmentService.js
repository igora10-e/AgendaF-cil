/** Camada v1 de agendamentos: autorização por objeto (cliente/membro do prestador) + núcleo bookingService. */
import { HttpError } from '../config/errors.js';
import { APPOINTMENT_SELECT, appointmentView } from '../models/appointment.js';
import { assign, cancelByCustomer, changeStatus, createAppointment, defaultAgenda, fetchAppointment, reschedule, slots } from './bookingService.js';
import { requireMembership } from './providerService.js';

const NOT_FOUND = () => new HttpError(404, 'Agendamento não encontrado.', 'NOT_FOUND');

export function createAppointmentService(ctx) {
  const { db } = ctx;

  async function activeProvider(q, providerId) {
    const p = await q.one("SELECT p.* FROM providers p JOIN users u ON u.id=p.owner_user_id WHERE p.id=$1 AND p.status='active' AND u.status='active'", [providerId]);
    if (!p) throw new HttpError(404, 'Prestador não encontrado.', 'NOT_FOUND');
    return p;
  }
  async function agendaFor(q, provider, agendaId) {
    if (!agendaId) return defaultAgenda(q, provider.id);
    const a = await q.one('SELECT * FROM agendas WHERE id=$1 AND provider_id=$2 AND active', [agendaId, provider.id]);
    if (!a) throw new HttpError(404, 'Agenda não encontrada.', 'NOT_FOUND');
    return a;
  }

  /** Papel do usuário no agendamento: 'customer', 'provider' (membro com permissão) ou 404. */
  async function access(q, user, row, permission = 'appointments') {
    if (!row) throw NOT_FOUND();
    if (row.customer_user_id === user.id) return 'customer';
    try {
      await requireMembership(q, user.id, row.provider_id, permission);
      return 'provider';
    } catch (error) {
      if (error.status === 403) throw error;
      throw NOT_FOUND();
    }
  }

  async function page(where, params, { page: p, pageSize }, joinProvider) {
    const total = (await db.one(`SELECT count(*)::int AS n FROM appointments a WHERE ${where}`, params)).n;
    const rows = await db.many(
      `SELECT a.*, c.name AS client_name, c.email AS client_email, c.phone AS client_phone
         ${joinProvider ? ', p.display_name AS provider_name, p.slug AS provider_slug' : ''}
       FROM appointments a JOIN provider_clients c ON c.id=a.client_id
         ${joinProvider ? 'JOIN providers p ON p.id=a.provider_id' : ''}
       WHERE ${where} ORDER BY a.starts_at DESC, a.id DESC LIMIT ${pageSize} OFFSET ${(p - 1) * pageSize}`,
      params,
    );
    return { rows, total };
  }
  function filters(base, params, q) {
    let where = base;
    if (q.status) where += ` AND a.status=$${params.push(q.status)}`;
    if (q.from) where += ` AND a.starts_at>=$${params.push(new Date(`${q.from}T00:00:00-03:00`))}`;
    if (q.to) where += ` AND a.starts_at<$${params.push(new Date(new Date(`${q.to}T00:00:00-03:00`).getTime() + 86_400_000))}`;
    if (q.agendaId) where += ` AND a.agenda_id=$${params.push(q.agendaId)}`;
    return where;
  }

  return {
    async slots({ providerId, agendaId, day, serviceIds }) {
      const provider = await activeProvider(db, providerId);
      const agenda = await agendaFor(db, provider, agendaId);
      return { providerId, agendaId: agenda.id, day, slots: await slots(db, ctx, { agenda, provider, day, ids: serviceIds }) };
    },

    /** Agendamento online pelo cliente autenticado (contato = dados da conta). */
    book: (req, body) =>
      db.tx(async (t) => {
        const user = req.auth.user;
        const provider = await activeProvider(t, body.providerId);
        const own = await t.one("SELECT 1 FROM provider_members WHERE provider_id=$1 AND user_id=$2 AND status='active'", [provider.id, user.id]);
        if (own) throw new HttpError(403, 'Você não pode agendar serviços do seu próprio perfil.', 'SELF_BOOKING');
        const phone = body.phone ?? user.phone;
        if (!phone) throw new HttpError(422, [{ field: 'body.phone', message: 'Informe um telefone de contato.' }], 'VALIDATION_ERROR');
        const agenda = await agendaFor(t, provider, body.agendaId);
        if (!body.contractId && await t.one("SELECT 1 FROM services WHERE id=ANY($1::bigint[]) AND provider_id=$2 AND price_type='quote'", [body.serviceIds, provider.id]))
          throw new HttpError(422, 'Aceite uma proposta antes de agendar um serviço sob orçamento.', 'QUOTE_REQUIRES_CONTRACT');
        const row = await createAppointment(t, ctx, { provider, agendaId: agenda.id, contact: { name: user.name, email: user.email, phone }, serviceIds: body.serviceIds, start: body.startsAt, notes: body.notes, source: 'online', customerUserId: user.id, contractId: body.contractId });
        return appointmentView(row);
      }),

    /** Agendamento manual pelo prestador (sem antecedência mínima). */
    bookManual: (req, providerId, body) =>
      db.tx(async (t) => {
        await requireMembership(t, req.auth.user.id, providerId, 'appointments');
        const provider = await t.one('SELECT * FROM providers WHERE id=$1', [providerId]);
        const agenda = await agendaFor(t, provider, body.agendaId);
        const row = await createAppointment(t, ctx, { provider, agendaId: agenda.id, contact: body.client, serviceIds: body.serviceIds, start: body.startsAt, notes: body.notes, source: 'manual', actorUserId: req.auth.user.id, status: body.status, minNoticeMs: 0 });
        return appointmentView(row, { includeClientContact: true });
      }),

    async listMine(user, query) {
      const params = [user.id];
      const { rows, total } = await page(filters('a.customer_user_id=$1', params, query), params, query, true);
      return { rows: rows.map((r) => appointmentView(r)), total };
    },

    async listForProvider(user, providerId, query) {
      await requireMembership(db, user.id, providerId, 'appointments');
      const params = [providerId];
      const { rows, total } = await page(filters('a.provider_id=$1', params, query), params, query, false);
      return { rows: rows.map((r) => appointmentView(r, { includeClientContact: true })), total };
    },

    async get(user, id) {
      const row = await fetchAppointment(db, id);
      const side = await access(db, user, row);
      const full = await db.one(`${APPOINTMENT_SELECT.replace('SELECT a.*', 'SELECT a.*, p.display_name AS provider_name, p.slug AS provider_slug')} JOIN providers p ON p.id=a.provider_id WHERE a.id=$1`, [id]);
      return { ...appointmentView(full, { includeClientContact: side === 'provider' }), side };
    },

    async history(user, id) {
      await access(db, user, await fetchAppointment(db, id));
      return (await db.many('SELECT from_status AS "from", to_status AS "to", actor_user_id AS "actorUserId", note, created_at AS "at" FROM status_history WHERE entity_type=\'appointment\' AND entity_id=$1 ORDER BY id', [id]));
    },

    /** Ação do prestador: confirm | decline | complete | no-show (mapeadas em status). */
    providerAction: (req, id, status, reason = '') =>
      db.tx(async (t) => {
        const row = await fetchAppointment(t, id);
        if ((await access(t, req.auth.user, row)) !== 'provider') throw new HttpError(403, 'Apenas o prestador pode executar esta ação.', 'FORBIDDEN');
        return appointmentView(await changeStatus(t, ctx, id, status, { providerId: row.provider_id, actorUserId: req.auth.user.id, reason }), { includeClientContact: true });
      }),

    /** Cancelamento: cliente (prazo ≥ 3h) ou prestador (qualquer momento permitido pela transição). */
    cancel: (req, id, reason = '') =>
      db.tx(async (t) => {
        const row = await fetchAppointment(t, id);
        const side = await access(t, req.auth.user, row);
        if (side === 'customer') return appointmentView(await cancelByCustomer(t, ctx, id, { userId: req.auth.user.id }));
        return appointmentView(await changeStatus(t, ctx, id, 'cancelled', { providerId: row.provider_id, actorUserId: req.auth.user.id, reason }), { includeClientContact: true });
      }),

    reschedule: (req, id, startsAt) =>
      db.tx(async (t) => {
        const row = await fetchAppointment(t, id);
        const side = await access(t, req.auth.user, row);
        return appointmentView(await reschedule(t, ctx, id, startsAt, { side, userId: req.auth.user.id, providerId: side === 'provider' ? row.provider_id : null }), { includeClientContact: side === 'provider' });
      }),

    /** Distribui o atendimento entre profissionais da empresa (permissão `agenda`). */
    assign: (req, id, agendaId) =>
      db.tx(async (t) => {
        const row = await fetchAppointment(t, id);
        if (!row) throw NOT_FOUND();
        try {
          await requireMembership(t, req.auth.user.id, row.provider_id, 'agenda');
        } catch (error) {
          if (error.status === 404) throw NOT_FOUND();
          throw error;
        }
        return appointmentView(await assign(t, ctx, id, agendaId, { providerId: row.provider_id, userId: req.auth.user.id }), { includeClientContact: true });
      }),
  };
}
