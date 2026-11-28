import { application, expectStatus } from './helpers.js';

export const professionalRegistration = (changes = {}) => ({
  name: 'Marina Almeida',
  email: 'marina@example.com',
  phone: '11987654321',
  password: 'Agenda@123',
  business: 'Studio Marina',
  slug: 'studio-marina',
  ...changes,
});

export const clientRegistration = (changes = {}) => ({
  name: 'Ana Carolina',
  email: 'ana@example.com',
  phone: '11999998888',
  password: 'Cliente@123',
  ...changes,
});

export const booking = (service, changes = {}) => ({
  name: 'Ana Carolina',
  email: 'ana@example.com',
  phone: '11999998888',
  service_ids: [service.id],
  start: '2026-10-05T10:00:00-03:00',
  ...changes,
});

/** Sistema com profissional legado autenticado e um serviço de R$ 100 / 60 min. */
export async function fixture(t, options) {
  const system = await application(t, options);
  system.professional = expectStatus(await system.client.post('/api/auth/register', professionalRegistration()), 201);
  system.service = expectStatus(
    await system.client.post('/api/services', { name: 'Consulta', description: 'Atendimento inicial', duration: 60, price: 100, color: 'sage' }),
    201,
  );
  return system;
}
