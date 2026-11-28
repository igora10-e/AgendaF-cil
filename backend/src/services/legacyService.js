/**
 * Serviços da API legada (/api/...) sobre o esquema PostgreSQL. Mantém formatos e regras
 * dos endpoints originais do AgendaFácil (veja docs/flows/legacy.md para o mapa legado -> v1).
 */
import { HttpError } from '../config/errors.js';
import { DAY, addDays, parse, stamp } from '../config/time.js';
import { isUniqueViolation } from '../database/index.js';
import { LABELS, APPOINTMENT_SELECT, legacyAppointment } from '../models/appointment.js';
import { legacyProfessional, legacyPublicProfile, legacyService } from '../models/legacy.js';
import { insideSchedule } from '../models/schedule.js';
import { fold } from '../utils/text.js';
import { canCancel, cancelByCustomer, changeStatus, createAppointment, defaultAgenda, isFree, pickServices, slots } from './bookingService.js';
import { searchTextFor } from './providerService.js';

const UNAUTH = () => new HttpError(401, 'Entre na sua conta para continuar.', 'UNAUTHENTICATED');
const PROFESSIONAL_SELECT = `SELECT p.*, u.name AS owner_name, u.email, u.phone, a.id AS agenda_id, a.schedule
  FROM providers p JOIN users u ON u.id = p.owner_user_id
  JOIN agendas a ON a.provider_id = p.id AND a.member_user_id IS NULL`;

