import { HttpError } from '../config/errors.js';
import { parse } from '../config/time.js';
import { isUniqueViolation } from '../database/index.js';
import { insideSchedule } from '../models/schedule.js';
import { audit } from './auditService.js';
import { isFree, lockAgenda } from './bookingService.js';
import { defaultSchedule, requireMembership } from './providerService.js';

const agendaView = (a) => ({
  id: a.id,
  providerId: a.provider_id,
  memberUserId: a.member_user_id,
  name: a.name,
  schedule: a.schedule,
  timezone: a.timezone,
  active: a.active,
});
const blockView = (b) => ({
  id: b.id,
  agendaId: b.agenda_id,
  startsAt: new Date(b.starts_at).toISOString(),
  endsAt: new Date(b.ends_at).toISOString(),
  reason: b.reason,
  kind: b.kind,
});

export function createAgendaService(ctx) {
  const { db } = ctx;

  /** Carrega a agenda e exige que o usuário seja membro (com permissão) do prestador dono. */
  async function authorized(q, userId, agendaId, permission) {
    const agenda = await q.one('SELECT * FROM agendas WHERE id=$1', [agendaId]);
    if (!agenda) throw new HttpError(404, 'Agenda não encontrada.', 'NOT_FOUND');
    await requireMembership(q, userId, agenda.provider_id, permission);
    return agenda;
  }

  return {
    async listAgendas(userId, providerId) {
      await requireMembership(db, userId, providerId);
      return (await db.many('SELECT * FROM agendas WHERE provider_id=$1 AND active ORDER BY member_user_id NULLS FIRST, id', [providerId])).map(agendaView);
    },

    async createAgenda(req, providerId, body) {
      return db.tx(async (t) => {
        await requireMembership(t, req.auth.user.id, providerId, 'team');
        const provider = await t.one('SELECT kind FROM providers WHERE id=$1', [providerId]);
        if (provider.kind !== 'company') throw new HttpError(409, 'Apenas empresas possuem agendas por profissional.', 'NOT_A_COMPANY');
        const member = await t.one("SELECT 1 FROM provider_members WHERE provider_id=$1 AND user_id=$2 AND status='active'", [providerId, body.memberUserId]);
        if (!member) throw new HttpError(422, 'O profissional informado não é membro ativo da empresa.', 'NOT_A_MEMBER');
        try {
          const row = await t.one('INSERT INTO agendas(provider_id, member_user_id, name, schedule, created_at) VALUES ($1,$2,$3,$4,$5) RETURNING *', [providerId, body.memberUserId, body.name, JSON.stringify(body.schedule?.days ?? defaultSchedule()), ctx.now()]);
          await audit(t, ctx, req, { category: 'business', action: 'agenda.created', entityType: 'agenda', entityId: row.id });
          return agendaView(row);
        } catch (error) {
          if (isUniqueViolation(error)) throw new HttpError(409, 'Este profissional já possui uma agenda.', 'AGENDA_EXISTS');
          throw error;
        }
      });
    },

    async getAgenda(userId, agendaId) {
      return agendaView(await authorized(db, userId, agendaId));
    },

    /** Horários de trabalho e intervalos. Recusa se houver reservas futuras fora da nova jornada. */
    async updateSchedule(userId, agendaId, days) {
      return db.tx(async (t) => {
        await authorized(t, userId, agendaId, 'agenda');
        await lockAgenda(t, agendaId);
        const upcoming = await t.many("SELECT starts_at, ends_at FROM appointments WHERE agenda_id=$1 AND status IN ('pending','confirmed') AND ends_at>$2", [agendaId, ctx.now()]);
        if (upcoming.some((r) => !insideSchedule(days, new Date(r.starts_at), new Date(r.ends_at))))
          throw new HttpError(409, 'A nova jornada conflita com reservas existentes. Ajuste ou cancele essas reservas primeiro.', 'SCHEDULE_CONFLICT');
        return agendaView(await t.one('UPDATE agendas SET schedule=$2 WHERE id=$1 RETURNING *', [agendaId, JSON.stringify(days)]));
      });
    },

    async listBlocks(userId, agendaId) {
      await authorized(db, userId, agendaId);
      return (await db.many('SELECT * FROM agenda_blocks WHERE agenda_id=$1 AND ends_at>$2 ORDER BY starts_at', [agendaId, ctx.now()])).map(blockView);
    },

    /** Bloqueio/férias/feriado. `agendaIds` > 1 aplica a todas as agendas (tudo ou nada). */
    async createBlocks(userId, agendaIds, body, { providerId }) {
      const start = parse(body.startsAt);
      const end = parse(body.endsAt);
      if (end <= ctx.now()) throw new HttpError(422, 'Informe um período futuro válido.', 'VALIDATION_ERROR');
      return db.tx(async (t) => {
        const ids = [...agendaIds].sort((a, b) => a - b);
        const created = [];
        for (const agendaId of ids) {
          const agenda = await lockAgenda(t, agendaId, providerId);
          void agenda;
          if (!(await isFree(t, agendaId, start, end)))
            throw new HttpError(409, 'O bloqueio conflita com um agendamento ou bloqueio existente.', 'BLOCK_CONFLICT');
          created.push(await t.one('INSERT INTO agenda_blocks(agenda_id, starts_at, ends_at, reason, kind, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [agendaId, start, end, body.reason, body.kind, userId, ctx.now()]));
        }
        return created.map(blockView);
      });
    },

    async blockTargets(userId, agendaId) {
      const agenda = await authorized(db, userId, agendaId, 'agenda');
      return { agendaIds: [agenda.id], providerId: agenda.provider_id };
    },

    async providerBlockTargets(userId, providerId) {
      await requireMembership(db, userId, providerId, 'agenda');
      const rows = await db.many('SELECT id FROM agendas WHERE provider_id=$1 AND active', [providerId]);
      return { agendaIds: rows.map((r) => r.id), providerId };
    },

    async deleteBlock(userId, agendaId, blockId) {
      await authorized(db, userId, agendaId, 'agenda');
      const result = await db.query('DELETE FROM agenda_blocks WHERE id=$1 AND agenda_id=$2', [blockId, agendaId]);
      if (!result.rowCount) throw new HttpError(404, 'Bloqueio não encontrado.', 'NOT_FOUND');
    },
  };
}
