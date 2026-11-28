import { HttpError } from '../config/errors.js';
import { isUniqueViolation } from '../database/index.js';
import { fold } from '../utils/text.js';
import { fileUrl } from './fileService.js';
import { createProvider, defaultSchedule, requireMembership, searchTextFor } from './providerService.js';

const notFound = (what = 'Recurso') => new HttpError(404, `${what} não encontrado.`, 'NOT_FOUND');

export function publicService(s, images = []) {
  return {
    id: s.id,
    name: s.name,
    description: s.description,
    categoryId: s.category_id,
    priceType: s.price_type,
    priceCents: s.price_cents,
    durationMinutes: s.duration_minutes,
    modalities: s.modalities,
    active: s.active,
    color: s.color,
    images: images.map(fileUrl),
  };
}

/** Perfil público: apenas campos que podem ser divulgados (sem documento, e-mail, owner, endereço). */
export function publicProvider(p) {
  return {
    id: p.id,
    kind: p.kind,
    slug: p.slug,
    displayName: p.display_name,
    headline: p.headline,
    bio: p.bio,
    photoUrl: p.avatar_file_id ? fileUrl(p.avatar_file_id) : p.photo || null,
    coverUrl: p.cover_file_id ? fileUrl(p.cover_file_id) : null,
    category: p.category,
    categoryId: p.category_id,
    specialties: p.specialties,
    experienceYears: p.experience_years,
    city: p.city,
    state: p.state,
    availability: p.availability,
    verified: Boolean(p.verified_at),
    ratingAvg: Number(p.rating_avg),
    ratingCount: p.rating_count,
    completedCount: p.completed_count,
    contactLinks: p.contact_links,
    phone: p.show_phone ? p.public_phone || null : null,
  };
}

/** Visão do dono/gestor: inclui campos de gestão (nunca o hash de nada; documento só mascarado). */
export function ownerProvider(p, memberRole) {
  return {
    ...publicProvider(p),
    legalName: p.legal_name,
    document: p.document,
    status: p.status,
    showPhone: p.show_phone,
    publicPhone: p.public_phone,
    autoApprove: p.auto_approve,
    memberRole,
  };
}

/** Quem não é dono/gerente só concede permissões que ele próprio possui (evita escalada na equipe). */
function assertGrantable(me, permissions = []) {
  if (['owner', 'manager'].includes(me.role)) return;
  if (permissions.some((permission) => !me.permissions.includes(permission)))
    throw new HttpError(403, 'Você só pode conceder permissões que possui.', 'FORBIDDEN');
}

