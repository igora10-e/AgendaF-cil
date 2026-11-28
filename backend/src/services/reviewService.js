import { HttpError, notFound } from '../config/errors.js';
import { isUniqueViolation } from '../database/index.js';
import { offset } from '../validators/common.js';
import { audit } from './auditService.js';
import { notifyProvider } from './outboxService.js';
import { requireMembership } from './providerService.js';
import { abbreviate } from './requestService.js';
import { recomputeRating } from './reputationService.js';

export function createReviewService(ctx) {
  const { db } = ctx;
  return {
    /** Apenas o cliente de um atendimento/contrato concluído, uma vez, nunca o próprio prestador. */
    async create(user, data, req) {
      return db.tx(async (t) => {
        const source = data.appointmentId
          ? await t.one(
              `SELECT provider_id FROM appointments WHERE id=$1 AND customer_user_id=$2 AND status='completed' AND contract_id IS NULL`,
              [data.appointmentId, user.id],
            )
          : await t.one(
              `SELECT provider_id FROM contracts WHERE id=$1 AND customer_user_id=$2 AND status='completed'`,
              [data.contractId, user.id],
            );
        if (!source)
          throw new HttpError(403, 'Você só pode avaliar atendimentos seus que foram concluídos.', 'REVIEW_NOT_ELIGIBLE');
        const self = await t.one(
          "SELECT 1 FROM provider_members WHERE provider_id=$1 AND user_id=$2 AND status='active'",
          [source.provider_id, user.id],
        );
        if (self) throw new HttpError(403, 'Não é possível avaliar o próprio perfil.', 'SELF_REVIEW');
        let review;
        try {
          review = await t.one(
            `INSERT INTO reviews(provider_id, customer_user_id, appointment_id, contract_id, rating, comment, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$7) RETURNING id`,
            [source.provider_id, user.id, data.appointmentId ?? null, data.contractId ?? null, data.rating, data.comment, ctx.now()],
          );
        } catch (error) {
          if (isUniqueViolation(error)) throw new HttpError(409, 'Este atendimento já foi avaliado.', 'REVIEW_EXISTS');
          throw error;
        }
        await recomputeRating(t, source.provider_id);
        await notifyProvider(t, ctx, source.provider_id, {
          type: 'review.received',
          title: 'Nova avaliação recebida',
          body: `Você recebeu uma avaliação de ${data.rating} estrela(s).`,
          data: { reviewId: review.id },
          dedupeKey: `review-new:${review.id}`,
        }, 'requests');
        await audit(t, ctx, req, { category: 'business', action: 'review.created', entityType: 'review', entityId: review.id });
        return this.get(review.id, t);
      });
    },

    async get(id, q = db) {
      const row = await q.one(
        `SELECT r.id, r.provider_id AS "providerId", r.rating, r.comment, r.reply, r.replied_at AS "repliedAt",
                r.created_at AS "createdAt", u.name AS author
         FROM reviews r LEFT JOIN users u ON u.id=r.customer_user_id WHERE r.id=$1`,
        [id],
      );
      return row && { ...row, author: abbreviate(row.author ?? 'Cliente') };
    },

    async reply(user, id, reply, req) {
      return db.tx(async (t) => {
        const review = await t.one("SELECT * FROM reviews WHERE id=$1 AND status='visible' FOR UPDATE", [id]);
        if (!review) throw notFound('Avaliação');
        // Dono/gerente (permissão 'team' só é necessária para staff).
        await requireMembership(t, user.id, review.provider_id, 'team');
        if (review.reply) throw new HttpError(409, 'Esta avaliação já foi respondida.', 'ALREADY_REPLIED');
        await t.query('UPDATE reviews SET reply=$2, replied_at=$3, updated_at=$3 WHERE id=$1', [id, reply, ctx.now()]);
        await audit(t, ctx, req, { category: 'business', action: 'review.replied', entityType: 'review', entityId: id });
        return this.get(id, t);
      });
    },

    async listForProvider(providerId, { rating, page, pageSize }) {
      const provider = await db.one("SELECT id, rating_avg::float AS avg, rating_count AS count FROM providers WHERE id=$1 AND status='active'", [providerId]);
      if (!provider) throw notFound('Prestador');
      const params = [providerId, rating ?? null];
      const where = "r.provider_id=$1 AND r.status='visible' AND ($2::int IS NULL OR r.rating=$2)";
      const total = (await db.one(`SELECT count(*)::int n FROM reviews r WHERE ${where}`, params)).n;
      const rows = await db.many(
        `SELECT r.id, r.rating, r.comment, r.reply, r.replied_at AS "repliedAt", r.created_at AS "createdAt", u.name AS author
         FROM reviews r LEFT JOIN users u ON u.id=r.customer_user_id WHERE ${where}
         ORDER BY r.created_at DESC, r.id DESC LIMIT $3 OFFSET $4`,
        [...params, pageSize, offset({ page, pageSize })],
      );
      return {
        rows: rows.map((r) => ({ ...r, author: abbreviate(r.author ?? 'Cliente') })),
        total,
        summary: { average: provider.avg, count: provider.count },
      };
    },

    // ===== Denúncias =====
    async report(user, data, req) {
      const { targetType: type, targetId: id } = data;
      const exists = {
        review: () => db.one('SELECT 1 FROM reviews WHERE id=$1', [id]),
        provider: () => db.one('SELECT 1 FROM providers WHERE id=$1', [id]),
        user: async () => {
          if (id === user.id) throw new HttpError(422, 'Você não pode denunciar a si mesmo.', 'INVALID_TARGET');
          return db.one('SELECT 1 FROM users WHERE id=$1', [id]);
        },
        service: () => db.one('SELECT 1 FROM services WHERE id=$1', [id]),
        request: () => db.one('SELECT 1 FROM service_requests WHERE id=$1', [id]),
        // Mensagem: só quem participa da conversa pode denunciar (evita sondagem de ids).
        message: () =>
          db.one(
            `SELECT 1 FROM messages m JOIN conversations c ON c.id=m.conversation_id
             WHERE m.id=$1 AND (c.customer_user_id=$2 OR EXISTS (
               SELECT 1 FROM provider_members pm WHERE pm.provider_id=c.provider_id AND pm.user_id=$2 AND pm.status='active'))`,
            [id, user.id],
          ),
      }[type];
      if (!(await exists())) throw notFound('Alvo da denúncia');
      try {
        const row = await db.one(
          `INSERT INTO reports(reporter_user_id, target_type, target_id, reason, details, created_at)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, status, created_at AS "createdAt"`,
          [user.id, type, id, data.reason, data.details, ctx.now()],
        );
        await audit(db, ctx, req, { category: 'business', action: 'report.created', entityType: type, entityId: id });
        return row;
      } catch (error) {
        if (isUniqueViolation(error)) throw new HttpError(409, 'Você já denunciou este item e a denúncia está em análise.', 'REPORT_EXISTS');
        throw error;
      }
    },
  };
}
