/**
 * Lembretes de atendimento: confirmados que começam nas próximas 24h. Marca reminded_at na mesma
 * transação em que grava o outbox (dedupeKey por atendimento) => nunca duplica, mesmo com 2 instâncias.
 */
import { APPOINTMENT_SELECT } from '../models/appointment.js';
import { bookingNotifications, providerWithOwner } from '../services/bookingService.js';

export async function sendReminders(ctx, { limit = 100 } = {}) {
  const current = ctx.now();
  return ctx.db.tx(async (t) => {
    const rows = await t.many(
      `${APPOINTMENT_SELECT} WHERE a.status='confirmed' AND a.reminded_at IS NULL AND a.starts_at > $1 AND a.starts_at <= $2
       ORDER BY a.starts_at LIMIT ${Number(limit)} FOR UPDATE OF a SKIP LOCKED`,
      [current, new Date(current.getTime() + 24 * 3_600_000)],
    );
    for (const a of rows) {
      await bookingNotifications(t, ctx, a, await providerWithOwner(t, a.provider_id), 'Lembrete de atendimento', { dedupe: `reminder:${a.id}:${new Date(a.starts_at).getTime()}` });
      await t.query('UPDATE appointments SET reminded_at=$2 WHERE id=$1', [a.id, current]);
    }
    return { reminded: rows.length };
  });
}

export default { name: 'reminders', intervalMs: 5 * 60_000, run: (ctx) => sendReminders(ctx) };
