/**
 * Processador do outbox: envia e-mails pendentes com controle de tentativas, backoff exponencial
 * e bloqueio por lease (FOR UPDATE SKIP LOCKED), evitando envio duplicado entre instâncias.
 * Semântica: pelo menos uma vez (uma queda entre o envio e a gravação pode repetir o e-mail).
 */
export async function processOutbox(ctx, { limit = 30 } = {}) {
  const current = ctx.now();
  // Recupera itens presos em "processing" (processo caiu durante o envio).
  await ctx.db.query(
    "UPDATE outbox SET status='failed', last_error='lease expirado' WHERE status='processing' AND locked_until < $1",
    [current],
  );
  const items = await ctx.db.many(
    `UPDATE outbox SET status='processing', attempts=attempts+1, locked_until=$2
     WHERE id IN (SELECT id FROM outbox WHERE status IN ('queued','failed') AND next_attempt_at <= $1
                    AND attempts < max_attempts AND kind='email' ORDER BY id LIMIT $3 FOR UPDATE SKIP LOCKED)
     RETURNING *`,
    [current, new Date(current.getTime() + 120_000), limit],
  );
  let sent = 0;
  for (const item of items) {
    let status = 'local';
    let error = '';
    try {
      if (ctx.mailer) {
        await ctx.mailer.send({ to: item.recipient, subject: item.subject, text: item.body });
        status = 'sent';
      }
    } catch (exc) {
      status = item.attempts >= item.max_attempts ? 'dead' : 'failed';
      error = (exc?.code || exc?.name || 'Error').toString().slice(0, 100);
    }
    if (status === 'sent' || status === 'local') sent++;
    await ctx.db.query(
      `UPDATE outbox SET status=$2, last_error=$3, locked_until=NULL,
         sent_at = CASE WHEN $2 IN ('sent','local') THEN $4::timestamptz ELSE NULL END,
         next_attempt_at = CASE WHEN $2='failed' THEN $5::timestamptz ELSE next_attempt_at END
       WHERE id=$1`,
      [item.id, status, error, ctx.now(), new Date(ctx.now().getTime() + 2 ** item.attempts * 60_000)],
    );
  }
  return { processed: items.length, sent };
}

export default {
  name: 'outbox',
  intervalMs: 30_000,
  run: (ctx) => processOutbox(ctx),
};
