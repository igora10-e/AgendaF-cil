import { audit } from '../services/auditService.js';
import { createStorage } from '../utils/storage.js';

const DAY = 86_400_000;

/** Anonimiza um usuário (mantém integridade referencial de avaliações, atendimentos e finanças). */
export async function anonymizeUser(t, ctx, userId) {
  const current = ctx.now();
  await t.query(
    `UPDATE users SET name='Usuário removido', email='removido-'||id||'@anonimizado.invalid', phone=NULL,
       password_hash=NULL, password_algo=NULL, status='deleted', status_reason=NULL, avatar_file_id=NULL,
       anonymized_at=$2, updated_at=$2 WHERE id=$1`,
    [userId, current],
  );
  await t.query("UPDATE sessions SET revoked_at=$2, revoked_reason='anonymized' WHERE user_id=$1 AND revoked_at IS NULL", [userId, current]);
  await t.query('DELETE FROM auth_identities WHERE user_id=$1', [userId]);
  await t.query('DELETE FROM auth_tokens WHERE user_id=$1', [userId]);
  await t.query('DELETE FROM notifications WHERE user_id=$1', [userId]);
  await t.query('DELETE FROM favorites WHERE user_id=$1', [userId]);
  await t.query('DELETE FROM outbox WHERE user_id=$1', [userId]);
  await t.query("UPDATE consents SET revoked_at=COALESCE(revoked_at,$2) WHERE user_id=$1", [userId, current]);
  // Contatos mantidos por prestadores sobre este usuário
  await t.query(
    `UPDATE provider_clients SET name='Cliente removido', email='removido-'||id||'@anonimizado.invalid', phone='removido-'||id, user_id=NULL WHERE user_id=$1`,
    [userId],
  );
  await t.query("UPDATE appointments SET notes='' WHERE customer_user_id=$1", [userId]);
  await t.query("UPDATE messages SET body='[mensagem removida]' WHERE sender_user_id=$1", [userId]);
  // Perfis de prestador do usuário: ocultos e sem dados de contato/identificação
  await t.query(
    `UPDATE providers SET status='hidden', public_phone='', show_phone=false, contact_links='{}', photo='', avatar_file_id=NULL, cover_file_id=NULL,
       bio='', headline='', specialties='{}',
       display_name=CASE WHEN kind='individual' THEN 'Prestador removido' ELSE display_name END,
       slug=CASE WHEN kind='individual' THEN 'removido-'||id ELSE slug END,
       search_text='', updated_at=$2 WHERE owner_user_id=$1`,
    [userId, current],
  );
  // Arquivos do usuário (inclui documentos privados): marca como removidos e apaga do storage, se disponível
  const files = await t.many('UPDATE files SET deleted_at=$2 WHERE owner_user_id=$1 AND deleted_at IS NULL RETURNING storage_key', [userId, current]);
  return files.map((f) => f.storage_key);
}

export async function runRetention(ctx) {
  const { db, config } = ctx;
  const current = ctx.now();
  const result = { anonymized: 0, loginAttempts: 0, idempotencyKeys: 0, authTokens: 0, sessions: 0, outbox: 0 };

  const due = await db.many(
    `SELECT id, user_id FROM data_requests WHERE kind='deletion' AND status='requested' AND scheduled_for <= $1 ORDER BY id LIMIT 50`,
    [current],
  );
  for (const request of due) {
    const keys = await db.tx(async (t) => {
      const user = await t.one('SELECT deletion_requested_at FROM users WHERE id=$1 FOR UPDATE', [request.user_id]);
      if (!user?.deletion_requested_at) {
        await t.query("UPDATE data_requests SET status='cancelled', processed_at=$2 WHERE id=$1", [request.id, current]);
        return [];
      }
      const storageKeys = await anonymizeUser(t, ctx, request.user_id);
      await t.query("UPDATE data_requests SET status='completed', processed_at=$2, note='anonimizado' WHERE id=$1", [request.id, current]);
      await audit(t, ctx, null, { actorId: null, category: 'privacy', action: 'account.anonymized', entityType: 'user', entityId: request.user_id });
      return storageKeys;
    });
    result.anonymized += 1;
    // Remoção física fora da transação (best-effort; o registro já está marcado como removido)
    const storage = ctx.storage ?? (keys.length ? createStorage(config) : null);
    for (const key of keys) {
      try {
        await storage.delete(key);
      } catch (error) {
        ctx.logger.warn('Falha ao remover arquivo do storage', { error: error?.message });
      }
    }
  }

  const ago = (days) => new Date(current.getTime() - days * DAY);
  result.loginAttempts = (await db.query('DELETE FROM login_attempts WHERE created_at < $1', [ago(config.loginAttemptsRetentionDays)])).rowCount;
  result.idempotencyKeys = (await db.query('DELETE FROM idempotency_keys WHERE created_at < $1', [ago(1)])).rowCount;
  result.authTokens = (await db.query('DELETE FROM auth_tokens WHERE (used_at IS NOT NULL AND used_at < $1) OR expires_at < $1', [ago(7)])).rowCount;
  result.sessions = (await db.query('DELETE FROM sessions WHERE expires_at < $1 OR (revoked_at IS NOT NULL AND revoked_at < $1)', [ago(30)])).rowCount;
  result.outbox = (await db.query("DELETE FROM outbox WHERE status IN ('sent','local','dead') AND created_at < $1", [ago(90)])).rowCount;
  return result;
}

export default { name: 'retention', intervalMs: 3_600_000, run: runRetention };
