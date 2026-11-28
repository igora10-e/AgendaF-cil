import { HttpError, notFound } from '../config/errors.js';
import { isUniqueViolation } from '../database/index.js';
import { offset } from '../validators/common.js';
import { escapeLike } from '../utils/text.js';
import { paged } from '../utils/routes.js';
import { audit } from './auditService.js';
import { notifyUser } from './outboxService.js';
import { recomputeRating } from './reputationService.js';

export function createAdminService(ctx) {
  const { db } = ctx;
  const log = (q, req, action, entityType, entityId, metadata = {}) =>
    audit(q, ctx, req, { category: 'admin', action, entityType, entityId, metadata });

  async function revokeSessions(q, userId, why) {
    await q.query("UPDATE sessions SET revoked_at=$2, revoked_reason=$3 WHERE user_id=$1 AND revoked_at IS NULL", [userId, ctx.now(), why]);
  }

  async function suspendUser(q, req, userId, reason) {
    const target = await q.one('SELECT id, status FROM users WHERE id=$1 FOR UPDATE', [userId]);
    if (!target) throw notFound('Usuário');
    if (target.id === req.auth.user.id) throw new HttpError(409, 'Você não pode suspender a si mesmo.', 'CANNOT_SUSPEND_SELF');
    const isAdmin = await q.one("SELECT 1 FROM user_roles WHERE user_id=$1 AND role='admin'", [userId]);
    if (isAdmin) throw new HttpError(409, 'Revogue o papel de administrador antes de suspender.', 'CANNOT_SUSPEND_ADMIN');
    if (target.status === 'deleted') throw new HttpError(409, 'Conta já removida.', 'INVALID_STATE');
    await q.query("UPDATE users SET status='suspended', status_reason=$2, updated_at=$3 WHERE id=$1", [userId, reason, ctx.now()]);
    await revokeSessions(q, userId, 'suspended');
    await q.query("UPDATE providers SET status='suspended' WHERE owner_user_id=$1 AND status='active'", [userId]);
    await log(q, req, 'user.suspended', 'user', userId, { reason });
  }

  async function setProviderStatus(q, req, providerId, status, reason) {
    const row = await q.one('UPDATE providers SET status=$2, updated_at=$3 WHERE id=$1 RETURNING id, status', [providerId, status, ctx.now()]);
    if (!row) throw notFound('Prestador');
    await log(q, req, `provider.${status}`, 'provider', providerId, { reason: reason ?? null });
    return row;
  }

  async function moderateReview(q, req, reviewId, action, reason) {
    const status = { hide: 'hidden', restore: 'visible', remove: 'removed' }[action];
    const review = await q.one('SELECT id, provider_id, status FROM reviews WHERE id=$1 FOR UPDATE', [reviewId]);
    if (!review) throw notFound('Avaliação');
    if (review.status === 'removed' && action !== 'restore') throw new HttpError(409, 'Avaliação já removida.', 'INVALID_STATE');
    await q.query('UPDATE reviews SET status=$2, updated_at=$3 WHERE id=$1', [reviewId, status, ctx.now()]);
    await recomputeRating(q, review.provider_id);
    await log(q, req, `review.${action}`, 'review', reviewId, { reason });
    return { id: reviewId, status };
  }

  return {
    // ===== Usuários =====
    async listUsers(query) {
      const where = ['true'];
      const args = [];
      if (query.q) {
        args.push(`%${escapeLike(query.q.toLowerCase())}%`);
        where.push(`(lower(u.name) LIKE $${args.length} OR lower(u.email) LIKE $${args.length})`);
      }
      if (query.status) {
        args.push(query.status);
        where.push(`u.status=$${args.length}`);
      }
      if (query.role) {
        args.push(query.role);
        where.push(`EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role=$${args.length})`);
      }
      const total = (await db.one(`SELECT count(*)::int n FROM users u WHERE ${where.join(' AND ')}`, args)).n;
      const rows = await db.many(
        `SELECT u.id, u.name, u.email, u.phone, u.status, u.status_reason AS "statusReason", u.email_verified_at IS NOT NULL AS "emailVerified",
                u.created_at AS "createdAt", ARRAY(SELECT role FROM user_roles WHERE user_id=u.id ORDER BY role) AS roles
         FROM users u WHERE ${where.join(' AND ')} ORDER BY u.id DESC LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
        [...args, query.pageSize, offset(query)],
      );
      return paged(rows, { ...query, total });
    },
    async getUser(userId) {
      const user = await db.one(
        `SELECT u.id, u.name, u.email, u.phone, u.status, u.status_reason AS "statusReason", u.email_verified_at AS "emailVerifiedAt",
                u.created_at AS "createdAt", ARRAY(SELECT role FROM user_roles WHERE user_id=u.id ORDER BY role) AS roles
         FROM users u WHERE u.id=$1`,
        [userId],
      );
      if (!user) throw notFound('Usuário');
      user.providers = await db.many('SELECT id, slug, kind, display_name AS "displayName", status FROM providers WHERE owner_user_id=$1', [userId]);
      return user;
    },
    suspendUser: (req, userId, reason) => db.tx((t) => suspendUser(t, req, userId, reason)).then(() => ({ id: userId, status: 'suspended' })),
    async reactivateUser(req, userId) {
      await db.tx(async (t) => {
        const target = await t.one('SELECT status FROM users WHERE id=$1 FOR UPDATE', [userId]);
        if (!target) throw notFound('Usuário');
        if (target.status !== 'suspended') throw new HttpError(409, 'A conta não está suspensa.', 'INVALID_STATE');
        await t.query("UPDATE users SET status='active', status_reason=NULL, updated_at=$2 WHERE id=$1", [userId, ctx.now()]);
        await t.query("UPDATE providers SET status='active' WHERE owner_user_id=$1 AND status='suspended'", [userId]);
        await log(t, req, 'user.reactivated', 'user', userId);
      });
      return { id: userId, status: 'active' };
    },
    async grantAdmin(req, userId) {
      await db.tx(async (t) => {
        const target = await t.one('SELECT status FROM users WHERE id=$1 FOR UPDATE', [userId]);
        if (!target) throw notFound('Usuário');
        if (target.status !== 'active') throw new HttpError(409, 'Somente contas ativas podem ser administradoras.', 'INVALID_STATE');
        await t.query("INSERT INTO user_roles(user_id, role, granted_by) VALUES ($1,'admin',$2) ON CONFLICT DO NOTHING", [userId, req.auth.user.id]);
        await log(t, req, 'user.admin_granted', 'user', userId);
      });
      return { id: userId, role: 'admin', granted: true };
    },
    async revokeAdmin(req, userId) {
      await db.tx(async (t) => {
        await t.query("SELECT user_id FROM user_roles WHERE role='admin' FOR UPDATE");
        const remaining = (await t.one("SELECT count(*)::int n FROM user_roles ur JOIN users u ON u.id=ur.user_id WHERE ur.role='admin' AND u.status='active' AND ur.user_id<>$1", [userId])).n;
        if (remaining < 1) throw new HttpError(409, 'Não é possível remover o último administrador.', 'LAST_ADMIN');
        const result = await t.query("DELETE FROM user_roles WHERE user_id=$1 AND role='admin'", [userId]);
        if (!result.rowCount) throw notFound('Papel de administrador');
        await revokeSessions(t, userId, 'role_changed');
        await log(t, req, 'user.admin_revoked', 'user', userId);
      });
      return { id: userId, role: 'admin', granted: false };
    },

    // ===== Prestadores =====
    async listProviders(query) {
      const where = ['true'];
      const args = [];
      if (query.q) {
        args.push(`%${escapeLike(query.q.toLowerCase())}%`);
        where.push(`(lower(p.display_name) LIKE $${args.length} OR lower(p.slug) LIKE $${args.length})`);
      }
      for (const key of ['kind', 'status']) {
        if (query[key]) {
          args.push(query[key]);
          where.push(`p.${key}=$${args.length}`);
        }
      }
      const total = (await db.one(`SELECT count(*)::int n FROM providers p WHERE ${where.join(' AND ')}`, args)).n;
      const rows = await db.many(
        `SELECT p.id, p.kind, p.slug, p.display_name AS "displayName", p.city, p.state, p.status, p.verified_at AS "verifiedAt",
                p.rating_avg::float AS "ratingAvg", p.rating_count AS "ratingCount", p.completed_count AS "completedCount",
                p.owner_user_id AS "ownerUserId", p.created_at AS "createdAt"
         FROM providers p WHERE ${where.join(' AND ')} ORDER BY p.id DESC LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
        [...args, query.pageSize, offset(query)],
      );
      return paged(rows, { ...query, total });
    },
    setProviderStatus: (req, id, body) => db.tx((t) => setProviderStatus(t, req, id, body.status, body.reason)),

    // ===== Categorias =====
    listCategories: () =>
      db.many(
        `SELECT c.id, c.parent_id AS "parentId", c.slug, c.name, c.description, c.active, c.sort_order AS "sortOrder",
                (SELECT count(*)::int FROM services s WHERE s.category_id=c.id) AS "serviceCount"
         FROM categories c ORDER BY COALESCE(c.parent_id, c.id), c.parent_id NULLS FIRST, c.sort_order, c.id`,
      ),
    async createCategory(req, data) {
      try {
        return await db.tx(async (t) => {
          if (data.parentId) {
            const parent = await t.one('SELECT parent_id FROM categories WHERE id=$1', [data.parentId]);
            if (!parent) throw new HttpError(422, 'Categoria pai não encontrada.', 'VALIDATION_ERROR');
            if (parent.parent_id) throw new HttpError(422, 'Subcategorias têm no máximo um nível.', 'VALIDATION_ERROR');
          }
          const row = await t.one(
            `INSERT INTO categories(parent_id, slug, name, description, active, sort_order, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, parent_id AS "parentId", slug, name, description, active, sort_order AS "sortOrder"`,
            [data.parentId ?? null, data.slug, data.name, data.description, data.active, data.sortOrder, ctx.now()],
          );
          await log(t, req, 'category.created', 'category', row.id, { slug: row.slug });
          return row;
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw new HttpError(409, 'Slug de categoria já utilizado.', 'SLUG_TAKEN');
        throw error;
      }
    },
    async updateCategory(req, categoryId, data) {
      try {
        return await db.tx(async (t) => {
          const current = await t.one('SELECT * FROM categories WHERE id=$1 FOR UPDATE', [categoryId]);
          if (!current) throw notFound('Categoria');
          if (data.parentId !== undefined && data.parentId !== null) {
            if (data.parentId === categoryId) throw new HttpError(422, 'Categoria não pode ser pai de si mesma.', 'VALIDATION_ERROR');
            const parent = await t.one('SELECT parent_id FROM categories WHERE id=$1', [data.parentId]);
            if (!parent || parent.parent_id) throw new HttpError(422, 'Categoria pai inválida.', 'VALIDATION_ERROR');
            if ((await t.one('SELECT count(*)::int n FROM categories WHERE parent_id=$1', [categoryId])).n)
              throw new HttpError(422, 'Categoria com subcategorias não pode virar subcategoria.', 'VALIDATION_ERROR');
          }
          const next = {
            name: data.name ?? current.name,
            slug: data.slug ?? current.slug,
            parent_id: data.parentId === undefined ? current.parent_id : data.parentId,
            description: data.description ?? current.description,
            active: data.active ?? current.active,
            sort_order: data.sortOrder ?? current.sort_order,
          };
          const row = await t.one(
            `UPDATE categories SET name=$2, slug=$3, parent_id=$4, description=$5, active=$6, sort_order=$7 WHERE id=$1
             RETURNING id, parent_id AS "parentId", slug, name, description, active, sort_order AS "sortOrder"`,
            [categoryId, next.name, next.slug, next.parent_id, next.description, next.active, next.sort_order],
          );
          await log(t, req, 'category.updated', 'category', categoryId, { fields: Object.keys(data) });
          return row;
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw new HttpError(409, 'Slug de categoria já utilizado.', 'SLUG_TAKEN');
        throw error;
      }
    },
    async deleteCategory(req, categoryId) {
      await db.tx(async (t) => {
        if (!(await t.one('SELECT id FROM categories WHERE id=$1 FOR UPDATE', [categoryId]))) throw notFound('Categoria');
        const usage = await t.one(
          `SELECT (SELECT count(*)::int FROM categories WHERE parent_id=$1) AS children,
                  (SELECT count(*)::int FROM services WHERE category_id=$1) AS services,
                  (SELECT count(*)::int FROM service_requests WHERE category_id=$1) AS requests,
                  (SELECT count(*)::int FROM providers WHERE category_id=$1) AS providers`,
          [categoryId],
        );
        if (Object.values(usage).some((n) => n > 0))
          throw new HttpError(409, 'A categoria possui vínculos. Desative-a em vez de apagar.', 'CATEGORY_IN_USE');
        await t.query('DELETE FROM categories WHERE id=$1', [categoryId]);
        await log(t, req, 'category.deleted', 'category', categoryId);
      });
    },

    // ===== Avaliações =====
    async listReviews(query) {
      const where = ['true'];
      const args = [];
      for (const [key, col] of [['status', 'r.status'], ['providerId', 'r.provider_id']]) {
        if (query[key]) {
          args.push(query[key]);
          where.push(`${col}=$${args.length}`);
        }
      }
      const total = (await db.one(`SELECT count(*)::int n FROM reviews r WHERE ${where.join(' AND ')}`, args)).n;
      const rows = await db.many(
        `SELECT r.id, r.provider_id AS "providerId", r.customer_user_id AS "customerUserId", r.rating, r.comment, r.reply, r.status, r.created_at AS "createdAt"
         FROM reviews r WHERE ${where.join(' AND ')} ORDER BY r.id DESC LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
        [...args, query.pageSize, offset(query)],
      );
      return paged(rows, { ...query, total });
    },
    moderateReview: (req, id, body) => db.tx((t) => moderateReview(t, req, id, body.action, body.reason)),

    // ===== Denúncias =====
    async listReports(query) {
      const args = [];
      let where = 'true';
      if (query.status) {
        args.push(query.status);
        where = 'status=$1';
      }
      const total = (await db.one(`SELECT count(*)::int n FROM reports WHERE ${where}`, args)).n;
      const rows = await db.many(
        `SELECT id, reporter_user_id AS "reporterUserId", target_type AS "targetType", target_id AS "targetId", reason, details, status,
                resolution, resolved_by AS "resolvedBy", resolved_at AS "resolvedAt", created_at AS "createdAt"
         FROM reports WHERE ${where} ORDER BY id DESC LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
        [...args, query.pageSize, offset(query)],
      );
      return paged(rows, { ...query, total });
    },
    async claimReport(req, reportId) {
      return db.tx(async (t) => {
        const row = await t.one("UPDATE reports SET status='reviewing' WHERE id=$1 AND status='open' RETURNING id, status", [reportId]);
        if (!row) {
          if (!(await t.one('SELECT 1 FROM reports WHERE id=$1', [reportId]))) throw notFound('Denúncia');
          throw new HttpError(409, 'A denúncia não está aberta.', 'INVALID_STATE');
        }
        await log(t, req, 'report.claimed', 'report', reportId);
        return row;
      });
    },
    async resolveReport(req, reportId, body) {
      return db.tx(async (t) => {
        const report = await t.one('SELECT * FROM reports WHERE id=$1 FOR UPDATE', [reportId]);
        if (!report) throw notFound('Denúncia');
        if (!['open', 'reviewing'].includes(report.status)) throw new HttpError(409, 'A denúncia já foi encerrada.', 'INVALID_STATE');
        const bad = () => new HttpError(422, 'Ação incompatível com o tipo do alvo da denúncia.', 'VALIDATION_ERROR');
        const reasonText = `Denúncia #${reportId}`;
        switch (body.targetAction) {
          case 'hide_review':
          case 'remove_review':
            if (report.target_type !== 'review') throw bad();
            await moderateReview(t, req, report.target_id, body.targetAction === 'hide_review' ? 'hide' : 'remove', reasonText);
            break;
          case 'suspend_provider':
            if (report.target_type !== 'provider') throw bad();
            await setProviderStatus(t, req, report.target_id, 'suspended', reasonText);
            break;
          case 'suspend_user':
            if (report.target_type !== 'user') throw bad();
            await suspendUser(t, req, report.target_id, reasonText);
            break;
          default:
        }
        await t.query('UPDATE reports SET status=$2, resolution=$3, resolved_by=$4, resolved_at=$5 WHERE id=$1', [reportId, body.outcome, body.resolution, req.auth.user.id, ctx.now()]);
        await log(t, req, `report.${body.outcome}`, 'report', reportId, { targetAction: body.targetAction });
        return { id: reportId, status: body.outcome };
      });
    },

    // ===== Verificações =====
    async listVerifications(query) {
      const total = (await db.one('SELECT count(*)::int n FROM verifications WHERE status=$1', [query.status])).n;
      const rows = await db.many(
        `SELECT v.id, v.provider_id AS "providerId", p.display_name AS "providerName", p.kind, v.document_type AS "documentType",
                v.document_file_id AS "documentFileId", v.status, v.rejection_reason AS "rejectionReason", v.created_at AS "createdAt", v.reviewed_at AS "reviewedAt"
         FROM verifications v JOIN providers p ON p.id=v.provider_id WHERE v.status=$1 ORDER BY v.id LIMIT $2 OFFSET $3`,
        [query.status, query.pageSize, offset(query)],
      );
      return paged(rows, { ...query, total });
    },
    async decideVerification(req, verificationId, body) {
      return db.tx(async (t) => {
        const v = await t.one('SELECT v.*, p.owner_user_id, p.display_name FROM verifications v JOIN providers p ON p.id=v.provider_id WHERE v.id=$1 FOR UPDATE OF v', [verificationId]);
        if (!v) throw notFound('Verificação');
        if (v.status !== 'pending') throw new HttpError(409, 'A verificação já foi decidida.', 'INVALID_STATE');
        const approved = body.decision === 'approve';
        const current = ctx.now();
        await t.query('UPDATE verifications SET status=$2, rejection_reason=$3, reviewed_by=$4, reviewed_at=$5 WHERE id=$1', [verificationId, approved ? 'approved' : 'rejected', approved ? '' : body.reason, req.auth.user.id, current]);
        if (approved) await t.query('UPDATE providers SET verified_at=COALESCE(verified_at,$2), updated_at=$2 WHERE id=$1', [v.provider_id, current]);
        await log(t, req, approved ? 'verification.approved' : 'verification.rejected', 'verification', verificationId, { providerId: v.provider_id });
        await notifyUser(t, ctx, v.owner_user_id, {
          type: 'verification',
          title: approved ? 'Verificação aprovada' : 'Verificação não aprovada',
          body: approved ? `${v.display_name} agora possui o selo de verificação.` : `Motivo: ${body.reason}`,
          data: { verificationId },
        });
        return { id: verificationId, status: approved ? 'approved' : 'rejected' };
      });
    },

    // ===== Indicadores =====
    async metrics(query) {
      const totals = await db.one(
        `SELECT (SELECT count(*)::int FROM users WHERE status<>'deleted') AS users,
                (SELECT count(*)::int FROM providers WHERE kind='individual') AS professionals,
                (SELECT count(*)::int FROM providers WHERE kind='company') AS companies,
                (SELECT count(*)::int FROM service_requests) AS requests,
                (SELECT count(*)::int FROM appointments) AS appointments,
                ((SELECT count(*) FROM appointments WHERE status='completed' AND contract_id IS NULL) + (SELECT count(*) FROM contracts WHERE status='completed'))::int AS "completedServices"`,
      );
      const from = query.from ?? new Date(ctx.now().getTime() - 90 * 86_400_000).toISOString();
      const to = query.to ?? ctx.now().toISOString();
      const unit = query.granularity === 'month' ? 'month' : 'day';
      const growth = await db.many(
        `SELECT to_char(date_trunc('${unit}', created_at AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM-DD') AS period, count(*)::int AS "newUsers"
         FROM users WHERE created_at >= $1 AND created_at <= $2 GROUP BY 1 ORDER BY 1`,
        [from, to],
      );
      const topCategories = await db.many(
        `SELECT c.id, c.name, count(r.id)::int AS requests
         FROM categories c LEFT JOIN service_requests r ON r.category_id=c.id
         GROUP BY c.id, c.name HAVING count(r.id) > 0 ORDER BY requests DESC, c.name LIMIT 10`,
      );
      return { totals, userGrowth: { granularity: unit, from, to, series: growth }, topCategories };
    },

    // ===== Auditoria =====
    async listAudit(query) {
      const where = ['true'];
      const args = [];
      const add = (cond, value) => {
        args.push(value);
        where.push(cond.replace('?', `$${args.length}`));
      };
      if (query.actorId) add('actor_user_id=?', query.actorId);
      if (query.action) add('action=?', query.action);
      if (query.category) add('category=?', query.category);
      if (query.from) add('created_at>=?', query.from);
      if (query.to) add('created_at<?', query.to);
      const total = (await db.one(`SELECT count(*)::int n FROM audit_logs WHERE ${where.join(' AND ')}`, args)).n;
      const rows = await db.many(
        `SELECT id, actor_user_id AS "actorUserId", category, action, entity_type AS "entityType", entity_id AS "entityId", metadata, ip, request_id AS "requestId", created_at AS "createdAt"
         FROM audit_logs WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
        [...args, query.pageSize, offset(query)],
      );
      return paged(rows, { ...query, total });
    },
  };
}
