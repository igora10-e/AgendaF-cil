import { stamp } from '../config/time.js';

export const LABELS = {
  pending: 'Pendente',
  confirmed: 'Confirmado',
  completed: 'Concluído',
  cancelled: 'Cancelado',
  absent: 'Ausente',
};

/** Transições permitidas de status de agendamento. */
export const TRANSITIONS = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['completed', 'cancelled', 'absent'],
};

export const APPOINTMENT_SELECT = `SELECT a.*, c.name AS client_name, c.email AS client_email,
  c.phone AS client_phone, c.history_token FROM appointments a JOIN provider_clients c ON c.id = a.client_id`;

export const casefold = (value) => value.toLowerCase().replaceAll('ß', 'ss').replaceAll('ς', 'σ');

/** Formato legado (datas com offset -03:00, valores em reais, ids numéricos). */
export function legacyAppointment(row, privateView = false) {
  const a = {
    id: row.id,
    professional_id: row.provider_id,
    client_id: row.client_id,
    start: stamp(row.starts_at),
    end: stamp(row.ends_at),
    services: row.services,
    total: row.total_cents / 100,
    status: row.status,
    token: row.token,
    notes: row.notes,
    created: stamp(row.created_at),
    reminded: row.reminded_at ? 1 : 0,
    account_id: row.customer_user_id,
    client_name: row.client_name,
    client_email: row.client_email,
    client_phone: row.client_phone,
    history_token: row.history_token,
  };
  if (!privateView) {
    delete a.token;
    delete a.history_token;
  }
  // Conta de cliente nunca recebe a capacidade de histórico de convidado.
  if (a.account_id != null) delete a.history_token;
  delete a.account_id;
  return a;
}

/** Formato v1 (camelCase, instantes em UTC ISO, centavos). */
export function appointmentView(row, { includeClientContact = false } = {}) {
  return {
    id: row.id,
    providerId: row.provider_id,
    contractId: row.contract_id ?? null,
    agendaId: row.agenda_id,
    startsAt: new Date(row.starts_at).toISOString(),
    endsAt: new Date(row.ends_at).toISOString(),
    services: row.services,
    totalCents: row.total_cents,
    status: row.status,
    statusLabel: LABELS[row.status],
    notes: row.notes,
    source: row.source,
    cancelReason: row.cancel_reason,
    createdAt: row.created_at,
    ...(row.provider_name ? { provider: { id: row.provider_id, name: row.provider_name, slug: row.provider_slug } } : {}),
    ...(includeClientContact
      ? { client: { id: row.client_id, name: row.client_name, email: row.client_email, phone: row.client_phone } }
      : { client: { name: row.client_name } }),
  };
}