export function createLegacyService(ctx) {
  const { db } = ctx;

  /** Prestador (individual) do usuário autenticado; 401 se a sessão não é de profissional. */
  async function professional(req, q = db) {
    if (!req.auth) throw UNAUTH();
    const row = await q.one(`${PROFESSIONAL_SELECT} WHERE p.owner_user_id=$1 AND p.kind='individual'`, [req.auth.user.id]);
    if (!row) throw UNAUTH();
    if (row.status === 'suspended') throw new HttpError(403, 'Esta conta está suspensa.', 'ACCOUNT_SUSPENDED');
    return row;
  }

  async function refreshSearch(q, providerId) {
    const p = await q.one('SELECT * FROM providers WHERE id=$1', [providerId]);
    const services = await q.many('SELECT name, description FROM services WHERE provider_id=$1 AND active', [providerId]);
    await q.query('UPDATE providers SET search_text=$2 WHERE id=$1', [providerId, searchTextFor(p, services)]);
  }

  const bySlug = async (q, slug) => {
    const p = await q.one(
      `SELECT p.*, u.name AS owner_name FROM providers p JOIN users u ON u.id = p.owner_user_id
       WHERE p.slug=$1 AND p.status='active' AND u.status='active'`,
      [slug],
    );
    if (!p) throw new HttpError(404, 'Página profissional não encontrada.', 'NOT_FOUND');
    return p;
  };

  return {
    professional,
    bySlug,
    legacyProfessional,

    async registerProfessional(data, hash, algo, { createProvider, createSession, meta }) {
      return db.tx(async (t) => {
        let user;
        try {
          user = await t.one(
            `INSERT INTO users(name, email, phone, password_hash, password_algo, password_changed_at, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$6,$6) RETURNING *`,
            [data.name, data.email, data.phone, hash, algo, ctx.now()],
          );
        } catch (error) {
          if (isUniqueViolation(error)) throw new HttpError(409, 'E-mail ou link personalizado já cadastrado.', 'CONFLICT');
          throw error;
        }
        await t.query("INSERT INTO user_roles(user_id, role) VALUES ($1,'client')", [user.id]);
        try {
          await createProvider(t, ctx, user, {
            kind: 'individual', slug: data.slug, displayName: data.business, category: 'Beleza e cuidados', publicPhone: data.phone,
          });
        } catch (error) {
          if (error.status === 409) throw new HttpError(409, 'E-mail ou link personalizado já cadastrado.', 'CONFLICT');
          throw error;
        }
        await t.query('UPDATE providers SET show_phone=true WHERE owner_user_id=$1', [user.id]);
        const session = await createSession(t, user.id, { method: 'legacy', ip: meta.ip, userAgent: meta.userAgent });
        const row = await professional({ auth: { user } }, t);
        return { token: session.token, payload: legacyProfessional(row) };
      });
    },

    async updateProfile(req, data) {
      return db.tx(async (t) => {
        const p = await professional(req, t);
        try {
          const emailChanged = data.email.toLowerCase() !== String(p.email).toLowerCase();
          await t.query(
            `UPDATE users SET name=$2, email=$3, phone=$4, updated_at=$5,
               email_verified_at = CASE WHEN $6 THEN NULL ELSE email_verified_at END WHERE id=$1`,
            [p.owner_user_id, data.name, data.email, data.phone, ctx.now(), emailChanged],
          );
          if (emailChanged) {
            // Novo e-mail não é considerado verificado; as demais sessões são encerradas (anti pré-sequestro).
            await ctx.services.auth.sendVerificationEmail(t, p.owner_user_id);
            await t.query(
              "UPDATE sessions SET revoked_at=$2, revoked_reason='email_changed' WHERE user_id=$1 AND revoked_at IS NULL AND id<>$3",
              [p.owner_user_id, ctx.now(), req.auth.session.id],
            );
          }
          await t.query(
            `UPDATE providers SET display_name=$2, slug=$3, bio=$4, photo=$5, auto_approve=$6, category=$7, city=$8,
               public_phone=$9, updated_at=$10 WHERE id=$1`,
            [p.id, data.business, data.slug, data.bio, data.photo, data.auto_approve, data.category, data.city, data.phone, ctx.now()],
          );
        } catch (error) {
          if (isUniqueViolation(error)) throw new HttpError(409, 'E-mail ou link personalizado já utilizado.', 'CONFLICT');
          throw error;
        }
        await refreshSearch(t, p.id);
        return legacyProfessional(await professional(req, t));
      });
    },

    async listServices(req) {
      const p = await professional(req);
      return (await db.many('SELECT * FROM services WHERE provider_id=$1 ORDER BY id', [p.id])).map(legacyService);
    },
    addService: (req, d) =>
      db.tx(async (t) => {
        const p = await professional(req, t);
        const row = await t.one(
          `INSERT INTO services(provider_id, name, description, duration_minutes, price_cents, active, color, search_text, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING *`,
          [p.id, d.name, d.description, d.duration, Math.round(d.price * 100), d.active, d.color, fold(`${d.name} ${d.description}`), ctx.now()],
        );
        await refreshSearch(t, p.id);
        return legacyService(row);
      }),
    editService: (req, id, d) =>
      db.tx(async (t) => {
        const p = await professional(req, t);
        const row = await t.one(
          `UPDATE services SET name=$3, description=$4, duration_minutes=$5, price_cents=$6, active=$7, color=$8, search_text=$9, updated_at=$10
           WHERE id=$1 AND provider_id=$2 RETURNING *`,
          [id, p.id, d.name, d.description, d.duration, Math.round(d.price * 100), d.active, d.color, fold(`${d.name} ${d.description}`), ctx.now()],
        );
        if (!row) throw new HttpError(404, 'Serviço não encontrado.', 'NOT_FOUND');
        await refreshSearch(t, p.id);
        return legacyService(row);
      }),
    deleteService: (req, id) =>
      db.tx(async (t) => {
        const p = await professional(req, t);
        if (!(await t.one('SELECT 1 FROM services WHERE id=$1 AND provider_id=$2', [id, p.id]))) throw new HttpError(404, 'Serviço não encontrado.', 'NOT_FOUND');
        const used = await t.one(
          `SELECT 1 FROM appointments a, jsonb_array_elements(a.services) e WHERE a.provider_id=$1 AND (e->>'id')::bigint=$2 LIMIT 1`,
          [p.id, id],
        );
        if (used) throw new HttpError(409, 'Este serviço possui histórico. Inative-o para preservar os atendimentos.', 'SERVICE_HAS_HISTORY');
        await t.query('DELETE FROM services WHERE id=$1 AND provider_id=$2', [id, p.id]);
        await refreshSearch(t, p.id);
        return { ok: true };
      }),

    saveSchedule: (req, days) =>
      db.tx(async (t) => {
        const p = await professional(req, t);
        await t.query('SELECT id FROM agendas WHERE id=$1 FOR UPDATE', [p.agenda_id]);
        const upcoming = await t.many(
          "SELECT starts_at, ends_at FROM appointments WHERE agenda_id=$1 AND status IN ('pending','confirmed') AND ends_at>$2",
          [p.agenda_id, ctx.now()],
        );
        if (upcoming.some((r) => !insideSchedule(days, new Date(r.starts_at), new Date(r.ends_at))))
          throw new HttpError(409, 'A nova jornada conflita com reservas existentes. Ajuste ou cancele essas reservas primeiro.', 'SCHEDULE_CONFLICT');
        await t.query('UPDATE agendas SET schedule=$2 WHERE id=$1', [p.agenda_id, JSON.stringify(days)]);
        return { schedule: days };
      }),

    async listBlocks(req) {
      const p = await professional(req);
      return (await db.many('SELECT * FROM agenda_blocks WHERE agenda_id=$1 AND ends_at>$2 ORDER BY starts_at', [p.agenda_id, ctx.now()])).map((b) => ({
        id: b.id, professional_id: p.id, start: stamp(b.starts_at), end: stamp(b.ends_at), reason: b.reason,
      }));
    },
    addBlock: (req, data) => {
      const start = parse(data.start);
      const end = parse(data.end);
      if (start >= end || end <= ctx.now()) throw new HttpError(422, 'Informe um período futuro válido.');
      return db.tx(async (t) => {
        const p = await professional(req, t);
        await t.query('SELECT id FROM agendas WHERE id=$1 FOR UPDATE', [p.agenda_id]);
        if (!(await isFree(t, p.agenda_id, start, end))) throw new HttpError(409, 'O bloqueio conflita com um agendamento ou bloqueio existente.', 'BLOCK_CONFLICT');
        const row = await t.one('INSERT INTO agenda_blocks(agenda_id, starts_at, ends_at, reason, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [p.agenda_id, start, end, data.reason, req.auth.user.id, ctx.now()]);
        return { id: row.id };
      });
    },
    async removeBlock(req, id) {
      const p = await professional(req);
      const result = await db.query('DELETE FROM agenda_blocks WHERE id=$1 AND agenda_id=$2', [id, p.agenda_id]);
      if (!result.rowCount) throw new HttpError(404, 'Bloqueio não encontrado.', 'NOT_FOUND');
      return { ok: true };
    },

    async listAppointments(req, start, end) {
      const p = await professional(req);
      const args = [p.id];
      let sql = `${APPOINTMENT_SELECT} WHERE a.provider_id=$1`;
      if (start) sql += ` AND a.starts_at>=$${args.push(parse(`${start}T00:00:00-03:00`))}`;
      if (end) sql += ` AND a.starts_at<$${args.push(parse(`${addDays(end, 1)}T00:00:00-03:00`))}`;
      return (await db.many(`${sql} ORDER BY a.starts_at`, args)).map((r) => legacyAppointment(r));
    },
    addAppointment: (req, data) =>
      db.tx(async (t) => {
        const p = await professional(req, t);
        const row = await createAppointment(t, ctx, { provider: p, agendaId: p.agenda_id, contact: { name: data.name, email: data.email, phone: data.phone }, serviceIds: data.service_ids, start: data.start, notes: data.notes, source: 'manual', actorUserId: req.auth.user.id });
        return legacyAppointment(row, true);
      }),
    changeStatus: (req, id, status) =>
      db.tx(async (t) => {
        const p = await professional(req, t);
        return legacyAppointment(await changeStatus(t, ctx, id, status, { providerId: p.id, actorUserId: req.auth.user.id }));
      }),

    async listClients(req) {
      const p = await professional(req);
      const rows = await db.many(
        `SELECT c.id, c.name, c.email, c.phone, count(a.id)::int AS bookings,
                COALESCE(sum(CASE WHEN a.status='completed' THEN a.total_cents ELSE 0 END),0)::int AS spent, max(a.starts_at) AS last_visit
         FROM provider_clients c LEFT JOIN appointments a ON a.client_id=c.id WHERE c.provider_id=$1
         GROUP BY c.id ORDER BY lower(c.name), c.id`,
        [p.id],
      );
      return rows.map((r) => ({ ...r, spent: r.spent / 100, last_visit: r.last_visit ? stamp(r.last_visit) : null }));
    },
    async clientHistory(req, id) {
      const p = await professional(req);
      return (await db.many(`${APPOINTMENT_SELECT} WHERE a.client_id=$1 AND a.provider_id=$2 ORDER BY a.starts_at DESC`, [id, p.id])).map((r) => legacyAppointment(r));
    },
    async reports(req, start, end) {
      const p = await professional(req);
      const span = (parse(end) - parse(start)) / DAY;
      if (span < 0 || span > 366) throw new HttpError(422, 'Selecione um período de até um ano.');
      const rows = await db.many('SELECT starts_at, status, total_cents FROM appointments WHERE provider_id=$1 AND starts_at>=$2 AND starts_at<$3', [p.id, parse(`${start}T00:00:00-03:00`), parse(`${addDays(end, 1)}T00:00:00-03:00`)]);
      const daily = Array.from({ length: span + 1 }, (_, i) => ({ date: addDays(start, i), revenue: 0, completed: 0 }));
      const dates = new Map(daily.map((d) => [d.date, d]));
      const counts = Object.fromEntries(Object.keys(LABELS).map((s) => [s, 0]));
      let cents = 0;
      for (const r of rows) {
        counts[r.status]++;
        if (r.status === 'completed') {
          const day = dates.get(stamp(r.starts_at).slice(0, 10));
          day.revenue += r.total_cents;
          day.completed++;
          cents += r.total_cents;
        }
      }
      daily.forEach((d) => {
        d.revenue /= 100;
      });
      const revenue = cents / 100;
      return { revenue, completed: counts.completed, counts, daily, average: counts.completed ? revenue / counts.completed : 0 };
    },
    async notifications(req) {
      const p = await professional(req);
      return (await db.many('SELECT * FROM outbox WHERE provider_id=$1 ORDER BY id DESC LIMIT 100', [p.id])).map((r) => ({
        id: r.id, professional_id: r.provider_id, recipient: r.recipient, subject: r.subject, body: r.body,
        status: r.status, created: stamp(r.created_at), attempts: r.attempts, error: r.last_error,
      }));
    },

    // ===== público =====
    async explore({ q = '', category = '', city = '' }) {
      const services = await db.many(
        `SELECT s.* FROM services s JOIN providers p ON p.id=s.provider_id WHERE s.active AND p.status='active' ORDER BY s.id`,
      );
      const offerings = new Map();
      for (const s of services) offerings.set(s.provider_id, [...(offerings.get(s.provider_id) ?? []), legacyService(s)]);
      const rows = await db.many(
        `SELECT p.*, u.name AS owner_name FROM providers p JOIN users u ON u.id=p.owner_user_id
         WHERE p.status='active' AND u.status='active' ORDER BY lower(p.display_name), p.id`,
      );
      const profiles = rows.flatMap((row) => {
        const selected = offerings.get(row.id);
        if (!selected?.length) return [];
        return [{ ...legacyPublicProfile(row), services: selected, min_price: Math.min(...selected.map((s) => s.price)), service_count: selected.length }];
      });
      const categories = [...new Set(profiles.map((p) => p.category))].sort();
      const cities = [...new Set(profiles.map((p) => p.city).filter(Boolean))].sort();
      const tokens = fold(q).split(/\s+/).filter(Boolean);
      return {
        professionals: profiles.filter((p) => {
          if (category && fold(p.category) !== fold(category)) return false;
          if (city && fold(p.city) !== fold(city)) return false;
          const searchable = fold([p.name, p.business, p.bio, p.category, p.city, ...p.services.flatMap((s) => [s.name, s.description])].join(' '));
          return tokens.every((token) => searchable.includes(token));
        }),
        categories,
        cities,
      };
    },
    async profile(slug) {
      const p = await bySlug(db, slug);
      return { profile: legacyPublicProfile(p), services: (await db.many('SELECT * FROM services WHERE provider_id=$1 AND active ORDER BY id', [p.id])).map(legacyService) };
    },
    async slots(slug, day, ids) {
      const p = await bySlug(db, slug);
      return { slots: await slots(db, ctx, { agenda: await defaultAgenda(db, p.id), provider: p, day, ids }) };
    },
    book: (slug, data, account) =>
      db.tx(async (t) => {
        const p = await bySlug(t, slug);
        const agenda = await defaultAgenda(t, p.id);
        const row = await createAppointment(t, ctx, { provider: p, agendaId: agenda.id, contact: { name: data.name, email: data.email, phone: data.phone }, serviceIds: data.service_ids, start: data.start, notes: data.notes, customerUserId: account?.id ?? null });
        return legacyAppointment(row, true);
      }),
    async clientBookings(account) {
      const rows = await db.many(`${APPOINTMENT_SELECT} WHERE a.customer_user_id=$1 ORDER BY a.starts_at DESC`, [account.id]);
      const ids = [...new Set(rows.map((r) => r.provider_id))];
      const providers = new Map((await db.many('SELECT p.id, p.display_name, p.slug, p.category, p.city, u.name AS owner_name FROM providers p JOIN users u ON u.id=p.owner_user_id WHERE p.id = ANY($1::bigint[])', [ids])).map((p) => [p.id, p]));
      const now = ctx.now();
      return rows.map((r) => {
        const p = providers.get(r.provider_id);
        return { ...legacyAppointment(r, true), business: p.display_name, professional_name: p.owner_name, slug: p.slug, category: p.category, city: p.city, can_cancel: canCancel(r, now) };
      });
    },
    async reservation(token) {
      const row = await db.one(`${APPOINTMENT_SELECT} WHERE a.token=$1`, [token]);
      if (!row) throw new HttpError(404, 'Reserva não encontrada. Confira seu link privado.', 'NOT_FOUND');
      const p = await db.one('SELECT p.*, u.name AS owner_name FROM providers p JOIN users u ON u.id=p.owner_user_id WHERE p.id=$1', [row.provider_id]);
      return { appointment: legacyAppointment(row, true), profile: legacyPublicProfile(p), can_cancel: canCancel(row, ctx.now()) };
    },
    cancel: (token) => db.tx(async (t) => (await cancelByCustomer(t, ctx, null, { token }), { ok: true })),
    async history(token) {
      const client = await db.one('SELECT * FROM provider_clients WHERE history_token=$1', [token]);
      if (!client) throw new HttpError(404, 'Histórico não encontrado. Utilize o link do comprovante.', 'NOT_FOUND');
      return {
        name: client.name,
        appointments: (await db.many(`${APPOINTMENT_SELECT} WHERE a.client_id=$1 AND a.customer_user_id IS NULL ORDER BY a.starts_at DESC`, [client.id])).map((r) => legacyAppointment(r, true)),
      };
    },
    pickServices,
  };
}
