/**
 * Núcleo de agendamentos (usado pela API legada e pela v1).
 * Concorrência: toda criação/alteração de horário trava a linha da agenda (SELECT ... FOR UPDATE)
 * e a constraint de exclusão `appointments_no_overlap` é a rede de segurança final (23P01 -> 409).
 */
import { randomBytes } from 'node:crypto';
import { HttpError } from '../config/errors.js';
import { addDays, dayKey, parse, stamp } from '../config/time.js';
import { isExclusionViolation, isUniqueViolation } from '../database/index.js';
import { APPOINTMENT_SELECT, LABELS, TRANSITIONS, casefold } from '../models/appointment.js';
import { insideSchedule, weekday } from '../models/schedule.js';
import { enqueueEmail, notifyProvider, notifyUser } from './outboxService.js';
import { recomputeCompleted } from './reputationService.js';

const HOUR = 3_600_000;
const MINUTE = 60_000;
const randomToken = () => randomBytes(32).toString('base64url');

export const SLOT_BUSY = 'Este horário acabou de ser reservado ou bloqueado. Escolha outro.';

export async function recordStatus(q, ctx, entityType, entityId, from, to, actorId = null, note = '') {
  await q.query(
    `INSERT INTO status_history(entity_type, entity_id, from_status, to_status, actor_user_id, note, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [entityType, entityId, from, to, actorId, note, ctx.now()],
  );
}

export async function lockAgenda(q, agendaId, providerId = null) {
  const agenda = await q.one('SELECT * FROM agendas WHERE id=$1 AND active FOR UPDATE', [agendaId]);
  if (!agenda || (providerId && agenda.provider_id !== providerId))
    throw new HttpError(404, 'Agenda não encontrada.', 'NOT_FOUND');
  return agenda;
}

export async function defaultAgenda(q, providerId) {
  const agenda = await q.one('SELECT * FROM agendas WHERE provider_id=$1 AND member_user_id IS NULL AND active', [providerId]);
  if (!agenda) throw new HttpError(404, 'Agenda não encontrada.', 'NOT_FOUND');
  return agenda;
}

export async function pickServices(q, providerId, ids) {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 10 || ids.some((id) => !Number.isSafeInteger(id)))
    throw new HttpError(422, 'Selecione entre 1 e 10 serviços.');
  if (new Set(ids).size !== ids.length) throw new HttpError(422, 'Selecione cada serviço apenas uma vez.');
  const rows = await q.many('SELECT * FROM services WHERE provider_id=$1 AND active AND id = ANY($2::bigint[]) ORDER BY id', [providerId, ids]);
  if (rows.length !== ids.length) throw new HttpError(422, 'Um dos serviços não está disponível.');
  return rows;
}

/** O intervalo está livre (sem atendimento não cancelado nem bloqueio) na agenda? */
export async function isFree(q, agendaId, start, end, excludeId = null) {
  const args = [agendaId, start, end, excludeId];
  const busy = await q.one(
    `SELECT 1 FROM appointments WHERE agenda_id=$1 AND starts_at < $3 AND ends_at > $2 AND status <> 'cancelled'
       AND ($4::bigint IS NULL OR id <> $4) LIMIT 1`,
    args,
  );
  if (busy) return false;
  const block = await q.one('SELECT 1 FROM agenda_blocks WHERE agenda_id=$1 AND starts_at < $3 AND ends_at > $2 LIMIT 1', args.slice(0, 3));
  return !block;
}

export async function slots(q, ctx, { agenda, provider, day, ids }) {
  const selected = await pickServices(q, provider.id, ids);
  const duration = selected.reduce((sum, s) => sum + s.duration_minutes, 0) * MINUTE;
  const schedule = agenda.schedule;
  const base = parse(`${day}T00:00`);
  const currentTime = ctx.now();
  const today = dayKey(currentTime);
  if (day < today || day > addDays(today, 90)) return [];
  const config = schedule[weekday(base)];
  if (!config.enabled) return [];
  let current = parse(`${day}T${config.start}`);
  const finish = parse(`${day}T${config.end}`);
  const ranges = (
    await q.many(
      `SELECT starts_at, ends_at FROM appointments WHERE agenda_id=$1 AND starts_at < $3 AND ends_at > $2 AND status <> 'cancelled'
       UNION ALL SELECT starts_at, ends_at FROM agenda_blocks WHERE agenda_id=$1 AND starts_at < $3 AND ends_at > $2`,
      [agenda.id, base, finish],
    )
  ).map((r) => [new Date(r.starts_at), new Date(r.ends_at)]);
  const cutoff = new Date(currentTime.getTime() + 2 * HOUR);
  const available = [];
  while (current.getTime() + duration <= finish.getTime()) {
    const end = new Date(current.getTime() + duration);
    if (current >= cutoff && insideSchedule(schedule, current, end) && !ranges.some(([a, b]) => current < b && end > a))
      available.push(stamp(current));
    current = new Date(current.getTime() + 15 * MINUTE);
  }
  return available;
}

/** Valida alinhamento de 15 min, antecedência mínima e horizonte de 90 dias. */
export function validateStart(ctx, raw, { minNoticeMs = 2 * HOUR } = {}) {
  const start = parse(raw);
  const local = stamp(start);
  const fraction = String(raw).match(/\.(\d+)/)?.[1];
  if (Number(local.slice(17, 19)) || start.getMilliseconds() || (fraction && /[1-9]/.test(fraction)) || Number(local.slice(14, 16)) % 15)
    throw new HttpError(422, 'O horário deve estar alinhado a intervalos de 15 minutos.');
  const current = ctx.now();
  if (start.getTime() < current.getTime() + minNoticeMs)
    throw new HttpError(422, minNoticeMs ? 'Agende com pelo menos 2 horas de antecedência.' : 'O horário deve estar no futuro.');
  if (dayKey(start) > addDays(dayKey(current), 90)) throw new HttpError(422, 'Agende para os próximos 90 dias.');
  return start;
}

async function resolveClient(t, providerId, contact, userId) {
  if (userId) {
    // Conta autenticada: reutiliza o cadastro já vinculado a ela neste prestador.
    const linked = await t.one('SELECT id FROM provider_clients WHERE provider_id=$1 AND user_id=$2', [providerId, userId]);
    if (linked) return linked.id;
  }
  const matches = await t.many('SELECT * FROM provider_clients WHERE provider_id=$1 AND (email=$2 OR phone=$3)', [providerId, contact.email, contact.phone]);
  if (
    matches.length &&
    (matches.length > 1 ||
      matches[0].email !== contact.email ||
      matches[0].phone !== contact.phone ||
      casefold(matches[0].name) !== casefold(contact.name))
  )
    throw new HttpError(409, 'Já existe um cadastro com estes contatos. Use o mesmo nome, e-mail e telefone do primeiro agendamento ou contate o profissional.', 'CLIENT_CONTACT_CONFLICT');
  if (matches.length) return matches[0].id;
  const created = await t.one(
    'INSERT INTO provider_clients(provider_id, user_id, name, email, phone, history_token, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [providerId, userId, contact.name, contact.email, contact.phone, randomToken(), new Date()],
  );
  return created.id;
}

const whenLabel = (date) => {
  const local = stamp(date);
  return `${local.slice(8, 10)}/${local.slice(5, 7)}/${local.slice(0, 4)} às ${local.slice(11, 16)}`;
};

export async function providerWithOwner(q, providerId) {
  return q.one('SELECT p.*, u.email AS owner_email FROM providers p JOIN users u ON u.id = p.owner_user_id WHERE p.id=$1', [providerId]);
}

/** E-mails (outbox) para cliente e prestador + notificações internas. Mesma transação do evento. */
export async function bookingNotifications(q, ctx, a, provider, label, { dedupe = null } = {}) {
  const publicUrl = ctx.config.publicUrl;
  const when = whenLabel(a.starts_at);
  const historyUrl = a.customer_user_id != null ? `${publicUrl}/cliente` : `${publicUrl}/historico/${a.history_token}`;
  const body = `Olá, ${a.client_name}!\n\nSeu atendimento com ${provider.display_name} está ${label.toLowerCase()}.\nData: ${when}\nServiços: ${a.services
    .map((s) => s.name)
    .join(', ')}\nValor: R$ ${(a.total_cents / 100).toFixed(2)}\n\nConsulte ou cancele: ${publicUrl}/reserva/${a.token}\nSeu histórico: ${historyUrl}\n\nCancelamentos permitidos até 3 horas antes.\nAgenda Fácil`;
  await enqueueEmail(q, ctx, {
    to: a.client_email,
    subject: `Agenda Fácil • ${label} • ${when}`,
    body,
    userId: a.customer_user_id,
    providerId: provider.id,
    dedupeKey: dedupe ? `${dedupe}:client` : null,
  });
  await enqueueEmail(q, ctx, {
    to: provider.owner_email,
    subject: `${label}: ${a.client_name} • ${when}`,
    body: `Cliente: ${a.client_name}\nTelefone: ${a.client_phone}\n${when}\nStatus: ${label}\nPainel: ${publicUrl}/profissional`,
    userId: provider.owner_user_id,
    providerId: provider.id,
    dedupeKey: dedupe ? `${dedupe}:provider` : null,
  });
  const data = { appointmentId: a.id, status: a.status };
  await notifyProvider(q, ctx, provider.id, { type: 'appointment', title: `${label}: ${a.client_name} • ${when}`, body: `Atendimento em ${when}.`, data, email: false }, 'appointments');
  if (a.customer_user_id)
    await notifyUser(q, ctx, a.customer_user_id, { type: 'appointment', title: `${label} • ${provider.display_name}`, body: `Atendimento em ${when}.`, data, email: false });
}

export const fetchAppointment = (q, id, { providerId = null, lock = false } = {}) =>
  q.one(`${APPOINTMENT_SELECT} WHERE a.id=$1 AND ($2::bigint IS NULL OR a.provider_id=$2)${lock ? ' FOR UPDATE OF a' : ''}`, [id, providerId]);

/**
 * Cria um agendamento. `contact` = {name,email,phone}. `status` opcional (padrão: auto_approve).
 */
export async function createAppointment(t, ctx, { provider, agendaId, contact, serviceIds, start: rawStart, notes = '', source = 'online', customerUserId = null, actorUserId = null, status, minNoticeMs, contractId = null }) {
  let contract;
  if (contractId) {
    contract = await t.one('SELECT * FROM contracts WHERE id=$1 AND provider_id=$2 AND customer_user_id=$3 FOR UPDATE', [contractId, provider.id, customerUserId]);
    if (!contract) throw new HttpError(404, 'Contrato não encontrado.', 'NOT_FOUND');
    if (!['awarded', 'in_progress'].includes(contract.status)) throw new HttpError(409, 'Este contrato não está disponível para agendamento.', 'INVALID_TRANSITION');
  }
  const agenda = await lockAgenda(t, agendaId, provider.id);
  const selected = await pickServices(t, provider.id, serviceIds);
  const start = validateStart(ctx, rawStart, { minNoticeMs });
  const end = new Date(start.getTime() + selected.reduce((sum, s) => sum + s.duration_minutes, 0) * MINUTE);
  if (!insideSchedule(agenda.schedule, start, end))
    throw new HttpError(409, 'O atendimento não cabe no expediente ou coincide com um intervalo.', 'OUTSIDE_SCHEDULE');
  if (!(await isFree(t, agenda.id, start, end))) throw new HttpError(409, SLOT_BUSY, 'SLOT_UNAVAILABLE');
  const clientId = await resolveClient(t, provider.id, contact, customerUserId).catch((error) => {
    if (isUniqueViolation(error)) throw new HttpError(409, 'Já existe um cadastro com estes contatos.', 'CLIENT_CONTACT_CONFLICT');
    throw error;
  });
  const snapshot = selected.map((s) => ({ id: s.id, name: s.name, duration: s.duration_minutes, price: (s.price_cents ?? 0) / 100, price_cents: s.price_cents ?? 0, color: s.color }));
  const finalStatus = status ?? (provider.auto_approve ? 'confirmed' : 'pending');
  let id;
  try {
    ({ id } = await t.one(
      `INSERT INTO appointments(provider_id, agenda_id, client_id, customer_user_id, starts_at, ends_at, services, total_cents,
         status, token, notes, source, created_at, updated_at, contract_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13,$14) RETURNING id`,
      [provider.id, agenda.id, clientId, customerUserId, start, end, JSON.stringify(snapshot), contract?.price_cents ?? selected.reduce((s, x) => s + (x.price_cents ?? 0), 0), finalStatus, randomToken(), notes, source, ctx.now(), contractId],
    ));
  } catch (error) {
    if (isExclusionViolation(error)) throw new HttpError(409, SLOT_BUSY, 'SLOT_UNAVAILABLE');
    if (isUniqueViolation(error, 'appointments_active_contract_key')) throw new HttpError(409, 'Este contrato já possui um agendamento. Reagende ou cancele o atual.', 'CONTRACT_ALREADY_SCHEDULED');
    throw error;
  }
  await recordStatus(t, ctx, 'appointment', id, null, finalStatus, actorUserId ?? customerUserId, `Criado (${source})`);
  const row = await fetchAppointment(t, id);
  await bookingNotifications(t, ctx, row, await providerWithOwner(t, provider.id), LABELS[finalStatus]);
  return row;
}

async function onCompleted(t, ctx, row, _actorUserId) {
  if (row.contract_id) return; // A conclusão/receita pertence ao contrato, nunca é contabilizada duas vezes.
  await t.query(
    `INSERT INTO financial_entries(provider_id, appointment_id, description, amount_cents, source, created_at)
     VALUES ($1,$2,$3,$4,'appointment',$5) ON CONFLICT (appointment_id) DO NOTHING`,
    [row.provider_id, row.id, row.services.map((s) => s.name).join(', ').slice(0, 200), row.total_cents, ctx.now()],
  );
  await recomputeCompleted(t, row.provider_id);
}

/** Transição de status (prestador). `providerId` restringe ao dono do recurso (anti-IDOR). */
export async function changeStatus(t, ctx, id, status, { providerId = null, actorUserId = null, reason = '' } = {}) {
  const row = await fetchAppointment(t, id, { providerId, lock: true });
  if (!row) throw new HttpError(404, 'Reserva não encontrada.', 'NOT_FOUND');
  if (status === 'completed' && row.contract_id) throw new HttpError(409, 'Conclua o serviço pela página do contrato vinculado.', 'CONTRACT_COMPLETION_REQUIRED');
  if (!TRANSITIONS[row.status]?.includes(status)) throw new HttpError(409, 'Esta transição de status não é permitida.', 'INVALID_TRANSITION');
  const current = ctx.now();
  if (status === 'completed' && new Date(row.ends_at) > current) throw new HttpError(422, 'Conclua o atendimento apenas após o horário de término.', 'TOO_EARLY');
  if (status === 'absent' && new Date(row.starts_at) > current) throw new HttpError(422, 'Registre ausência apenas após o horário marcado.', 'TOO_EARLY');
  await t.query('UPDATE appointments SET status=$2, cancel_reason=CASE WHEN $2=\'cancelled\' THEN $3 ELSE cancel_reason END, updated_at=$4 WHERE id=$1', [id, status, reason, current]);
  await recordStatus(t, ctx, 'appointment', id, row.status, status, actorUserId, reason);
  const updated = await fetchAppointment(t, id);
  if (status === 'completed') await onCompleted(t, ctx, updated, actorUserId);
  await bookingNotifications(t, ctx, updated, await providerWithOwner(t, updated.provider_id), LABELS[status]);
  return updated;
}

export const canCancel = (row, now) =>
  ['pending', 'confirmed'].includes(row.status) && new Date(row.starts_at) >= new Date(now.getTime() + 3 * HOUR);

/** Cancelamento pelo cliente (por token legado ou por conta). */
export async function cancelByCustomer(t, ctx, id, { token = null, userId = null } = {}) {
  const row = await t.one(`${APPOINTMENT_SELECT} WHERE ${token ? 'a.token=$1' : 'a.id=$1 AND a.customer_user_id=$2'} FOR UPDATE OF a`, token ? [token] : [id, userId]);
  if (!row) throw new HttpError(404, 'Reserva não encontrada.', 'NOT_FOUND');
  if (!['pending', 'confirmed'].includes(row.status)) throw new HttpError(409, 'Esta reserva não pode ser cancelada.', 'INVALID_TRANSITION');
  if (!canCancel(row, ctx.now())) throw new HttpError(422, 'O prazo de cancelamento terminou. Entre em contato com o profissional.', 'CANCEL_WINDOW_CLOSED');
  await t.query("UPDATE appointments SET status='cancelled', updated_at=$2 WHERE id=$1", [row.id, ctx.now()]);
  await recordStatus(t, ctx, 'appointment', row.id, row.status, 'cancelled', userId, 'Cancelado pelo cliente');
  const updated = await fetchAppointment(t, row.id);
  await bookingNotifications(t, ctx, updated, await providerWithOwner(t, row.provider_id), LABELS.cancelled);
  return updated;
}

/** Reagenda mantendo duração e serviços; antiduplicidade na mesma transação. */
export async function reschedule(t, ctx, id, rawStart, { side, userId, providerId = null }) {
  const row = await fetchAppointment(t, id, { providerId, lock: true });
  if (!row || (side === 'customer' && row.customer_user_id !== userId)) throw new HttpError(404, 'Reserva não encontrada.', 'NOT_FOUND');
  if (!['pending', 'confirmed'].includes(row.status)) throw new HttpError(409, 'Este atendimento não pode ser reagendado.', 'INVALID_TRANSITION');
  if (side === 'customer' && !canCancel(row, ctx.now())) throw new HttpError(422, 'O prazo para reagendar terminou. Entre em contato com o profissional.', 'CANCEL_WINDOW_CLOSED');
  const agenda = await lockAgenda(t, row.agenda_id);
  const start = validateStart(ctx, rawStart, { minNoticeMs: side === 'customer' ? 2 * HOUR : 0 });
  const end = new Date(start.getTime() + (new Date(row.ends_at) - new Date(row.starts_at)));
  if (!insideSchedule(agenda.schedule, start, end)) throw new HttpError(409, 'O atendimento não cabe no expediente ou coincide com um intervalo.', 'OUTSIDE_SCHEDULE');
  if (!(await isFree(t, agenda.id, start, end, row.id))) throw new HttpError(409, SLOT_BUSY, 'SLOT_UNAVAILABLE');
  const provider = await providerWithOwner(t, row.provider_id);
  const status = side === 'customer' && !provider.auto_approve ? 'pending' : row.status;
  try {
    await t.query('UPDATE appointments SET starts_at=$2, ends_at=$3, rescheduled_from=$4, status=$5, reminded_at=NULL, updated_at=$6 WHERE id=$1', [row.id, start, end, row.starts_at, status, ctx.now()]);
  } catch (error) {
    if (isExclusionViolation(error)) throw new HttpError(409, SLOT_BUSY, 'SLOT_UNAVAILABLE');
    throw error;
  }
  await recordStatus(t, ctx, 'appointment', row.id, row.status, status, userId, `Reagendado de ${stamp(row.starts_at)}`);
  const updated = await fetchAppointment(t, row.id);
  await bookingNotifications(t, ctx, updated, provider, 'Reagendado');
  return updated;
}

/** Redistribui o atendimento para outra agenda (profissional) do mesmo prestador. */
export async function assign(t, ctx, id, agendaId, { providerId, userId }) {
  const row = await fetchAppointment(t, id, { providerId, lock: true });
  if (!row) throw new HttpError(404, 'Reserva não encontrada.', 'NOT_FOUND');
  if (!['pending', 'confirmed'].includes(row.status)) throw new HttpError(409, 'Este atendimento não pode ser reatribuído.', 'INVALID_TRANSITION');
  const agenda = await lockAgenda(t, agendaId, providerId);
  if (!insideSchedule(agenda.schedule, new Date(row.starts_at), new Date(row.ends_at))) throw new HttpError(409, 'O horário não cabe na jornada do profissional escolhido.', 'OUTSIDE_SCHEDULE');
  if (!(await isFree(t, agenda.id, new Date(row.starts_at), new Date(row.ends_at), row.id))) throw new HttpError(409, SLOT_BUSY, 'SLOT_UNAVAILABLE');
  try {
    await t.query('UPDATE appointments SET agenda_id=$2, updated_at=$3 WHERE id=$1', [row.id, agenda.id, ctx.now()]);
  } catch (error) {
    if (isExclusionViolation(error)) throw new HttpError(409, SLOT_BUSY, 'SLOT_UNAVAILABLE');
    throw error;
  }
  await recordStatus(t, ctx, 'appointment', row.id, row.status, row.status, userId, `Atribuído à agenda ${agenda.id}`);
  return fetchAppointment(t, row.id);
}
