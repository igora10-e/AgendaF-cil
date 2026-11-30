import { z } from 'zod';
import { normalizeCnpj } from '../utils/cnpj.js';
import { boolQuery, cents, email, id, pagination, slug, uf, uuid } from './common.js';

export const MEMBER_PERMISSIONS = ['services', 'agenda', 'requests', 'proposals', 'team', 'finance', 'appointments'];

const cnpj = z.string().transform((value, ctx) => {
  const digits = normalizeCnpj(value);
  if (!digits) {
    ctx.addIssue({ code: 'custom', message: 'CNPJ inválido.' });
    return z.NEVER;
  }
  return digits;
});
const text = (max) => z.string().trim().max(max);
const specialties = z.array(z.string().trim().min(2).max(40)).max(15);
const link = z.string().trim().max(200).url().refine((v) => /^https?:\/\//.test(v), 'Use http(s).');
const contactLinks = z
  .object({
    website: link.optional(),
    instagram: z.string().trim().max(60).regex(/^[A-Za-z0-9._]+$/).optional(),
    facebook: link.optional(),
    linkedin: link.optional(),
    whatsapp: z.string().trim().regex(/^\d{10,13}$/, 'Informe apenas dígitos com DDD.').optional(),
  })
  .strict();

const profileFields = {
  displayName: z.string().trim().min(2).max(100),
  headline: text(160),
  bio: text(2000),
  category: z.string().trim().min(2).max(80),
  categoryId: id,
  specialties,
  experienceYears: z.number().int().min(0).max(80),
  city: text(100),
  state: uf,
  publicPhone: z.string().trim().regex(/^\d{10,11}$/, 'Informe 10 ou 11 dígitos.'),
};

export const createProviderBody = z
  .object({
    kind: z.enum(['individual', 'company']),
    slug,
    legalName: z.string().trim().min(2).max(150).optional(),
    document: cnpj.optional(),
    ...Object.fromEntries(Object.entries(profileFields).map(([k, v]) => [k, k === 'displayName' ? v : v.optional()])),
  })
  .strict()
  .refine((d) => d.kind === 'company' || (!d.document && !d.legalName), { path: ['document'], message: 'CNPJ e razão social são exclusivos de empresas.' });

export const updateProviderBody = z
  .object({
    ...Object.fromEntries(Object.entries(profileFields).map(([k, v]) => [k, v.optional()])),
    legalName: z.string().trim().min(2).max(150).optional(),
    document: cnpj.optional(),
    showPhone: z.boolean().optional(),
    contactLinks: contactLinks.optional(),
    availability: z.enum(['available', 'busy', 'unavailable']).optional(),
    autoApprove: z.boolean().optional(),
    avatarFileId: uuid.nullable().optional(),
    coverFileId: uuid.nullable().optional(),
  })
  .strict();

export const providerIdParam = z.object({ id });
export const slugParam = z.object({ slug });
export const memberParams = z.object({ id, userId: id });
export const areaParams = z.object({ id, areaId: id });
export const portfolioParams = z.object({ id, itemId: id });
export const serviceParams = z.object({ id, serviceId: id });
export const favoriteParams = z.object({ providerId: id });

export const addMemberBody = z
  .object({
    email,
    role: z.enum(['manager', 'staff']).default('staff'),
    permissions: z.array(z.enum(MEMBER_PERMISSIONS)).max(MEMBER_PERMISSIONS.length).default([]),
    title: text(80).default(''),
  })
  .strict();
export const updateMemberBody = z
  .object({
    role: z.enum(['manager', 'staff']).optional(),
    permissions: z.array(z.enum(MEMBER_PERMISSIONS)).optional(),
    title: text(80).optional(),
  })
  .strict();

export const areaBody = z
  .object({
    city: z.string().trim().min(2).max(100),
    state: uf,
    region: text(100).default(''),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    radiusKm: z.number().int().min(1).max(500).optional(),
  })
  .strict()
  .refine((d) => (d.latitude === undefined) === (d.longitude === undefined), { path: ['latitude'], message: 'Informe latitude e longitude juntas.' });

export const portfolioBody = z
  .object({ title: z.string().trim().min(2).max(100), description: text(1000).default(''), fileId: uuid })
  .strict();

export const serviceBody = z
  .object({
    name: z.string().trim().min(2).max(100),
    description: text(1000).default(''),
    categoryId: id.optional(),
    priceType: z.enum(['fixed', 'from', 'hourly', 'quote']).default('fixed'),
    priceCents: cents.optional(),
    durationMinutes: z.number().int().min(15).max(1440).refine((v) => v % 15 === 0, 'A duração deve ser múltipla de 15 minutos.'),
    modalities: z.array(z.enum(['presential', 'remote', 'home'])).min(1).max(3).default(['presential']),
    active: z.boolean().default(true),
    color: z.enum(['sage', 'peach', 'lavender', 'blue']).default('sage'),
    imageFileIds: z.array(uuid).max(8).default([]),
  })
  .strict()
  .refine((d) => d.priceType === 'quote' || d.priceCents !== undefined, { path: ['priceCents'], message: 'Informe o preço (exceto sob orçamento).' });

export const verificationBody = z
  .object({ documentType: z.enum(['identity', 'cnh', 'cnpj', 'address_proof', 'certificate']), fileId: uuid })
  .strict();

export const searchQuery = pagination.extend({
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().max(80).optional().describe('Slug da categoria ou subcategoria (inclui filhas)'),
  city: z.string().trim().max(100).optional(),
  state: uf.optional(),
  modality: z.enum(['presential', 'remote', 'home']).optional(),
  minPriceCents: z.coerce.number().int().min(0).optional(),
  maxPriceCents: z.coerce.number().int().min(0).optional(),
  minRating: z.coerce.number().min(1).max(5).optional(),
  available: boolQuery.optional().describe('Somente prestadores com disponibilidade "available"'),
  verified: boolQuery.optional().describe('Somente verificados'),
  sort: z.enum(['relevance', 'rating', 'price']).default('relevance'),
});
export const suggestionsQuery = z.object({ q: z.string().trim().min(2).max(60) });
export const listQuery = pagination;
