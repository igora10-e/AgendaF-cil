import { HttpError } from '../config/errors.js';
import { verifyPassword } from '../utils/password.js';
import { audit } from './auditService.js';

export function createPrivacyService(ctx) {
  const { db, config } = ctx;

  return {
    /** Exportação dos dados do próprio usuário. Sem hashes, tokens ou dados de terceiros. */
    async exportData(userId, req) {
      const one = (sql) => db.one(sql, [userId]);
      const many = (sql) => db.many(sql, [userId]);
      const data = {
        generatedAt: ctx.now().toISOString(),
        profile: await one(
          `SELECT id, name, email, phone, status, email_verified_at AS "emailVerifiedAt", created_at AS "createdAt" FROM users WHERE id=$1`,
        ),
        roles: (await many('SELECT role FROM user_roles WHERE user_id=$1')).map((r) => r.role),
        linkedIdentities: (await many('SELECT provider, email, created_at AS "createdAt" FROM auth_identities WHERE user_id=$1')),
        consents: await many(`SELECT purpose, version, granted_at AS "grantedAt", revoked_at AS "revokedAt" FROM consents WHERE user_id=$1 ORDER BY id`),
        providers: await many(
          `SELECT p.id, p.kind, p.slug, p.display_name AS "displayName", p.legal_name AS "legalName", p.bio, p.city, p.state, p.status, m.role AS "memberRole"
           FROM provider_members m JOIN providers p ON p.id=m.provider_id WHERE m.user_id=$1 AND m.status='active'`,
        ),
        serviceRequests: await many(
          `SELECT id, title, description, city, state, region, status, budget_min_cents AS "budgetMinCents", budget_max_cents AS "budgetMaxCents", created_at AS "createdAt"
           FROM service_requests WHERE customer_user_id=$1 ORDER BY id`,
        ),
        proposalsSent: await many(
          `SELECT id, request_id AS "requestId", provider_id AS "providerId", price_cents AS "priceCents", execution_days AS "executionDays", conditions, status, created_at AS "createdAt"
           FROM proposals WHERE author_user_id=$1 ORDER BY id`,
        ),
        contracts: await many(
          `SELECT c.id, c.request_id AS "requestId", c.provider_id AS "providerId", c.price_cents AS "priceCents", c.status, c.created_at AS "createdAt"
           FROM contracts c WHERE c.customer_user_id=$1 OR c.provider_id IN (SELECT provider_id FROM provider_members WHERE user_id=$1 AND status='active') ORDER BY c.id`,
        ),
        appointments: await many(
          `SELECT a.id, a.provider_id AS "providerId", a.starts_at AS "startsAt", a.ends_at AS "endsAt", a.services, a.total_cents AS "totalCents", a.status, a.notes, a.created_at AS "createdAt"
           FROM appointments a WHERE a.customer_user_id=$1 ORDER BY a.id`,
        ),
        reviewsWritten: await many(`SELECT id, provider_id AS "providerId", rating, comment, status, created_at AS "createdAt" FROM reviews WHERE customer_user_id=$1 ORDER BY id`),
        messagesSent: await many(`SELECT id, conversation_id AS "conversationId", body, created_at AS "createdAt" FROM messages WHERE sender_user_id=$1 ORDER BY id`),
        favorites: await many('SELECT provider_id AS "providerId", created_at AS "createdAt" FROM favorites WHERE user_id=$1'),
        dataRequests: await many(`SELECT id, kind, status, requested_at AS "requestedAt", scheduled_for AS "scheduledFor", processed_at AS "processedAt" FROM data_requests WHERE user_id=$1 ORDER BY id`),
      };
      await audit(db, ctx, req, { actorId: userId, category: 'privacy', action: 'data.exported', entityType: 'user', entityId: userId });
      return data;
    },

    listConsents: (userId) =>
      db.many(`SELECT purpose, version, granted_at AS "grantedAt", revoked_at AS "revokedAt" FROM consents WHERE user_id=$1 ORDER BY id`, [userId]),

    async grantConsent(userId, purpose, version, req) {
      await db.tx(async (t) => {
        await t.query(
          'INSERT INTO consents(user_id, purpose, version, granted_at) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, purpose) WHERE revoked_at IS NULL DO NOTHING',
          [userId, purpose, version, ctx.now()],
        );
        await audit(t, ctx, req, { actorId: userId, category: 'privacy', action: 'consent.granted', metadata: { purpose, version } });
      });
      return { purpose, granted: true };
    },

    async revokeConsent(userId, purpose, req) {
      await db.tx(async (t) => {
        const result = await t.query('UPDATE consents SET revoked_at=$3 WHERE user_id=$1 AND purpose=$2 AND revoked_at IS NULL', [userId, purpose, ctx.now()]);
        if (!result.rowCount) throw new HttpError(404, 'Consentimento ativo não encontrado.', 'NOT_FOUND');
        await audit(t, ctx, req, { actorId: userId, category: 'privacy', action: 'consent.revoked', metadata: { purpose } });
      });
    },

    deletionStatus: (userId) =>
      db.one(
        `SELECT id, status, requested_at AS "requestedAt", scheduled_for AS "scheduledFor" FROM data_requests
         WHERE user_id=$1 AND kind='deletion' ORDER BY id DESC LIMIT 1`,
        [userId],
      ),

    async requestDeletion(auth, { password }, req) {
      const user = await db.one('SELECT * FROM users WHERE id=$1', [auth.user.id]);
      if (user.password_hash && !(await verifyPassword(password ?? '', user.password_hash, config)).ok)
        throw new HttpError(403, 'Senha incorreta.', 'INVALID_CURRENT_PASSWORD');
      return db.tx(async (t) => {
        const current = ctx.now();
        const scheduled = new Date(current.getTime() + config.deletionGraceDays * 86_400_000);
        if (await t.one("SELECT 1 FROM data_requests WHERE user_id=$1 AND kind='deletion' AND status='requested'", [user.id]))
          throw new HttpError(409, 'Já existe uma solicitação de exclusão em andamento.', 'DELETION_ALREADY_REQUESTED');
        const row = await t.one(
          `INSERT INTO data_requests(user_id, kind, requested_at, scheduled_for) VALUES ($1,'deletion',$2,$3)
           RETURNING id, status, requested_at AS "requestedAt", scheduled_for AS "scheduledFor"`,
          [user.id, current, scheduled],
        );
        await t.query("UPDATE users SET status='deactivated', deactivated_at=$2, deletion_requested_at=$2, updated_at=$2 WHERE id=$1", [user.id, current]);
        await t.query("UPDATE sessions SET revoked_at=$2, revoked_reason='deletion_requested' WHERE user_id=$1 AND revoked_at IS NULL", [user.id, current]);
        await t.query("UPDATE providers SET status='hidden' WHERE owner_user_id=$1 AND status='active'", [user.id]);
        await audit(t, ctx, req, { actorId: user.id, category: 'privacy', action: 'deletion.requested', metadata: { scheduledFor: scheduled.toISOString() } });
        return row;
      });
    },

    async cancelDeletion(userId, req) {
      await db.tx(async (t) => {
        const result = await t.query("UPDATE data_requests SET status='cancelled', processed_at=$2 WHERE user_id=$1 AND kind='deletion' AND status='requested'", [userId, ctx.now()]);
        if (!result.rowCount) throw new HttpError(404, 'Nenhuma solicitação de exclusão em andamento.', 'NOT_FOUND');
        await t.query("UPDATE users SET deletion_requested_at=NULL, status='active', deactivated_at=NULL WHERE id=$1 AND status IN ('deactivated','active')", [userId]);
        await t.query("UPDATE providers SET status='active' WHERE owner_user_id=$1 AND status='hidden'", [userId]);
        await audit(t, ctx, req, { actorId: userId, category: 'privacy', action: 'deletion.cancelled' });
      });
    },
  };
}
