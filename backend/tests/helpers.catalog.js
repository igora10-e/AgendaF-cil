import { ok, signUp } from './helpers.js';

export const png = (extra = 16) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(extra, 1)]);
export const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20, 2)]);
export const pdf = () => Buffer.from('%PDF-1.4\n%fake\n');

export const upload = (client, purpose, buffer, type = 'image/png', headers = {}) =>
  client.request('POST', `/api/v1/files?purpose=${purpose}`, buffer, { 'Content-Type': type, ...headers });

export const CNPJ = '11.222.333/0001-81';

let n = 0;
/** Usuário + perfil de prestador. */
export async function makeProvider(system, { kind = 'individual', ...changes } = {}, userChanges = {}) {
  n++;
  const who = await signUp(system, userChanges);
  const body = { kind, slug: `prestador-${n}`, displayName: `Prestador ${n}`, city: 'Palmas', state: 'TO', ...(kind === 'company' ? { legalName: 'Empresa Ltda', document: CNPJ } : {}), ...changes };
  const provider = ok(await who.client.post('/api/v1/providers', body), 201);
  return { ...who, provider };
}

export async function addService(client, providerId, changes = {}) {
  return ok(
    await client.post(`/api/v1/providers/${providerId}/services`, { name: 'Corte de cabelo', description: 'Corte masculino', priceCents: 5000, durationMinutes: 30, ...changes }),
    201,
  );
}
