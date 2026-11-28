/** Registro de auditoria (segurança, administração, privacidade). Nunca grave segredos em metadata. */
export async function audit(q, ctx, req, { actorId, category, action, entityType = null, entityId = null, metadata = {} }) {
  await q.query(
    `INSERT INTO audit_logs(actor_user_id, category, action, entity_type, entity_id, metadata, ip, request_id, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      actorId ?? req?.auth?.user.id ?? null,
      category,
      action,
      entityType,
      entityId === null ? null : String(entityId),
      JSON.stringify(metadata),
      req?.ip ?? null,
      req?.id ?? null,
      ctx.now(),
    ],
  );
}
