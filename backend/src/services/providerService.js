import { HttpError } from '../config/errors.js';
import { isUniqueViolation } from '../database/index.js';
import { fold } from '../utils/text.js';

export function defaultSchedule() {
  return Array.from({ length: 7 }, (_, i) => ({
    enabled: i < 6,
    start: '09:00',
    end: i < 5 ? '18:00' : '14:00',
    has_break: i < 5,
    break_start: '12:00',
    break_end: '13:00',
  }));
}

export const searchTextFor = (provider, services = []) =>
  fold(
    [
      provider.display_name,
      provider.legal_name,
      provider.headline,
      provider.bio,
      provider.category,
      provider.city,
      ...(provider.specialties ?? []),
      ...services.flatMap((s) => [s.name, s.description]),
    ]
      .filter(Boolean)
      .join(' '),
  );

/**
 * Cria um prestador (individual ou empresa) com: vínculo de dono, agenda padrão e papel do usuário.
 * Deve rodar dentro de uma transação (`t`).
 */
export async function createProvider(t, ctx, user, data) {
  const kind = data.kind ?? 'individual';
  const provider = {
    display_name: data.displayName,
    legal_name: data.legalName ?? null,
    headline: data.headline ?? '',
    bio: data.bio ?? '',
    category: data.category ?? 'Outros serviços',
    city: data.city ?? '',
    specialties: data.specialties ?? [],
  };
  let row;
  try {
    row = await t.one(
      `INSERT INTO providers(kind, owner_user_id, slug, display_name, legal_name, document, headline, bio, category,
         category_id, city, state, public_phone, auto_approve, search_text, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16) RETURNING *`,
      [
        kind,
        user.id,
        data.slug,
        provider.display_name,
        provider.legal_name,
        data.document ?? null,
        provider.headline,
        provider.bio,
        provider.category,
        data.categoryId ?? null,
        provider.city,
        data.state ?? '',
        data.publicPhone ?? user.phone ?? '',
        data.autoApprove ?? true,
        searchTextFor(provider),
        ctx.now(),
      ],
    );
  } catch (error) {
    if (isUniqueViolation(error, 'slug')) throw new HttpError(409, 'Link personalizado já utilizado.', 'SLUG_TAKEN');
    if (isUniqueViolation(error, 'one_individual'))
      throw new HttpError(409, 'Você já possui um perfil profissional.', 'PROVIDER_EXISTS');
    throw error;
  }
  await t.query(
    `INSERT INTO provider_members(provider_id, user_id, role, permissions)
     VALUES ($1,$2,'owner','{services,agenda,requests,proposals,team,finance,appointments}')`,
    [row.id, user.id],
  );
  await t.query('INSERT INTO agendas(provider_id, name, schedule) VALUES ($1,$2,$3)', [
    row.id,
    row.display_name,
    JSON.stringify(data.schedule ?? defaultSchedule()),
  ]);
  const role = kind === 'company' ? 'company' : 'professional';
  await t.query('INSERT INTO user_roles(user_id, role) VALUES ($1,$2) ON CONFLICT DO NOTHING', [user.id, role]);
  return row;
}

/**
 * Exige que o usuário seja membro ativo do prestador (com a permissão informada, se houver).
 * Dono e gerente têm todas as permissões. Retorna o vínculo. Evita BOLA/IDOR.
 */
export async function requireMembership(q, userId, providerId, permission = null) {
  const member = await q.one(
    `SELECT m.*, p.status AS provider_status FROM provider_members m JOIN providers p ON p.id = m.provider_id
     WHERE m.provider_id=$1 AND m.user_id=$2 AND m.status='active'`,
    [providerId, userId],
  );
  if (!member) throw new HttpError(404, 'Prestador não encontrado.', 'NOT_FOUND');
  if (permission && !['owner', 'manager'].includes(member.role) && !member.permissions.includes(permission))
    throw new HttpError(403, 'Você não tem permissão para esta ação.', 'FORBIDDEN');
  return member;
}
