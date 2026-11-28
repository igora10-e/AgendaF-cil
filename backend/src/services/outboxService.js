/**
 * Notificações internas + outbox persistente (e-mail/push) com deduplicação.
 * `q` pode ser o db ou um cliente de transação: assim o evento é gravado na MESMA transação
 * da mudança de estado (padrão outbox), sem envio externo dentro da transação.
 */
export async function enqueueEmail(q, ctx, { to, subject, body, userId = null, providerId = null, dedupeKey = null }) {
  await q.query(
    `INSERT INTO outbox(kind, recipient, subject, body, user_id, provider_id, dedupe_key, next_attempt_at, created_at)
     VALUES ('email',$1,$2,$3,$4,$5,$6,$7,$7) ON CONFLICT (dedupe_key) DO NOTHING`,
    [to, subject, body, userId, providerId, dedupeKey, ctx.now()],
  );
}

/** Notificação interna e, opcionalmente, e-mail para o usuário. */
export async function notifyUser(q, ctx, userId, { type, title, body = '', data = {}, email = true, dedupeKey = null }) {
  await q.query(
    'INSERT INTO notifications(user_id, type, title, body, data, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
    [userId, type, title, body, JSON.stringify(data), ctx.now()],
  );
  if (email) {
    const user = await q.one("SELECT email FROM users WHERE id=$1 AND status='active'", [userId]);
    if (user)
      await enqueueEmail(q, ctx, {
        to: user.email,
        subject: `Agenda Fácil • ${title}`,
        body: `${body}\n\nAcesse: ${ctx.config.publicUrl}\nAgenda Fácil`,
        userId,
        dedupeKey,
      });
  }
}

/** Notifica todos os membros ativos de um prestador (opcionalmente filtrando por permissão). */
export async function notifyProvider(q, ctx, providerId, payload, permission = null) {
  const members = await q.many(
    `SELECT user_id FROM provider_members WHERE provider_id=$1 AND status='active'
       AND (role IN ('owner','manager') OR $2::text IS NULL OR $2 = ANY(permissions))`,
    [providerId, permission],
  );
  for (const member of members)
    await notifyUser(q, ctx, member.user_id, {
      ...payload,
      dedupeKey: payload.dedupeKey ? `${payload.dedupeKey}:u${member.user_id}` : null,
    });
}
