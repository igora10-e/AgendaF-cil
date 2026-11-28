import { HttpError, positiveId } from '../config/errors.js';
import { validDay } from '../config/time.js';
import { validateBooking, validateClientRegister, validateRegister } from '../config/validation.js';
import { hashToken } from '../middlewares/auth.js';
import { cookieOptions } from '../middlewares/security.js';
import { legacyClientAccount } from '../models/legacy.js';
import { casefold } from '../models/appointment.js';
import { createAuthService } from '../services/authService.js';
import { createProvider } from '../services/providerService.js';
import { hashPassword } from '../utils/password.js';

const CLIENT_COOKIE = 'agenda_client_session';
const BAD_LOGIN = () => new HttpError(401, 'E-mail ou senha incorretos.', 'INVALID_CREDENTIALS');

function query(value, max) {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > max) throw new HttpError(422, 'Filtro inválido.');
  return value;
}

export function createLegacyController(ctx, service) {
  const { db, config } = ctx;
  const auth = ctx.services.auth ?? createAuthService(ctx);
  const meta = (req) => ({ req, ip: req.ip, userAgent: req.get('User-Agent') });
  // Cookies legados usam SameSite=Strict (compatível com o frontend atual).
  const legacyCookie = () => ({ ...cookieOptions(config), sameSite: 'strict' });
  const setCookie = (res, name, token) => res.cookie(name, token, { ...legacyCookie(), maxAge: config.sessionTtlMs });
  const optionalDay = (value) => (value === undefined ? undefined : validDay(value));

  /** Conta de cliente pelo cookie dedicado (independente da sessão de profissional). */
  async function clientIdentity(req) {
    const token = req.cookies?.[CLIENT_COOKIE];
    if (!token) return null;
    const row = await db.one(
      `SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
       WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>$2 AND u.status='active'`,
      [hashToken(token), ctx.now()],
    );
    if (!row) throw new HttpError(401, 'Sua sessão de cliente expirou. Entre novamente.', 'UNAUTHENTICATED');
    return row;
  }
  const requireClient = async (req) => {
    const row = await clientIdentity(req);
    if (!row) throw new HttpError(401, 'Entre como cliente para ver seus agendamentos.', 'UNAUTHENTICATED');
    return row;
  };

  return {
    // ===== autenticação do profissional =====
    register: async (req, res) => {
      const data = validateRegister(req.body);
      const { hash, algo } = await hashPassword(data.password, config);
      const result = await service.registerProfessional(data, hash, algo, { createProvider, createSession: auth.createSession, meta: meta(req) });
      setCookie(res, 'agenda_session', result.token);
      res.status(201);
      return result.payload;
    },
    login: async (req, res) => {
      const { email, password } = req.valid.body;
      const { user, session } = await auth.login({ email, password }, meta(req));
      let row;
      try {
        row = await service.professional({ auth: { user } });
      } catch {
        // Usuário sem perfil profissional: não mantém sessão criada e responde como credencial inválida.
        await db.query("UPDATE sessions SET revoked_at=$2, revoked_reason='not_professional' WHERE token_hash=$1", [hashToken(session.token), ctx.now()]);
        throw BAD_LOGIN();
      }
      setCookie(res, 'agenda_session', session.token);
      return service.legacyProfessional(row);
    },
    me: async (req) => service.legacyProfessional(await service.professional(req)),
    logout: async (req, res) => {
      if (req.auth) await auth.logout(req.auth.session.id, meta(req));
      res.clearCookie('agenda_session', legacyCookie());
      return { ok: true };
    },
    recover: async (req) => {
      await auth.forgotPassword({ email: req.valid.body.email }, meta(req));
      return { message: 'Se este e-mail estiver cadastrado, enviaremos um link de recuperação.' };
    },
    reset: async (req) => {
      await auth.resetPassword(req.valid.body, meta(req));
      return { ok: true };
    },

    // ===== autenticação do cliente =====
    registerClient: async (req, res) => {
      const data = validateClientRegister(req.body);
      const { hash, algo } = await hashPassword(data.password, config);
      const result = await db.tx(async (t) => {
        const user = await t.one(
          `INSERT INTO users(name, email, phone, password_hash, password_algo, password_changed_at, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$6,$6) ON CONFLICT ((lower(email))) DO NOTHING RETURNING *`,
          [data.name, data.email, data.phone, hash, algo, ctx.now()],
        );
        if (!user) throw new HttpError(409, 'E-mail ou telefone já cadastrado como cliente.', 'CONFLICT');
        await t.query("INSERT INTO user_roles(user_id, role) VALUES ($1,'client')", [user.id]);
        const session = await auth.createSession(t, user.id, { method: 'legacy', ip: req.ip, userAgent: req.get('User-Agent') });
        return { user, session };
      });
      setCookie(res, CLIENT_COOKIE, result.session.token);
      res.status(201);
      return legacyClientAccount(result.user);
    },
    loginClient: async (req, res) => {
      const { email, password } = req.valid.body;
      const { user, session } = await auth.login({ email, password }, meta(req));
      setCookie(res, CLIENT_COOKIE, session.token);
      return legacyClientAccount(user);
    },
    meClient: async (req) => legacyClientAccount(await requireClient(req)),
    logoutClient: async (req, res) => {
      const token = req.cookies?.[CLIENT_COOKIE];
      if (token) await db.query("UPDATE sessions SET revoked_at=$2, revoked_reason='logout' WHERE token_hash=$1 AND revoked_at IS NULL", [hashToken(token), ctx.now()]);
      res.clearCookie(CLIENT_COOKIE, legacyCookie());
      return { ok: true };
    },

    // ===== profissional =====
    updateProfile: (req) => service.updateProfile(req, req.valid.body),
    services: (req) => service.listServices(req),
    addService: (req, res) => (res.status(201), service.addService(req, req.valid.body)),
    editService: (req) => service.editService(req, positiveId(req.params.id), req.valid.body),
    deleteService: (req) => service.deleteService(req, positiveId(req.params.id)),
    saveSchedule: (req) => service.saveSchedule(req, req.valid.body.days),
    blocks: (req) => service.listBlocks(req),
    addBlock: async (req, res) => (res.status(201), service.addBlock(req, req.valid.body)),
    removeBlock: (req) => service.removeBlock(req, positiveId(req.params.id)),
    appointments: (req) => service.listAppointments(req, optionalDay(req.query.start), optionalDay(req.query.end)),
    addAppointment: async (req, res) => (res.status(201), service.addAppointment(req, req.valid.body)),
    changeStatus: (req) => service.changeStatus(req, positiveId(req.params.id), req.valid.body.status),
    clients: (req) => service.listClients(req),
    clientHistory: (req) => service.clientHistory(req, positiveId(req.params.id)),
    reports: (req) => service.reports(req, validDay(req.query.start), validDay(req.query.end)),
    notifications: (req) => service.notifications(req),

    // ===== público =====
    explore: (req) => service.explore({ q: query(req.query.q, 200), category: query(req.query.category, 80), city: query(req.query.city, 100) }),
    profile: (req) => service.profile(req.params.slug),
    slots: (req) => {
      const day = validDay(req.query.day);
      const raw = query(req.query.service_ids, 200);
      if (!/^\d+(?:,\d+){0,9}$/.test(raw)) throw new HttpError(422, 'Selecione entre 1 e 10 serviços.');
      const ids = raw.split(',').map(Number);
      if (ids.some((id) => !Number.isSafeInteger(id))) throw new HttpError(422, 'Serviços inválidos.');
      return service.slots(req.params.slug, day, ids);
    },
    book: async (req, res) => {
      let data = validateBooking(req.body);
      const account = await clientIdentity(req);
      if (account) {
        if (casefold(data.name) !== casefold(account.name) || data.email !== account.email || data.phone !== account.phone)
          throw new HttpError(409, 'Use o nome, e-mail e telefone da sua conta de cliente para agendar.', 'ACCOUNT_IDENTITY_MISMATCH');
        data = { ...data, name: account.name, email: account.email, phone: account.phone };
      }
      res.status(201);
      return service.book(req.params.slug, data, account);
    },
    clientBookings: async (req) => service.clientBookings(await requireClient(req)),
    reservation: (req) => service.reservation(req.params.token),
    cancel: (req) => service.cancel(req.params.token),
    history: (req) => service.history(req.params.token),
  };
}

export { BAD_LOGIN };