export function createCatalogService(ctx) {
  const { db } = ctx;

  /** Membro ativo; prestador suspenso não pode ser alterado. */
  async function member(q, userId, providerId, permission) {
    const m = await requireMembership(q, userId, providerId, permission);
    if (m.provider_status === 'suspended') throw new HttpError(403, 'Este perfil está suspenso.', 'PROVIDER_SUSPENDED');
    return m;
  }
  const manager = async (q, userId, providerId) => {
    const m = await member(q, userId, providerId);
    if (!['owner', 'manager'].includes(m.role)) throw new HttpError(403, 'Você não tem permissão para esta ação.', 'FORBIDDEN');
    return m;
  };

  /** Arquivo precisa ser do usuário, não removido e da finalidade esperada. */
  async function ownFile(q, userId, fileId, purposes) {
    const f = await q.one(
      'SELECT * FROM files WHERE id=$1 AND owner_user_id=$2 AND deleted_at IS NULL AND purpose = ANY($3::text[])',
      [fileId, userId, purposes],
    );
    if (!f) throw new HttpError(422, 'Arquivo inválido para esta finalidade.', 'INVALID_FILE');
    return f;
  }

  async function activeCategory(q, categoryId) {
    if (!(await q.one('SELECT 1 FROM categories WHERE id=$1 AND active', [categoryId])))
      throw new HttpError(422, 'Categoria inválida.', 'INVALID_CATEGORY');
  }

  /** Recalcula search_text do prestador (com seus serviços ativos) e dos serviços. */
  async function refreshSearchText(q, providerId) {
    const services = await q.many(
      `SELECT s.id, s.name, s.description, c.name AS category_name FROM services s
       LEFT JOIN categories c ON c.id=s.category_id WHERE s.provider_id=$1`,
      [providerId],
    );
    for (const s of services)
      await q.query('UPDATE services SET search_text=$2 WHERE id=$1', [s.id, fold(`${s.name} ${s.description} ${s.category_name ?? ''}`)]);
    const active = await q.many('SELECT name, description FROM services WHERE provider_id=$1 AND active', [providerId]);
    const p = await q.one('SELECT * FROM providers WHERE id=$1', [providerId]);
    await q.query('UPDATE providers SET search_text=$2, updated_at=$3 WHERE id=$1', [providerId, searchTextFor(p, active), ctx.now()]);
  }

  async function imagesOf(q, serviceIds) {
    if (!serviceIds.length) return new Map();
    const rows = await q.many(
      `SELECT i.service_id, i.file_id FROM service_images i JOIN files f ON f.id=i.file_id AND f.deleted_at IS NULL
       WHERE i.service_id = ANY($1::bigint[]) ORDER BY i.position`,
      [serviceIds],
    );
    const map = new Map();
    for (const r of rows) map.set(r.service_id, [...(map.get(r.service_id) ?? []), r.file_id]);
    return map;
  }

  async function setImages(t, userId, serviceId, fileIds) {
    for (const fileId of fileIds) await ownFile(t, userId, fileId, ['service_image']);
    await t.query('DELETE FROM service_images WHERE service_id=$1', [serviceId]);
    for (const [i, fileId] of fileIds.entries())
      await t.query('INSERT INTO service_images(service_id, file_id, position) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [serviceId, fileId, i]);
  }

  return {
    member,
    ownFile,
    refreshSearchText,

    // ===== Perfis =====
    async createProvider(auth, data) {
      if (data.categoryId) await activeCategory(db, data.categoryId);
      const row = await db.tx(async (t) => {
        const created = await createProvider(t, ctx, auth.user, {
          ...data,
          schedule: undefined,
          publicPhone: data.publicPhone,
        });
        await t.query('UPDATE providers SET experience_years=$2, specialties=$3 WHERE id=$1', [
          created.id,
          data.experienceYears ?? null,
          data.specialties ?? [],
        ]);
        await refreshSearchText(t, created.id);
        return created;
      });
      return ownerProvider(await db.one('SELECT * FROM providers WHERE id=$1', [row.id]), 'owner');
    },

    async myProviders(userId) {
      const rows = await db.many(
        `SELECT p.*, m.role AS member_role, m.permissions AS member_permissions FROM provider_members m
         JOIN providers p ON p.id=m.provider_id WHERE m.user_id=$1 AND m.status='active' ORDER BY p.id`,
        [userId],
      );
      return rows.map((p) => ({ ...ownerProvider(p, p.member_role), memberPermissions: p.member_permissions }));
    },

    async updateProvider(auth, providerId, data) {
      const m = await manager(db, auth.user.id, providerId);
      return db.tx(async (t) => {
        const current = await t.one('SELECT * FROM providers WHERE id=$1 FOR UPDATE', [providerId]);
        if ((data.legalName !== undefined || data.document !== undefined) && current.kind !== 'company')
          throw new HttpError(422, 'Razão social e CNPJ são exclusivos de empresas.', 'VALIDATION_ERROR');
        if ((data.legalName !== undefined || data.document !== undefined) && m.role !== 'owner')
          throw new HttpError(403, 'Somente o proprietário altera dados legais.', 'FORBIDDEN');
        if (data.categoryId) await activeCategory(t, data.categoryId);
        if (data.avatarFileId) await ownFile(t, auth.user.id, data.avatarFileId, ['avatar']);
        if (data.coverFileId) await ownFile(t, auth.user.id, data.coverFileId, ['cover']);
        const map = {
          display_name: data.displayName,
          legal_name: data.legalName,
          document: data.document,
          headline: data.headline,
          bio: data.bio,
          category: data.category,
          category_id: data.categoryId,
          specialties: data.specialties,
          experience_years: data.experienceYears,
          city: data.city,
          state: data.state,
          public_phone: data.publicPhone,
          show_phone: data.showPhone,
          contact_links: data.contactLinks === undefined ? undefined : JSON.stringify(data.contactLinks),
          availability: data.availability,
          auto_approve: data.autoApprove,
          avatar_file_id: data.avatarFileId,
          cover_file_id: data.coverFileId,
        };
        // Colunas vêm de allowlist fixa acima (nunca do cliente).
        const entries = Object.entries(map).filter(([, v]) => v !== undefined);
        if (entries.length) {
          const sets = entries.map(([column], i) => `${column}=$${i + 2}`).join(', ');
          await t.query(`UPDATE providers SET ${sets}, updated_at=$${entries.length + 2} WHERE id=$1`, [providerId, ...entries.map(([, v]) => v), ctx.now()]);
        }
        await refreshSearchText(t, providerId);
        return ownerProvider(await t.one('SELECT * FROM providers WHERE id=$1', [providerId]), m.role);
      });
    },

    async publicBySlug(slug) {
      const p = await db.one("SELECT * FROM providers WHERE slug=$1 AND status='active'", [slug]);
      if (!p) throw notFound('Perfil');
      const [services, areas, portfolio] = await Promise.all([
        db.many('SELECT * FROM services WHERE provider_id=$1 AND active ORDER BY id', [p.id]),
        db.many('SELECT city, state, region, radius_km FROM service_areas WHERE provider_id=$1 ORDER BY state, city, region', [p.id]),
        db.many(
          `SELECT i.id, i.title, i.description, i.file_id FROM portfolio_items i JOIN files f ON f.id=i.file_id AND f.deleted_at IS NULL
           WHERE i.provider_id=$1 ORDER BY i.id DESC`,
          [p.id],
        ),
      ]);
      const images = await imagesOf(db, services.map((s) => s.id));
      return {
        ...publicProvider(p),
        services: services.map((s) => publicService(s, images.get(s.id))),
        areas: areas.map((a) => ({ city: a.city, state: a.state, region: a.region, radiusKm: a.radius_km })),
        portfolio: portfolio.map((i) => ({ id: i.id, title: i.title, description: i.description, url: fileUrl(i.file_id) })),
      };
    },

    // ===== Equipe (empresas) =====
    async listMembers(auth, providerId) {
      await manager(db, auth.user.id, providerId);
      return (
        await db.many(
          `SELECT m.user_id, m.role, m.permissions, m.title, m.status, u.name, u.email, a.id AS agenda_id
           FROM provider_members m JOIN users u ON u.id=m.user_id
           LEFT JOIN agendas a ON a.provider_id=m.provider_id AND a.member_user_id=m.user_id
           WHERE m.provider_id=$1 AND m.status='active' ORDER BY m.id`,
          [providerId],
        )
      ).map((r) => ({ userId: r.user_id, name: r.name, email: r.email, role: r.role, permissions: r.permissions, title: r.title, agendaId: r.agenda_id }));
    },

    async addMember(auth, providerId, data) {
      const me = await member(db, auth.user.id, providerId, 'team');
      assertGrantable(me, data.permissions);
      if (data.role === 'manager' && me.role !== 'owner') throw new HttpError(403, 'Somente o proprietário define gerentes.', 'FORBIDDEN');
      const provider = await db.one('SELECT kind, display_name FROM providers WHERE id=$1', [providerId]);
      if (provider.kind !== 'company') throw new HttpError(409, 'Apenas empresas possuem equipe.', 'NOT_A_COMPANY');
      const user = await db.one("SELECT id, name, email FROM users WHERE lower(email)=$1 AND status='active'", [data.email]);
      // Mesma resposta para e-mail inexistente (a lista de usuários não é consultável por terceiros além do convite).
      if (!user) throw new HttpError(404, 'Usuário não encontrado. Peça para a pessoa criar uma conta primeiro.', 'USER_NOT_FOUND');
      return db.tx(async (t) => {
        const existing = await t.one('SELECT * FROM provider_members WHERE provider_id=$1 AND user_id=$2 FOR UPDATE', [providerId, user.id]);
        if (existing?.status === 'active') throw new HttpError(409, 'Esta pessoa já faz parte da equipe.', 'ALREADY_MEMBER');
        if (existing) {
          await t.query("UPDATE provider_members SET status='active', role=$3, permissions=$4, title=$5 WHERE provider_id=$1 AND user_id=$2", [providerId, user.id, data.role, data.permissions, data.title]);
        } else {
          await t.query('INSERT INTO provider_members(provider_id, user_id, role, permissions, title) VALUES ($1,$2,$3,$4,$5)', [providerId, user.id, data.role, data.permissions, data.title]);
        }
        const agenda = await t.one(
          `INSERT INTO agendas(provider_id, member_user_id, name, schedule) VALUES ($1,$2,$3,$4)
           ON CONFLICT (provider_id, member_user_id) WHERE member_user_id IS NOT NULL DO UPDATE SET active=true RETURNING id`,
          [providerId, user.id, user.name, JSON.stringify(defaultSchedule())],
        );
        return { userId: user.id, name: user.name, email: user.email, role: data.role, permissions: data.permissions, title: data.title, agendaId: agenda.id };
      });
    },

    async updateMember(auth, providerId, userId, data) {
      const me = await member(db, auth.user.id, providerId, 'team');
      if (userId === auth.user.id && me.role !== 'owner')
        throw new HttpError(403, 'Você não pode alterar o próprio acesso.', 'FORBIDDEN');
      if (data.permissions) assertGrantable(me, data.permissions);
      return db.tx(async (t) => {
        const target = await t.one("SELECT * FROM provider_members WHERE provider_id=$1 AND user_id=$2 AND status='active' FOR UPDATE", [providerId, userId]);
        if (!target) throw notFound('Membro');
        if (target.role === 'owner') throw new HttpError(403, 'O proprietário não pode ser alterado.', 'FORBIDDEN');
        if (me.role !== 'owner' && (target.role === 'manager' || data.role === 'manager'))
          throw new HttpError(403, 'Somente o proprietário altera gerentes.', 'FORBIDDEN');
        const row = await t.one(
          `UPDATE provider_members SET role=COALESCE($3,role), permissions=COALESCE($4,permissions), title=COALESCE($5,title)
           WHERE provider_id=$1 AND user_id=$2 RETURNING *`,
          [providerId, userId, data.role ?? null, data.permissions ?? null, data.title ?? null],
        );
        return { userId, role: row.role, permissions: row.permissions, title: row.title };
      });
    },

    async removeMember(auth, providerId, userId) {
      const me = await member(db, auth.user.id, providerId, 'team');
      await db.tx(async (t) => {
        const target = await t.one("SELECT * FROM provider_members WHERE provider_id=$1 AND user_id=$2 AND status='active' FOR UPDATE", [providerId, userId]);
        if (!target) throw notFound('Membro');
        if (target.role === 'owner') throw new HttpError(403, 'O proprietário não pode ser removido.', 'FORBIDDEN');
        if (me.role !== 'owner' && target.role === 'manager') throw new HttpError(403, 'Somente o proprietário remove gerentes.', 'FORBIDDEN');
        await t.query("UPDATE provider_members SET status='removed' WHERE provider_id=$1 AND user_id=$2", [providerId, userId]);
        await t.query('UPDATE agendas SET active=false WHERE provider_id=$1 AND member_user_id=$2', [providerId, userId]);
      });
    },

    // ===== Áreas =====
    async listAreas(auth, providerId) {
      await member(db, auth.user.id, providerId);
      return db.many(
        `SELECT id, city, state, region, latitude::float8 AS latitude, longitude::float8 AS longitude, radius_km AS "radiusKm"
         FROM service_areas WHERE provider_id=$1 ORDER BY state, city, region`,
        [providerId],
      );
    },
    async addArea(auth, providerId, d) {
      await member(db, auth.user.id, providerId, 'services');
      if ((await db.one('SELECT count(*)::int n FROM service_areas WHERE provider_id=$1', [providerId])).n >= 50)
        throw new HttpError(409, 'Limite de 50 áreas de atendimento atingido.', 'LIMIT_REACHED');
      try {
        return await db.one(
          `INSERT INTO service_areas(provider_id, city, state, region, latitude, longitude, radius_km) VALUES ($1,$2,$3,$4,$5,$6,$7)
           RETURNING id, city, state, region, latitude::float8 AS latitude, longitude::float8 AS longitude, radius_km AS "radiusKm"`,
          [providerId, d.city, d.state, d.region, d.latitude ?? null, d.longitude ?? null, d.radiusKm ?? null],
        );
      } catch (error) {
        if (isUniqueViolation(error)) throw new HttpError(409, 'Esta área já foi cadastrada.', 'CONFLICT');
        throw error;
      }
    },
    async removeArea(auth, providerId, areaId) {
      await member(db, auth.user.id, providerId, 'services');
      const r = await db.query('DELETE FROM service_areas WHERE id=$1 AND provider_id=$2', [areaId, providerId]);
      if (!r.rowCount) throw notFound('Área');
    },

    // ===== Portfólio =====
    async addPortfolio(auth, providerId, d) {
      await member(db, auth.user.id, providerId, 'services');
      await ownFile(db, auth.user.id, d.fileId, ['portfolio']);
      if ((await db.one('SELECT count(*)::int n FROM portfolio_items WHERE provider_id=$1', [providerId])).n >= 50)
        throw new HttpError(409, 'Limite de 50 itens de portfólio atingido.', 'LIMIT_REACHED');
      const row = await db.one('INSERT INTO portfolio_items(provider_id, title, description, file_id, created_at) VALUES ($1,$2,$3,$4,$5) RETURNING *', [providerId, d.title, d.description, d.fileId, ctx.now()]);
      return { id: row.id, title: row.title, description: row.description, url: fileUrl(row.file_id) };
    },
    async removePortfolio(auth, providerId, itemId) {
      await member(db, auth.user.id, providerId, 'services');
      const r = await db.query('DELETE FROM portfolio_items WHERE id=$1 AND provider_id=$2', [itemId, providerId]);
      if (!r.rowCount) throw notFound('Item');
    },

    // ===== Serviços =====
    async listServices(auth, providerId, { page, pageSize }) {
      await member(db, auth.user.id, providerId);
      const total = (await db.one('SELECT count(*)::int n FROM services WHERE provider_id=$1', [providerId])).n;
      const rows = await db.many('SELECT * FROM services WHERE provider_id=$1 ORDER BY id LIMIT $2 OFFSET $3', [providerId, pageSize, (page - 1) * pageSize]);
      const images = await imagesOf(db, rows.map((r) => r.id));
      return { rows: rows.map((s) => publicService(s, images.get(s.id))), total };
    },
    async createService(auth, providerId, d) {
      await member(db, auth.user.id, providerId, 'services');
      if (d.categoryId) await activeCategory(db, d.categoryId);
      return db.tx(async (t) => {
        const s = await t.one(
          `INSERT INTO services(provider_id, category_id, name, description, price_type, price_cents, duration_minutes, modalities, active, color, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11) RETURNING *`,
          [providerId, d.categoryId ?? null, d.name, d.description, d.priceType, d.priceType === 'quote' ? null : d.priceCents, d.durationMinutes, d.modalities, d.active, d.color, ctx.now()],
        );
        await setImages(t, auth.user.id, s.id, d.imageFileIds);
        await refreshSearchText(t, providerId);
        return publicService(s, d.imageFileIds);
      });
    },
    async updateService(auth, providerId, serviceId, d) {
      await member(db, auth.user.id, providerId, 'services');
      if (d.categoryId) await activeCategory(db, d.categoryId);
      return db.tx(async (t) => {
        const s = await t.one(
          `UPDATE services SET category_id=$3, name=$4, description=$5, price_type=$6, price_cents=$7, duration_minutes=$8,
             modalities=$9, active=$10, color=$11, updated_at=$12 WHERE id=$1 AND provider_id=$2 RETURNING *`,
          [serviceId, providerId, d.categoryId ?? null, d.name, d.description, d.priceType, d.priceType === 'quote' ? null : d.priceCents, d.durationMinutes, d.modalities, d.active, d.color, ctx.now()],
        );
        if (!s) throw notFound('Serviço');
        await setImages(t, auth.user.id, serviceId, d.imageFileIds);
        await refreshSearchText(t, providerId);
        return publicService(s, d.imageFileIds);
      });
    },
    async deleteService(auth, providerId, serviceId) {
      await member(db, auth.user.id, providerId, 'services');
      await db.tx(async (t) => {
        const s = await t.one('SELECT id FROM services WHERE id=$1 AND provider_id=$2 FOR UPDATE', [serviceId, providerId]);
        if (!s) throw notFound('Serviço');
        const used = await t.one('SELECT 1 FROM appointments WHERE provider_id=$1 AND services @> $2::jsonb LIMIT 1', [providerId, JSON.stringify([{ id: serviceId }])]);
        if (used) throw new HttpError(409, 'Este serviço possui histórico. Inative-o para preservar os atendimentos.', 'SERVICE_HAS_HISTORY');
        await t.query('DELETE FROM services WHERE id=$1', [serviceId]);
        await refreshSearchText(t, providerId);
      });
    },

    // ===== Categorias (leitura pública) =====
    async categoryTree() {
      const rows = await db.many('SELECT id, parent_id, slug, name, description FROM categories WHERE active ORDER BY sort_order, name');
      const children = new Map();
      for (const r of rows) if (r.parent_id) children.set(r.parent_id, [...(children.get(r.parent_id) ?? []), r]);
      const shape = (r) => ({ id: r.id, slug: r.slug, name: r.name, description: r.description });
      return rows.filter((r) => !r.parent_id).map((r) => ({ ...shape(r), subcategories: (children.get(r.id) ?? []).map(shape) }));
    },

    // ===== Favoritos =====
    async addFavorite(userId, providerId) {
      const p = await db.one("SELECT id FROM providers WHERE id=$1 AND status='active'", [providerId]);
      if (!p) throw notFound('Perfil');
      await db.query('INSERT INTO favorites(user_id, provider_id, created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [userId, providerId, ctx.now()]);
      return { providerId, favorited: true };
    },
    async removeFavorite(userId, providerId) {
      await db.query('DELETE FROM favorites WHERE user_id=$1 AND provider_id=$2', [userId, providerId]);
    },
    async listFavorites(userId, { page, pageSize }) {
      const total = (await db.one("SELECT count(*)::int n FROM favorites f JOIN providers p ON p.id=f.provider_id AND p.status='active' WHERE f.user_id=$1", [userId])).n;
      const rows = await db.many(
        `SELECT p.* FROM favorites f JOIN providers p ON p.id=f.provider_id AND p.status='active'
         WHERE f.user_id=$1 ORDER BY f.created_at DESC, p.id LIMIT $2 OFFSET $3`,
        [userId, pageSize, (page - 1) * pageSize],
      );
      return { rows: rows.map(publicProvider), total };
    },

    // ===== Verificação (lado prestador) =====
    async requestVerification(auth, providerId, d) {
      const m = await member(db, auth.user.id, providerId);
      if (m.role !== 'owner') throw new HttpError(403, 'Somente o proprietário solicita verificação.', 'FORBIDDEN');
      await ownFile(db, auth.user.id, d.fileId, ['verification_document']);
      try {
        const v = await db.one(
          'INSERT INTO verifications(provider_id, document_type, document_file_id, created_at) VALUES ($1,$2,$3,$4) RETURNING *',
          [providerId, d.documentType, d.fileId, ctx.now()],
        );
        return verification(v);
      } catch (error) {
        if (isUniqueViolation(error)) throw new HttpError(409, 'Já existe uma verificação pendente.', 'VERIFICATION_PENDING');
        throw error;
      }
    },
    async verificationStatus(auth, providerId) {
      await manager(db, auth.user.id, providerId);
      const p = await db.one('SELECT verified_at FROM providers WHERE id=$1', [providerId]);
      const rows = await db.many('SELECT * FROM verifications WHERE provider_id=$1 ORDER BY id DESC LIMIT 20', [providerId]);
      return { verified: Boolean(p.verified_at), verifiedAt: p.verified_at, requests: rows.map(verification) };
    },
  };
}

const verification = (v) => ({
  id: v.id,
  documentType: v.document_type,
  status: v.status,
  rejectionReason: v.rejection_reason || null,
  createdAt: v.created_at,
  reviewedAt: v.reviewed_at,
});
