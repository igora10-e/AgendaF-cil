import { HttpError } from '../config/errors.js';

/** Tabelas explícitas de transição de status (solicitação, proposta, contrato). */
export const TRANSITIONS = {
  request: {
    open: ['awarded', 'cancelled', 'expired'],
    awarded: ['in_progress', 'cancelled'],
    in_progress: ['completed', 'cancelled'],
    completed: [],
    cancelled: [],
    expired: [],
  },
  proposal: {
    sent: ['accepted', 'rejected', 'withdrawn', 'expired'],
    accepted: [],
    rejected: [],
    withdrawn: [],
    expired: [],
  },
  contract: {
    awarded: ['in_progress', 'cancelled'],
    in_progress: ['completed', 'cancelled'],
    completed: [],
    cancelled: [],
  },
};

const TABLE = { request: 'service_requests', proposal: 'proposals', contract: 'contracts' };
const CONTRACT_STAMP = { in_progress: 'started_at', completed: 'completed_at', cancelled: 'cancelled_at' };

export async function addHistory(t, ctx, type, entityId, from, to, actorId, note = '') {
  await t.query(
    `INSERT INTO status_history(entity_type, entity_id, from_status, to_status, actor_user_id, note, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [type, entityId, from, to, actorId ?? null, note, ctx.now()],
  );
}

/** Valida e aplica a transição + histórico. `row` deve ter sido lido com trava (FOR UPDATE). */
export async function transition(t, ctx, type, row, to, actorId, note = '') {
  if (!TRANSITIONS[type][row.status]?.includes(to))
    throw new HttpError(409, `Transição de status não permitida: ${row.status} → ${to}.`, 'INVALID_TRANSITION');
  const now = ctx.now();
  if (type === 'contract')
    await t.query(`UPDATE contracts SET status=$1, ${CONTRACT_STAMP[to]}=$3 WHERE id=$2`, [to, row.id, now]);
  else await t.query(`UPDATE ${TABLE[type]} SET status=$1, updated_at=$3 WHERE id=$2`, [to, row.id, now]);
  await addHistory(t, ctx, type, row.id, row.status, to, actorId, note);
}
