import { createProvider } from '../src/services/providerService.js';
import { ok, signUp } from './helpers.js';

let n = 0;

/** Cria usuário + perfil de prestador ativo (com serviço e área de atendimento). */
export async function makeProvider(system, changes = {}) {
  n++;
  const { client, user, data } = await signUp(system, { email: `prestador${n}@example.com` });
  const provider = await system.db.tx(async (t) => {
    const row = await createProvider(t, system.ctx, { ...user, phone: data.phone }, {
      kind: changes.kind ?? 'individual',
      slug: changes.slug ?? `prestador-${n}`,
      displayName: changes.displayName ?? `Prestador ${n}`,
      city: changes.city ?? 'São Paulo',
      state: changes.state ?? 'SP',
      category: 'Reformas e reparos',
    });
    await t.query(
      `INSERT INTO services(provider_id, category_id, name, description, price_type, price_cents, duration_minutes)
       VALUES ($1,$2,'Serviço','Descrição do serviço','fixed',10000,60)`,
      [row.id, changes.categoryId ?? 1],
    );
    await t.query("INSERT INTO service_areas(provider_id, city, state) VALUES ($1,$2,$3)", [row.id, changes.city ?? 'São Paulo', changes.state ?? 'SP']);
    return row;
  });
  return { client, user, provider, data };
}

export const requestBody = (changes = {}) => ({
  title: 'Preciso pintar a sala',
  description: 'Pintura completa de uma sala de 20m2, com massa corrida.',
  categoryId: 1,
  city: 'São Paulo',
  state: 'SP',
  region: 'Zona Sul',
  budgetMinCents: 50000,
  budgetMaxCents: 150000,
  ...changes,
});

export const proposalBody = (providerId, changes = {}) => ({
  providerId,
  priceCents: 120000,
  executionDays: 5,
  conditions: 'Material por conta do cliente.',
  ...changes,
});

/** Fluxo completo do orçamento até o contrato concluído. Retorna o contrato. */
export async function completedContract(system, customer, pro, { priceCents = 120000, title } = {}) {
  const req = ok(await customer.client.post('/api/v1/requests', requestBody(title ? { title } : {})), 201);
  const proposal = ok(await pro.client.post(`/api/v1/requests/${req.id}/proposals`, proposalBody(pro.provider.id, { priceCents })), 201);
  const contract = ok(await customer.client.post(`/api/v1/proposals/${proposal.id}/accept`));
  ok(await pro.client.post(`/api/v1/contracts/${contract.id}/start`));
  return ok(await pro.client.post(`/api/v1/contracts/${contract.id}/complete`));
}

/** Insere um agendamento diretamente (o módulo de agenda é testado à parte). */
export async function insertAppointment(
  system,
  providerId,
  customerUserId,
  { status = 'completed', totalCents = 10000, start = new Date(Date.parse('2026-09-01T10:00:00-03:00') + (n + 1) * 7_200_000), name = 'Serviço' } = {},
) {
  const agenda = await system.db.one('SELECT id FROM agendas WHERE provider_id=$1 AND member_user_id IS NULL', [providerId]);
  n++;
  const client = await system.db.one(
    `INSERT INTO provider_clients(provider_id, user_id, name, email, phone, history_token)
     VALUES ($1,$2,'Cliente',$3,$4,$5) RETURNING id`,
    [providerId, customerUserId, `c${n}@x.com`, String(90000000 + n), `h${n}`],
  );
  const startsAt = new Date(start);
  return system.db.one(
    `INSERT INTO appointments(provider_id, agenda_id, client_id, customer_user_id, starts_at, ends_at, services, total_cents, status, token)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [providerId, agenda.id, client.id, customerUserId, startsAt, new Date(startsAt.getTime() + 3_600_000),
      JSON.stringify([{ id: 1, name, price: totalCents / 100 }]), totalCents, status, `t${n}`],
  );
}
