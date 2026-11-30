import { HttpError, notFound } from '../config/errors.js';
import { isUniqueViolation } from '../database/index.js';
import { dayKey } from '../config/time.js';
import { offset } from '../validators/common.js';
import { audit } from './auditService.js';
import { notifyProvider, notifyUser } from './outboxService.js';
import { requireMembership } from './providerService.js';
import { recomputeCompleted } from './reputationService.js';
import { addHistory, transition } from './stateMachine.js';

const brl = (cents) => `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`;
export const abbreviate = (name = '') => {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts.at(-1)[0]}.` : parts[0];
};

const REQ_COLS = `r.id, r.title, r.description, r.category_id AS "categoryId", c.name AS "categoryName", r.city, r.state,
  r.region, r.modality, to_char(r.desired_date,'YYYY-MM-DD') AS "desiredDate", r.budget_min_cents AS "budgetMinCents",
  r.budget_max_cents AS "budgetMaxCents", r.status, r.awarded_proposal_id AS "awardedProposalId",
  r.expires_at AS "expiresAt", r.created_at AS "createdAt"`;

const PROPOSAL_COLS = `p.id, p.request_id AS "requestId", p.provider_id AS "providerId", p.price_cents AS "priceCents",
  p.execution_days AS "executionDays", p.conditions, p.valid_until AS "validUntil", p.status,
  p.created_at AS "createdAt", p.updated_at AS "updatedAt"`;

const CONTRACT_COLS = `k.id, k.request_id AS "requestId", k.proposal_id AS "proposalId", k.provider_id AS "providerId",
  k.price_cents AS "priceCents", k.status, k.started_at AS "startedAt", k.completed_at AS "completedAt",
  k.cancelled_at AS "cancelledAt", k.created_at AS "createdAt"`;

/** Prestador `p` atende a solicitação `r`: serviço ativo na categoria (ou pai/filha) + área compatível. */
const compatible = (p) => `
  EXISTS (SELECT 1 FROM services s WHERE s.provider_id = ${p} AND s.active AND s.category_id IN (
      SELECT x.id FROM categories x WHERE x.id = r.category_id OR x.parent_id = r.category_id
         OR x.id = (SELECT parent_id FROM categories WHERE id = r.category_id)))
  AND (r.modality = 'remote'
       OR EXISTS (SELECT 1 FROM service_areas sa WHERE sa.provider_id = ${p} AND sa.state = r.state
            AND lower(sa.city) = lower(r.city) AND (sa.region = '' OR r.region = '' OR lower(sa.region) = lower(r.region)))
       OR EXISTS (SELECT 1 FROM providers pp WHERE pp.id = ${p} AND pp.state = r.state AND lower(pp.city) = lower(r.city)))`;

const openOpportunity = (providerId, now) => `
  r.status='open' AND r.expires_at > ${now}
  AND NOT EXISTS (SELECT 1 FROM provider_members pm
    WHERE pm.provider_id=${providerId} AND pm.user_id=r.customer_user_id AND pm.status='active')
  AND ${compatible(providerId)}`;

export function createRequestService(ctx) {
  const { db } = ctx;

  async function ownRequest(q, id, userId, lock = false) {
    const row = await q.one(
      `SELECT * FROM service_requests WHERE id=$1 AND customer_user_id=$2 ${lock ? 'FOR UPDATE' : ''}`,
      [id, userId],
    );
    if (!row) throw notFound('Solicitação');
    return row;
  }

  async function activeProvider(q, userId, providerId, permission) {
    const member = await requireMembership(q, userId, providerId, permission);
    if (member.provider_status !== 'active')
      throw new HttpError(403, 'Este perfil de prestador não está ativo.', 'PROVIDER_INACTIVE');
    return member;
  }

  async function isMemberOf(q, userId, providerId) {
    return Boolean(
      await q.one("SELECT 1 FROM provider_members WHERE provider_id=$1 AND user_id=$2 AND status='active'", [providerId, userId]),
    );
  }

  async function eligibleOpportunity(user, id, providerId) {
    await activeProvider(db, user.id, providerId, 'requests');
    const row = await db.one(
      `SELECT ${REQ_COLS}, u.name AS "customerName", f.id AS "customerAvatarId"
       FROM service_requests r JOIN categories c ON c.id=r.category_id JOIN users u ON u.id=r.customer_user_id
       LEFT JOIN files f ON f.id=u.avatar_file_id AND f.owner_user_id=u.id
         AND f.purpose='avatar' AND f.deleted_at IS NULL AND f.mime_type IN ('image/png', 'image/jpeg', 'image/webp')
       WHERE r.id=$1 AND ${openOpportunity('$2::bigint', '$3')}`,
      [id, providerId, ctx.now()],
    );
    if (!row) throw notFound('Oportunidade');
    return row;
  }

  const service = {
    // ===== Solicitações =====
    async create(user, data, req) {
      const category = await db.one('SELECT id FROM categories WHERE id=$1 AND active', [data.categoryId]);
      if (!category) throw new HttpError(422, 'Categoria inválida ou inativa.', 'INVALID_CATEGORY');
      if (data.desiredDate && data.desiredDate < dayKey(ctx.now()))
        throw new HttpError(422, 'O prazo desejado não pode estar no passado.', 'INVALID_DATE');
      return db.tx(async (t) => {
        if (data.attachmentFileIds.length) {
          const owned = await t.one(
            `SELECT count(*)::int AS n FROM files WHERE id = ANY($1::uuid[]) AND owner_user_id=$2
               AND purpose='request_attachment' AND deleted_at IS NULL`,
            [data.attachmentFileIds, user.id],
          );
          if (owned.n !== new Set(data.attachmentFileIds).size)
            throw new HttpError(422, 'Anexo inválido: envie apenas arquivos seus com finalidade request_attachment.', 'INVALID_ATTACHMENT');
        }
        const now = ctx.now();
        const row = await t.one(
          `INSERT INTO service_requests(customer_user_id, category_id, title, description, city, state, region, modality,
             desired_date, budget_min_cents, budget_max_cents, expires_at, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13) RETURNING id`,
          [user.id, data.categoryId, data.title, data.description, data.city, data.state, data.region, data.modality,
            data.desiredDate ?? null, data.budgetMinCents ?? null, data.budgetMaxCents ?? null,
            new Date(now.getTime() + data.expiresInDays * 86_400_000), now],
        );
        for (const fileId of new Set(data.attachmentFileIds))
          await t.query('INSERT INTO request_attachments(request_id, file_id) VALUES ($1,$2)', [row.id, fileId]);
        await addHistory(t, ctx, 'request', row.id, null, 'open', user.id, 'criada');
        const targets = await t.many(
          `SELECT p.id FROM providers p, (SELECT * FROM service_requests WHERE id=$1) r
           WHERE p.status='active' AND p.owner_user_id <> $2 AND ${compatible('p.id')}
           ORDER BY p.rating_avg DESC, p.id LIMIT 50`,
          [row.id, user.id],
        );
        for (const target of targets)
          await notifyProvider(t, ctx, target.id, {
            type: 'request.new',
            title: 'Nova solicitação de orçamento',
            body: `${data.title} — ${data.city}/${data.state}`,
            data: { requestId: row.id },
            dedupeKey: `req-new:${row.id}:p${target.id}`,
          }, 'requests');
        await audit(t, ctx, req, { category: 'business', action: 'request.created', entityType: 'service_request', entityId: row.id });
        return service.detail(user, row.id, t);
      });
    },

    async list(user, { page, pageSize, status }) {
      const where = 'r.customer_user_id=$1 AND ($2::text IS NULL OR r.status=$2)';
      const total = (await db.one(`SELECT count(*)::int n FROM service_requests r WHERE ${where}`, [user.id, status ?? null])).n;
      const rows = await db.many(
        `SELECT ${REQ_COLS}, (SELECT count(*)::int FROM proposals p WHERE p.request_id=r.id AND p.status='sent') AS "proposalCount"
         FROM service_requests r JOIN categories c ON c.id=r.category_id WHERE ${where}
         ORDER BY r.created_at DESC, r.id DESC LIMIT $3 OFFSET $4`,
        [user.id, status ?? null, pageSize, offset({ page, pageSize })],
      );
      return { rows, total };
    },

    async detail(user, id, q = db) {
      const row = await q.one(
        `SELECT ${REQ_COLS} FROM service_requests r JOIN categories c ON c.id=r.category_id
         WHERE r.id=$1 AND r.customer_user_id=$2`,
        [id, user.id],
      );
      if (!row) throw notFound('Solicitação');
      row.attachments = await q.many(
        `SELECT f.id, f.mime_type AS "mimeType", f.original_name AS "originalName"
         FROM request_attachments ra JOIN files f ON f.id=ra.file_id WHERE ra.request_id=$1`,
        [id],
      );
      return row;
    },

    async cancel(user, id, req) {
      return db.tx(async (t) => {
        const row = await ownRequest(t, id, user.id, true);
        // Após o aceite, o encerramento é feito pelo cancelamento do contrato.
        if (row.status !== 'open')
          throw new HttpError(409, 'Apenas solicitações abertas podem ser canceladas aqui.', 'INVALID_TRANSITION');
        await transition(t, ctx, 'request', row, 'cancelled', user.id, 'cancelada pelo cliente');
        const pending = await t.many("SELECT * FROM proposals WHERE request_id=$1 AND status='sent' FOR UPDATE", [id]);
        for (const proposal of pending) {
          await transition(t, ctx, 'proposal', proposal, 'rejected', user.id, 'solicitação cancelada');
          await notifyProvider(t, ctx, proposal.provider_id, {
            type: 'request.cancelled',
            title: 'Solicitação cancelada',
            body: `O cliente cancelou a solicitação "${row.title}".`,
            data: { requestId: id },
            dedupeKey: `req-cancel:${id}:p${proposal.provider_id}`,
          }, 'proposals');
        }
        await audit(t, ctx, req, { category: 'business', action: 'request.cancelled', entityType: 'service_request', entityId: id });
        return service.detail(user, id, t);
      });
    },

    // ===== Oportunidades (visão do prestador) =====
    async opportunities(user, { providerId, categoryId, city, page, pageSize }) {
      await activeProvider(db, user.id, providerId, 'requests');
      const params = [providerId, ctx.now(), categoryId ?? null, city ?? null];
      const where = `${openOpportunity('$1::bigint', '$2')}
        AND ($3::bigint IS NULL OR r.category_id=$3)
        AND ($4::text IS NULL OR lower(r.city)=lower($4))`;
      const total = (await db.one(`SELECT count(*)::int n FROM service_requests r WHERE ${where}`, params)).n;
      const rows = await db.many(
        `SELECT ${REQ_COLS}, u.name AS "customerName",
           EXISTS (SELECT 1 FROM proposals p WHERE p.request_id=r.id AND p.provider_id=$1 AND p.status IN ('sent','accepted')) AS "hasMyProposal"
         FROM service_requests r JOIN categories c ON c.id=r.category_id JOIN users u ON u.id=r.customer_user_id
         WHERE ${where} ORDER BY r.created_at DESC, r.id DESC LIMIT $5 OFFSET $6`,
        [...params, pageSize, offset({ page, pageSize })],
      );
      return { rows, total };
    },

    async opportunityDetail(user, id, providerId) {
      const { customerAvatarId, ...rest } = await eligibleOpportunity(user, id, providerId);
      rest.customerPhotoUrl = customerAvatarId ? `/api/v1/opportunities/${id}/requester-photo?providerId=${providerId}` : null;
      rest.attachments = await db.many(
        `SELECT f.id, f.mime_type AS "mimeType" FROM request_attachments ra JOIN files f ON f.id=ra.file_id WHERE ra.request_id=$1`,
        [id],
      );
      return rest;
    },

    async opportunityPhoto(auth, id, providerId) {
      const { customerAvatarId } = await eligibleOpportunity(auth.user, id, providerId);
      if (!customerAvatarId) throw notFound('Foto do solicitante');
      return ctx.services.files.read(auth, customerAvatarId);
    },

    // ===== Propostas =====
    async propose(user, requestId, data, req) {
      await activeProvider(db, user.id, data.providerId, 'proposals');
      return db.tx(async (t) => {
        const request = await t.one('SELECT * FROM service_requests WHERE id=$1 FOR UPDATE', [requestId]);
        if (!request) throw notFound('Solicitação');
        if (await isMemberOf(t, request.customer_user_id, data.providerId))
          throw new HttpError(403, 'Você não pode enviar proposta para a própria solicitação.', 'SELF_DEALING');
        if (!(await t.one(`SELECT 1 FROM service_requests r WHERE r.id=$1 AND ${compatible('$2::bigint')}`, [requestId, data.providerId])))
          throw new HttpError(403, 'Seu perfil não atende esta solicitação (categoria ou região).', 'NOT_ELIGIBLE');
        const now = ctx.now();
        if (request.status !== 'open' || request.expires_at <= now)
          throw new HttpError(409, 'Esta solicitação não está mais aberta a propostas.', 'REQUEST_CLOSED');
        const validUntil = data.validUntil ? new Date(data.validUntil) : new Date(now.getTime() + 7 * 86_400_000);
        if (validUntil <= now || validUntil.getTime() > now.getTime() + 90 * 86_400_000)
          throw new HttpError(422, 'A validade deve ser futura e de até 90 dias.', 'INVALID_VALIDITY');
        let proposal;
        try {
          proposal = await t.one(
            `INSERT INTO proposals(request_id, provider_id, author_user_id, price_cents, execution_days, conditions, valid_until, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id`,
            [requestId, data.providerId, user.id, data.priceCents, data.executionDays, data.conditions, validUntil, now],
          );
        } catch (error) {
          if (isUniqueViolation(error)) throw new HttpError(409, 'Já existe uma proposta ativa deste prestador.', 'PROPOSAL_EXISTS');
          throw error;
        }
        await addHistory(t, ctx, 'proposal', proposal.id, null, 'sent', user.id, `enviada: ${brl(data.priceCents)}`);
        await notifyUser(t, ctx, request.customer_user_id, {
          type: 'proposal.received',
          title: 'Você recebeu uma proposta',
          body: `Nova proposta de ${brl(data.priceCents)} para "${request.title}".`,
          data: { requestId, proposalId: proposal.id },
          dedupeKey: `proposal-new:${proposal.id}`,
        });
        await audit(t, ctx, req, { category: 'business', action: 'proposal.sent', entityType: 'proposal', entityId: proposal.id });
        return t.one(`SELECT ${PROPOSAL_COLS} FROM proposals p WHERE p.id=$1`, [proposal.id]);
      });
    },

    async requestProposals(user, requestId) {
      await ownRequest(db, requestId, user.id);
      return db.many(
        `SELECT ${PROPOSAL_COLS}, pr.slug AS "providerSlug", pr.display_name AS "providerName", pr.kind AS "providerKind",
           pr.rating_avg::float AS "providerRating", pr.rating_count AS "providerRatingCount",
           pr.completed_count AS "providerCompleted", (pr.verified_at IS NOT NULL) AS "providerVerified"
         FROM proposals p JOIN providers pr ON pr.id=p.provider_id WHERE p.request_id=$1 AND p.status <> 'withdrawn'
         ORDER BY p.price_cents, p.id`,
        [requestId],
      );
    },

    async myProposals(user, { providerId, status, page, pageSize }) {
      await requireMembership(db, user.id, providerId, 'proposals');
      const params = [providerId, status ?? null];
      const total = (await db.one('SELECT count(*)::int n FROM proposals p WHERE p.provider_id=$1 AND ($2::text IS NULL OR p.status=$2)', params)).n;
      const rows = await db.many(
        `SELECT ${PROPOSAL_COLS}, r.title AS "requestTitle" FROM proposals p JOIN service_requests r ON r.id=p.request_id
         WHERE p.provider_id=$1 AND ($2::text IS NULL OR p.status=$2) ORDER BY p.created_at DESC, p.id DESC LIMIT $3 OFFSET $4`,
        [...params, pageSize, offset({ page, pageSize })],
      );
      return { rows, total };
    },

    async editProposal(user, id, data) {
      return db.tx(async (t) => {
        const proposal = await t.one('SELECT * FROM proposals WHERE id=$1 FOR UPDATE', [id]);
        if (!proposal) throw notFound('Proposta');
        await requireMembership(t, user.id, proposal.provider_id, 'proposals');
        if (proposal.status !== 'sent') throw new HttpError(409, 'Só é possível editar propostas enviadas.', 'INVALID_TRANSITION');
        const now = ctx.now();
        if (proposal.valid_until <= now) throw new HttpError(409, 'A proposta expirou.', 'PROPOSAL_EXPIRED');
        const validUntil = data.validUntil ? new Date(data.validUntil) : proposal.valid_until;
        if (validUntil <= now || validUntil.getTime() > now.getTime() + 90 * 86_400_000)
          throw new HttpError(422, 'A validade deve ser futura e de até 90 dias.', 'INVALID_VALIDITY');
        await t.query(
          `UPDATE proposals SET price_cents=$2, execution_days=$3, conditions=$4, valid_until=$5, updated_at=$6 WHERE id=$1`,
          [id, data.priceCents ?? proposal.price_cents, data.executionDays ?? proposal.execution_days, data.conditions ?? proposal.conditions, validUntil, now],
        );
        const changes = Object.keys(data).join(', ');
        await addHistory(t, ctx, 'proposal', id, 'sent', 'sent', user.id,
          `editada (${changes}); anterior: ${brl(proposal.price_cents)}, ${proposal.execution_days} dia(s)`);
        const request = await t.one('SELECT customer_user_id, title FROM service_requests WHERE id=$1', [proposal.request_id]);
        await notifyUser(t, ctx, request.customer_user_id, {
          type: 'proposal.updated',
          title: 'Uma proposta foi atualizada',
          body: `A proposta para "${request.title}" foi alterada.`,
          data: { requestId: proposal.request_id, proposalId: id },
          email: false,
        });
        return t.one(`SELECT ${PROPOSAL_COLS} FROM proposals p WHERE p.id=$1`, [id]);
      });
    },

    async withdraw(user, id) {
      return db.tx(async (t) => {
        const proposal = await t.one('SELECT * FROM proposals WHERE id=$1 FOR UPDATE', [id]);
        if (!proposal) throw notFound('Proposta');
        await requireMembership(t, user.id, proposal.provider_id, 'proposals');
        await transition(t, ctx, 'proposal', proposal, 'withdrawn', user.id, 'retirada pelo prestador');
        return t.one(`SELECT ${PROPOSAL_COLS} FROM proposals p WHERE p.id=$1`, [id]);
      });
    },

    async reject(user, id) {
      return db.tx(async (t) => {
        const proposal = await t.one('SELECT * FROM proposals WHERE id=$1', [id]);
        if (!proposal) throw notFound('Proposta');
        const request = await t.one('SELECT * FROM service_requests WHERE id=$1 AND customer_user_id=$2 FOR UPDATE', [proposal.request_id, user.id]);
        if (!request) throw notFound('Proposta');
        const locked = await t.one('SELECT * FROM proposals WHERE id=$1 FOR UPDATE', [id]);
        await transition(t, ctx, 'proposal', locked, 'rejected', user.id, 'recusada pelo cliente');
        await notifyProvider(t, ctx, locked.provider_id, {
          type: 'proposal.rejected',
          title: 'Proposta recusada',
          body: `Sua proposta para "${request.title}" foi recusada.`,
          data: { requestId: request.id, proposalId: id },
          dedupeKey: `proposal-rej:${id}`,
        }, 'proposals');
        return t.one(`SELECT ${PROPOSAL_COLS} FROM proposals p WHERE p.id=$1`, [id]);
      });
    },

    /** Aceite atômico: trava a solicitação; só uma proposta pode ser aceita. */
    async accept(user, id, req) {
      return db.tx(async (t) => {
        const ref = await t.one('SELECT request_id FROM proposals WHERE id=$1', [id]);
        if (!ref) throw notFound('Proposta');
        const request = await t.one(
          'SELECT * FROM service_requests WHERE id=$1 AND customer_user_id=$2 FOR UPDATE',
          [ref.request_id, user.id],
        );
        if (!request) throw notFound('Proposta');
        const proposal = await t.one('SELECT * FROM proposals WHERE id=$1 FOR UPDATE', [id]);
        const now = ctx.now();
        if (request.status !== 'open')
          throw new HttpError(409, 'Esta solicitação já foi contratada ou encerrada.', 'REQUEST_CLOSED');
        if (request.expires_at <= now) throw new HttpError(409, 'A solicitação expirou.', 'REQUEST_EXPIRED');
        if (proposal.status !== 'sent') throw new HttpError(409, 'Esta proposta não está mais disponível.', 'INVALID_TRANSITION');
        if (proposal.valid_until <= now) throw new HttpError(409, 'A validade desta proposta terminou.', 'PROPOSAL_EXPIRED');
        await transition(t, ctx, 'proposal', proposal, 'accepted', user.id, 'aceita pelo cliente');
        const others = await t.many("SELECT * FROM proposals WHERE request_id=$1 AND id<>$2 AND status='sent' FOR UPDATE", [request.id, id]);
        for (const other of others) {
          await transition(t, ctx, 'proposal', other, 'rejected', user.id, 'outra proposta foi aceita');
          await notifyProvider(t, ctx, other.provider_id, {
            type: 'proposal.rejected',
            title: 'Proposta não selecionada',
            body: `O cliente escolheu outra proposta para "${request.title}".`,
            data: { requestId: request.id, proposalId: other.id },
            dedupeKey: `proposal-rej:${other.id}`,
          }, 'proposals');
        }
        await transition(t, ctx, 'request', request, 'awarded', user.id, `proposta ${id} aceita`);
        await t.query('UPDATE service_requests SET awarded_proposal_id=$2 WHERE id=$1', [request.id, id]);
        const contract = await t.one(
          `INSERT INTO contracts(request_id, proposal_id, customer_user_id, provider_id, price_cents, created_at)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [request.id, id, user.id, proposal.provider_id, proposal.price_cents, now],
        );
        await addHistory(t, ctx, 'contract', contract.id, null, 'awarded', user.id, 'contrato criado');
        await notifyProvider(t, ctx, proposal.provider_id, {
          type: 'proposal.accepted',
          title: 'Proposta aceita!',
          body: `Sua proposta de ${brl(proposal.price_cents)} para "${request.title}" foi aceita.`,
          data: { requestId: request.id, proposalId: id, contractId: contract.id },
          dedupeKey: `proposal-acc:${id}`,
        }, 'proposals');
        await audit(t, ctx, req, { category: 'business', action: 'proposal.accepted', entityType: 'proposal', entityId: id, metadata: { contractId: contract.id } });
        return service.contractDetail(user, contract.id, t);
      });
    },

    // ===== Contratos =====
    async contractAccess(q, userId, id, { lock = false } = {}) {
      const contract = await q.one(
        `SELECT k.*, (k.customer_user_id = $2) AS is_customer,
                EXISTS (SELECT 1 FROM provider_members m WHERE m.provider_id=k.provider_id AND m.user_id=$2 AND m.status='active'
                  AND (m.role IN ('owner','manager') OR m.permissions && ARRAY['requests','proposals','appointments']::text[])) AS is_member
         FROM contracts k WHERE k.id=$1 ${lock ? 'FOR UPDATE OF k' : ''}`,
        [id, userId],
      );
      if (!contract || (!contract.is_customer && !contract.is_member)) throw notFound('Contrato');
      return contract;
    },

    async contractDetail(user, id, q = db) {
      await service.contractAccess(q, user.id, id);
      return q.one(
        `SELECT ${CONTRACT_COLS}, r.title AS "requestTitle", r.description AS "requestDescription",
           pr.display_name AS "providerName", pr.slug AS "providerSlug",
           p.execution_days AS "executionDays", p.conditions
         FROM contracts k JOIN service_requests r ON r.id=k.request_id JOIN providers pr ON pr.id=k.provider_id
           JOIN proposals p ON p.id=k.proposal_id WHERE k.id=$1`,
        [id],
      );
    },

    async contracts(user, { status, page, pageSize }) {
      const where = `(k.customer_user_id=$1 OR k.provider_id IN (SELECT provider_id FROM provider_members WHERE user_id=$1 AND status='active'))
        AND ($2::text IS NULL OR k.status=$2)`;
      const total = (await db.one(`SELECT count(*)::int n FROM contracts k WHERE ${where}`, [user.id, status ?? null])).n;
      const rows = await db.many(
        `SELECT ${CONTRACT_COLS}, r.title AS "requestTitle", (k.customer_user_id=$1) AS "asCustomer"
         FROM contracts k JOIN service_requests r ON r.id=k.request_id WHERE ${where}
         ORDER BY k.created_at DESC, k.id DESC LIMIT $3 OFFSET $4`,
        [user.id, status ?? null, pageSize, offset({ page, pageSize })],
      );
      return { rows, total };
    },

    /** Ação do contrato: start | complete | cancel. Prestador inicia/conclui; ambos cancelam (com motivo). */
    async contractAction(user, id, action, { reason = '' } = {}, req) {
      return db.tx(async (t) => {
        const contract = await service.contractAccess(t, user.id, id, { lock: true });
        const request = await t.one('SELECT * FROM service_requests WHERE id=$1 FOR UPDATE', [contract.request_id]);
        const asProvider = contract.is_member && (await requireMembership(t, user.id, contract.provider_id, 'proposals').then(() => true, () => false));
        if (action !== 'cancel' && !asProvider)
          throw new HttpError(403, 'Apenas o prestador pode executar esta ação.', 'FORBIDDEN');
        const target = { start: 'in_progress', complete: 'completed', cancel: 'cancelled' }[action];
        if (action === 'cancel' && !contract.is_customer && !asProvider)
          throw new HttpError(403, 'Você não pode cancelar este contrato.', 'FORBIDDEN');
        const appointment = await t.one("SELECT id, status, ends_at FROM appointments WHERE contract_id=$1 AND status<>'cancelled' FOR UPDATE", [id]);
        if (action === 'complete' && appointment && appointment.status !== 'completed') {
          if (new Date(appointment.ends_at) > ctx.now()) throw new HttpError(422, 'Conclua o serviço após o horário de término do atendimento.', 'TOO_EARLY');
          if (appointment.status !== 'confirmed') throw new HttpError(409, 'O atendimento vinculado precisa estar confirmado para concluir o serviço.', 'INVALID_TRANSITION');
        }
        await transition(t, ctx, 'contract', contract, target, user.id, reason);
        await transition(t, ctx, 'request', request, target, user.id, `contrato ${target}`);
        if (appointment && ['pending', 'confirmed'].includes(appointment.status) && ['complete', 'cancel'].includes(action)) {
          await t.query('UPDATE appointments SET status=$2, cancel_reason=CASE WHEN $2=\'cancelled\' THEN $3 ELSE cancel_reason END, updated_at=$4 WHERE id=$1', [appointment.id, target, reason, ctx.now()]);
          await addHistory(t, ctx, 'appointment', appointment.id, appointment.status, target, user.id, `Contrato #${id}: ${reason || target}`);
        }
        const labels = { in_progress: 'iniciado', completed: 'concluído', cancelled: 'cancelado' };
        const notice = {
          type: `contract.${target}`,
          title: `Contrato ${labels[target]}`,
          body: `O contrato de "${request.title}" foi ${labels[target]}.${action === 'complete' ? ' Avalie o atendimento.' : ''}${reason ? ` Motivo: ${reason}` : ''}`,
          data: { contractId: id, requestId: request.id },
          dedupeKey: `contract-${target}:${id}`,
        };
        if (contract.is_customer && action === 'cancel') await notifyProvider(t, ctx, contract.provider_id, notice, 'proposals');
        else await notifyUser(t, ctx, contract.customer_user_id, notice);
        if (action === 'complete') {
          await t.query(
            `INSERT INTO financial_entries(provider_id, contract_id, description, amount_cents, status, source, created_at)
             VALUES ($1,$2,$3,$4,'pending','contract',$5) ON CONFLICT (contract_id) DO NOTHING`,
            [contract.provider_id, id, `Orçamento: ${request.title}`.slice(0, 200), contract.price_cents, ctx.now()],
          );
          await recomputeCompleted(t, contract.provider_id);
        }
        await audit(t, ctx, req, { category: 'business', action: `contract.${target}`, entityType: 'contract', entityId: id });
        return service.contractDetail(user, id, t);
      });
    },

    // ===== Histórico (participantes) =====
    async history(user, entityType, id) {
      if (entityType === 'request') {
        const own = await db.one('SELECT 1 FROM service_requests WHERE id=$1 AND customer_user_id=$2', [id, user.id]);
        if (!own) throw notFound('Solicitação');
      } else if (entityType === 'proposal') {
        const proposal = await db.one(
          `SELECT p.provider_id, r.customer_user_id FROM proposals p JOIN service_requests r ON r.id=p.request_id WHERE p.id=$1`,
          [id],
        );
        const allowed =
          proposal &&
          (proposal.customer_user_id === user.id ||
            Boolean(
              await db.one(
                `SELECT 1 FROM provider_members m WHERE m.provider_id=$1 AND m.user_id=$2 AND m.status='active'
                   AND (m.role IN ('owner','manager') OR m.permissions && ARRAY['requests','proposals']::text[])`,
                [proposal.provider_id, user.id],
              ),
            ));
        if (!allowed) throw notFound('Proposta');
      } else await service.contractAccess(db, user.id, id);
      return db.many(
        `SELECT from_status AS "from", to_status AS "to", note, actor_user_id AS "actorUserId", created_at AS "createdAt"
         FROM status_history WHERE entity_type=$1 AND entity_id=$2 ORDER BY id`,
        [entityType, id],
      );
    },

    // ===== Expiração (job) =====
    async expireDue() {
      const now = ctx.now();
      return db.tx(async (t) => {
        const requests = await t.many("SELECT * FROM service_requests WHERE status='open' AND expires_at <= $1 FOR UPDATE SKIP LOCKED", [now]);
        for (const request of requests) {
          const pending = await t.many("SELECT * FROM proposals WHERE request_id=$1 AND status='sent' FOR UPDATE", [request.id]);
          for (const p of pending) await transition(t, ctx, 'proposal', p, 'expired', null, 'solicitação expirada');
          await transition(t, ctx, 'request', request, 'expired', null, 'prazo de recebimento encerrado');
          await notifyUser(t, ctx, request.customer_user_id, {
            type: 'request.expired',
            title: 'Solicitação expirada',
            body: `Sua solicitação "${request.title}" expirou sem contratação.`,
            data: { requestId: request.id },
            dedupeKey: `req-exp:${request.id}`,
          });
        }
        const proposals = await t.many("SELECT * FROM proposals WHERE status='sent' AND valid_until <= $1 FOR UPDATE SKIP LOCKED", [now]);
        for (const p of proposals) await transition(t, ctx, 'proposal', p, 'expired', null, 'validade encerrada');
        return { requests: requests.length, proposals: proposals.length };
      });
    },
  };
  return service;
}
