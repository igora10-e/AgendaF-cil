import { HttpError, notFound } from '../config/errors.js';
import { addDays, dayKey, parse, stamp, DAY } from '../config/time.js';
import { offset } from '../validators/common.js';
import { requireMembership } from './providerService.js';

/**
 * Financeiro do prestador. Os valores são REGISTROS do próprio sistema/prestador: o status
 * "received" é uma declaração do prestador (declaredBy), não confirmação de gateway/banco.
 */
const OCCURRED = 'COALESCE(a.starts_at, c.completed_at, fe.created_at)';

export const csvCell = (value) => {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; // neutraliza injeção de fórmulas
  return /[",\n\r;]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
const money = (cents) => `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

function range(ctx, { from, to }) {
  const today = dayKey(ctx.now());
  const start = from ?? `${today.slice(0, 7)}-01`;
  const end = to ?? today;
  const days = (parse(end) - parse(start)) / DAY;
  if (!(days >= 0) || days > 366) throw new HttpError(422, 'Selecione um período de até um ano.', 'INVALID_PERIOD');
  return {
    start,
    end,
    days: days + 1,
    startAt: parse(`${start}T00:00:00-03:00`),
    endAt: parse(`${addDays(end, 1)}T00:00:00-03:00`),
  };
}

export function createFinanceService(ctx) {
  const { db } = ctx;

  /** Garante entradas para atendimentos concluídos (idempotente, por UNIQUE appointment_id). */
  async function syncEntries(providerId) {
    await db.query(
      `INSERT INTO financial_entries(provider_id, appointment_id, description, amount_cents, status, source, created_at)
       SELECT a.provider_id, a.id, 'Atendimento #' || a.id, a.total_cents, 'pending', 'appointment', $2
       FROM appointments a WHERE a.provider_id=$1 AND a.status='completed' AND a.contract_id IS NULL ON CONFLICT (appointment_id) DO NOTHING`,
      [providerId, ctx.now()],
    );
    await db.query(
      `INSERT INTO financial_entries(provider_id, contract_id, description, amount_cents, status, source, created_at)
       SELECT k.provider_id, k.id, 'Orçamento: ' || left(r.title, 180), k.price_cents, 'pending', 'contract', $2
       FROM contracts k JOIN service_requests r ON r.id=k.request_id
       WHERE k.provider_id=$1 AND k.status='completed' ON CONFLICT (contract_id) DO NOTHING`,
      [providerId, ctx.now()],
    );
  }

  async function rows(providerId, startAt, endAt) {
    return db.many(
      `SELECT fe.id, fe.amount_cents AS cents, fe.status, fe.source, fe.description, ${OCCURRED} AS occurred_at,
              a.client_id, c.customer_user_id, a.services, sr.title
       FROM financial_entries fe LEFT JOIN appointments a ON a.id=fe.appointment_id
         LEFT JOIN contracts c ON c.id=fe.contract_id LEFT JOIN service_requests sr ON sr.id=c.request_id
       WHERE fe.provider_id=$1 AND ${OCCURRED} >= $2 AND ${OCCURRED} < $3 ORDER BY occurred_at`,
      [providerId, startAt, endAt],
    );
  }

  function aggregate(list) {
    const live = list.filter((r) => r.status !== 'cancelled');
    const completed = live.filter((r) => r.source !== 'manual');
    const revenue = live.reduce((s, r) => s + r.cents, 0);
    const sum = (status) => live.filter((r) => r.status === status).reduce((s, r) => s + r.cents, 0);
    const visits = new Map();
    for (const r of completed) {
      const key = r.client_id ? `c${r.client_id}` : `u${r.customer_user_id}`;
      visits.set(key, (visits.get(key) ?? 0) + 1);
    }
    const monthly = new Map();
    const byService = new Map();
    for (const r of live) {
      const month = stamp(r.occurred_at).slice(0, 7);
      const m = monthly.get(month) ?? { month, revenueCents: 0, services: 0 };
      m.revenueCents += r.cents;
      if (r.source !== 'manual') m.services++;
      monthly.set(month, m);
      const items = Array.isArray(r.services) && r.services.length
        ? r.services.map((s) => ({ name: s.name, cents: s.price_cents ?? Math.round((s.price ?? 0) * 100) }))
        : [{ name: r.title ? `Orçamento: ${r.title}` : r.description, cents: r.cents }];
      for (const item of items) {
        const e = byService.get(item.name) ?? { name: item.name, count: 0, revenueCents: 0 };
        e.count++;
        e.revenueCents += item.cents;
        byService.set(item.name, e);
      }
    }
    return {
      revenueCents: revenue,
      receivedCents: sum('received'),
      pendingCents: sum('pending'),
      servicesDone: completed.length,
      averageTicketCents: completed.length ? Math.round(revenue / completed.length) : 0,
      recurringClients: [...visits.values()].filter((n) => n >= 2).length,
      monthly: [...monthly.values()],
      byService: [...byService.values()].sort((a, b) => b.revenueCents - a.revenueCents),
    };
  }

  const delta = (current, previous) => ({
    current,
    previous,
    changePercent: previous ? Math.round(((current - previous) / previous) * 1000) / 10 : null,
  });

  return {
    async summary(user, providerId, query) {
      await requireMembership(db, user.id, providerId, 'finance');
      const p = range(ctx, query);
      await syncEntries(providerId);
      const current = aggregate(await rows(providerId, p.startAt, p.endAt));
      const prevStart = new Date(p.startAt.getTime() - p.days * DAY);
      const previous = aggregate(await rows(providerId, prevStart, p.startAt));
      const cancelled = await db.one(
        `SELECT (SELECT count(*) FROM appointments WHERE provider_id=$1 AND status='cancelled' AND contract_id IS NULL AND starts_at >= $2 AND starts_at < $3)::int
              + (SELECT count(*) FROM contracts WHERE provider_id=$1 AND status='cancelled' AND cancelled_at >= $2 AND cancelled_at < $3)::int AS n,
                (SELECT count(*) FROM appointments WHERE provider_id=$1 AND status='absent' AND starts_at >= $2 AND starts_at < $3)::int AS absent`,
        [providerId, p.startAt, p.endAt],
      );
      const pendingTotal = await db.one(
        "SELECT COALESCE(sum(amount_cents),0)::int AS cents FROM financial_entries WHERE provider_id=$1 AND status='pending'",
        [providerId],
      );
      return {
        period: { from: p.start, to: p.end },
        ...current,
        cancelledCount: cancelled.n,
        absentCount: cancelled.absent,
        pendingTotalCents: pendingTotal.cents,
        comparison: {
          revenueCents: delta(current.revenueCents, previous.revenueCents),
          servicesDone: delta(current.servicesDone, previous.servicesDone),
          averageTicketCents: delta(current.averageTicketCents, previous.averageTicketCents),
        },
        notice: 'Valores registrados na plataforma; "recebido" é declarado pelo prestador e não é confirmação de pagamento.',
      };
    },

    async entries(user, providerId, { status, from, to, page, pageSize }) {
      await requireMembership(db, user.id, providerId, 'finance');
      await syncEntries(providerId);
      const startAt = from ? parse(`${from}T00:00:00-03:00`) : new Date(0);
      const endAt = to ? parse(`${addDays(to, 1)}T00:00:00-03:00`) : new Date(ctx.now().getTime() + 366 * DAY);
      const params = [providerId, startAt, endAt, status ?? null];
      const where = `fe.provider_id=$1 AND ${OCCURRED} >= $2 AND ${OCCURRED} < $3 AND ($4::text IS NULL OR fe.status=$4)`;
      const from_ = `FROM financial_entries fe LEFT JOIN appointments a ON a.id=fe.appointment_id LEFT JOIN contracts c ON c.id=fe.contract_id`;
      const total = (await db.one(`SELECT count(*)::int n ${from_} WHERE ${where}`, params)).n;
      const list = await db.many(
        `SELECT fe.id, fe.description, fe.amount_cents AS "amountCents", fe.status, fe.source, fe.received_at AS "receivedAt",
           (fe.declared_by IS NOT NULL) AS "declaredByProvider", fe.appointment_id AS "appointmentId", fe.contract_id AS "contractId",
           ${OCCURRED} AS "occurredAt"
         ${from_} WHERE ${where} ORDER BY ${OCCURRED} DESC, fe.id DESC LIMIT $5 OFFSET $6`,
        [...params, pageSize, offset({ page, pageSize })],
      );
      return { rows: list, total };
    },

    async addManual(user, providerId, data) {
      await requireMembership(db, user.id, providerId, 'finance');
      return db.one(
        `INSERT INTO financial_entries(provider_id, description, amount_cents, status, source, created_at)
         VALUES ($1,$2,$3,'pending','manual',$4)
         RETURNING id, description, amount_cents AS "amountCents", status, source`,
        [providerId, data.description, data.amountCents, ctx.now()],
      );
    },

    /** Declaração do prestador de que recebeu (não é confirmação de gateway). */
    async markReceived(user, providerId, entryId) {
      await requireMembership(db, user.id, providerId, 'finance');
      return db.tx(async (t) => {
        const entry = await t.one('SELECT * FROM financial_entries WHERE id=$1 AND provider_id=$2 FOR UPDATE', [entryId, providerId]);
        if (!entry) throw notFound('Lançamento');
        if (entry.status !== 'pending')
          throw new HttpError(409, 'Apenas lançamentos pendentes podem ser marcados como recebidos.', 'INVALID_TRANSITION');
        return t.one(
          `UPDATE financial_entries SET status='received', received_at=$2, declared_by=$3 WHERE id=$1
           RETURNING id, description, amount_cents AS "amountCents", status, received_at AS "receivedAt", true AS "declaredByProvider"`,
          [entryId, ctx.now(), user.id],
        );
      });
    },

    async exportCsv(user, providerId, query) {
      await requireMembership(db, user.id, providerId, 'finance');
      const p = range(ctx, query);
      await syncEntries(providerId);
      const list = await rows(providerId, p.startAt, p.endAt);
      const header = ['data', 'origem', 'descricao', 'valor_brl', 'status', 'declarado_pelo_prestador'];
      const lines = list.map((r) =>
        [stamp(r.occurred_at).slice(0, 10), r.source, r.description, money(r.cents), r.status,
          r.status === 'received' ? 'sim' : 'nao'].map(csvCell).join(','),
      );
      return `﻿${[header.join(','), ...lines].join('\r\n')}\r\n`;
    },
  };
}
