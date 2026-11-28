import { randomBytes } from 'node:crypto';
import { HttpError } from '../config/errors.js';
import { isUniqueViolation } from '../database/index.js';
import { hashToken } from '../middlewares/auth.js';
import { dummyVerify, hashPassword, verifyPassword } from '../utils/password.js';
import { audit } from './auditService.js';
import { enqueueEmail } from './outboxService.js';

const token = () => randomBytes(32).toString('base64url');
const INVALID_LOGIN = () => new HttpError(401, 'E-mail ou senha incorretos.', 'INVALID_CREDENTIALS');
const INVALID_TOKEN = () => new HttpError(400, 'Link inválido ou expirado. Solicite outro.', 'INVALID_TOKEN');
const MAX_ACTIVE_SESSIONS = 20;

export const TOKEN_TTL = { password_reset: 30 * 60_000, email_verify: 48 * 3_600_000, google_link: 30 * 60_000 };

export function publicUser(user, roles = []) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    emailVerified: Boolean(user.email_verified_at),
    status: user.status,
    roles: [...roles],
    hasPassword: user.password_hash !== undefined ? Boolean(user.password_hash) : undefined,
    createdAt: user.created_at,
  };
}

export function createAuthService(ctx) {
  const { db, config } = ctx;

  async function rolesOf(q, userId) {
    return (await q.many('SELECT role FROM user_roles WHERE user_id=$1 ORDER BY role', [userId])).map((r) => r.role);
  }

  async function createSession(q, userId, { method = 'password', ip = null, userAgent = null } = {}) {
    const raw = token();
    const current = ctx.now();
    const expiresAt = new Date(current.getTime() + config.sessionTtlMs);
    await q.query(
      `INSERT INTO sessions(user_id, token_hash, auth_method, user_agent, ip, created_at, last_used_at, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$6,$7)`,
      [userId, hashToken(raw), method, userAgent?.slice(0, 300) ?? null, ip, current, expiresAt],
    );
    // Limita sessões simultâneas e descarta expiradas.
    await q.query(
      `UPDATE sessions SET revoked_at=$2, revoked_reason='limit' WHERE user_id=$1 AND revoked_at IS NULL AND id IN
         (SELECT id FROM sessions WHERE user_id=$1 AND revoked_at IS NULL ORDER BY created_at DESC OFFSET $3)`,
      [userId, current, MAX_ACTIVE_SESSIONS],
    );
    return { token: raw, expiresAt };
  }

  async function issueToken(q, userId, purpose, payload = {}) {
    const raw = token();
    const current = ctx.now();
    await q.query(
      `UPDATE auth_tokens SET used_at=$3 WHERE user_id=$1 AND purpose=$2 AND used_at IS NULL`,
      [userId, purpose, current],
    );
    await q.query(
      'INSERT INTO auth_tokens(user_id, purpose, token_hash, payload, expires_at, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
      [userId, purpose, hashToken(raw), JSON.stringify(payload), new Date(current.getTime() + TOKEN_TTL[purpose]), current],
    );
    return raw;
  }

  /** Consome um token de uso único (atômico). Retorna a linha ou lança erro genérico. */
  async function consumeToken(q, raw, purpose) {
    if (typeof raw !== 'string' || raw.length > 200) throw INVALID_TOKEN();
    const row = await q.one(
      `UPDATE auth_tokens SET used_at=$3 WHERE token_hash=$1 AND purpose=$2 AND used_at IS NULL AND expires_at>$3
       RETURNING *`,
      [hashToken(raw), purpose, ctx.now()],
    );
    if (!row) throw INVALID_TOKEN();
    return row;
  }

  const link = (path, raw) => `${config.frontendUrl}${path}/${raw}`;

  async function sendVerification(q, user) {
    const raw = await issueToken(q, user.id, 'email_verify');
    await enqueueEmail(q, ctx, {
      to: user.email,
      subject: 'Confirme seu e-mail • Agenda Fácil',
      body: `Olá, ${user.name}!\n\nConfirme seu e-mail em até 48 horas:\n${link('/verificar-email', raw)}\n\nSe não foi você, ignore esta mensagem.`,
      userId: user.id,
    });
  }

  async function lockCheck(email, ip) {
    const since = new Date(ctx.now().getTime() - config.loginLockMs);
    const byAccount = await db.one(
      `SELECT count(*)::int AS n, count(*) FILTER (WHERE ip IS NOT DISTINCT FROM $3)::int AS n_ip, min(created_at) AS first FROM login_attempts
       WHERE identifier=$1 AND success=false AND created_at > $2
         AND id > COALESCE((SELECT max(id) FROM login_attempts WHERE identifier=$1 AND success), 0)`,
      [email, since, ip ?? null],
    );
    const byIp = ip
      ? await db.one(
          'SELECT count(*)::int AS n FROM login_attempts WHERE ip=$1 AND success=false AND created_at > $2',
          [ip, since],
        )
      : { n: 0 };
    // Bloqueia por (conta + IP) ou, contra ataque distribuído, por volume total na conta; assim um terceiro
    // não consegue travar a conta da vítima com poucas tentativas de outro IP.
    if (byAccount.n_ip >= config.loginMaxFailures || byAccount.n >= config.loginMaxFailures * 5 || byIp.n >= config.loginMaxFailures * 6) {
      const error = new HttpError(429, 'Muitas tentativas de login. Tente novamente mais tarde.', 'ACCOUNT_LOCKED');
      const first = byAccount.first ? new Date(byAccount.first).getTime() : ctx.now().getTime();
      error.retryAfter = Math.max(1, Math.ceil((first + config.loginLockMs - ctx.now().getTime()) / 1000));
      throw error;
    }
  }

  return {
    createSession,
    sendVerificationEmail: (q, userId) => q.one('SELECT * FROM users WHERE id=$1', [userId]).then((u) => sendVerification(q, u)),
    issueToken,
    consumeToken,
    rolesOf,

    async register(data, meta) {
      const { hash, algo } = await hashPassword(data.password, config);
      const result = await db.tx(async (t) => {
        const current = ctx.now();
        const user = await t.one(
          `INSERT INTO users(name, email, phone, password_hash, password_algo, password_changed_at, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$6,$6) ON CONFLICT ((lower(email))) DO NOTHING RETURNING *`,
          [data.name, data.email, data.phone, hash, algo, current],
        );
        if (!user) return { created: false };
        await t.query("INSERT INTO user_roles(user_id, role) VALUES ($1,'client')", [user.id]);
        for (const purpose of ['terms', 'privacy_policy'])
          await t.query('INSERT INTO consents(user_id, purpose, version, granted_at) VALUES ($1,$2,$3,$4)', [
            user.id,
            purpose,
            data.termsVersion ?? '1',
            current,
          ]);
        await sendVerification(t, user);
        await audit(t, ctx, meta.req, { actorId: user.id, category: 'security', action: 'user.registered', entityType: 'user', entityId: user.id });
        return { created: true, user };
      });
      if (!result.created) {
        // Mesma resposta pública; o dono real é avisado por e-mail (sem enumeração).
        await enqueueEmail(db, ctx, {
          to: data.email,
          subject: 'Tentativa de cadastro • Agenda Fácil',
          body: `Alguém tentou criar uma conta com este e-mail, que já está cadastrado.\nSe foi você, use "Esqueci minha senha": ${config.publicUrl}/recuperar-senha\nSe não foi, ignore esta mensagem.`,
          dedupeKey: `dup-register:${data.email}:${ctx.now().toISOString().slice(0, 13)}`,
        });
      }
      return { message: 'Se os dados forem válidos, enviamos um e-mail para confirmar sua conta.' };
    },

    async login({ email, password }, meta) {
      await lockCheck(email, meta.ip);
      const user = await db.one('SELECT * FROM users WHERE lower(email)=$1', [email]);
      let ok = false;
      let needsRehash = false;
      if (user?.password_hash) ({ ok, needsRehash } = await verifyPassword(password, user.password_hash, config));
      else await dummyVerify(password, config.scryptCost);
      await db.query('INSERT INTO login_attempts(identifier, ip, success, created_at) VALUES ($1,$2,$3,$4)', [
        email,
        meta.ip,
        ok,
        ctx.now(),
      ]);
      if (!ok || user.status === 'deleted') {
        await audit(db, ctx, meta.req, { actorId: user?.id ?? null, category: 'security', action: 'login.failed', metadata: { emailHash: hashToken(email).slice(0, 12) } });
        throw INVALID_LOGIN();
      }
      if (user.status === 'suspended') throw new HttpError(403, 'Esta conta está suspensa. Entre em contato com o suporte.', 'ACCOUNT_SUSPENDED');
      return db.tx(async (t) => {
        if (user.status === 'deactivated')
          await t.query("UPDATE users SET status='active', deactivated_at=NULL, updated_at=$2 WHERE id=$1", [user.id, ctx.now()]);
        if (needsRehash) {
          const upgraded = await hashPassword(password, config);
          await t.query('UPDATE users SET password_hash=$2, password_algo=$3 WHERE id=$1', [user.id, upgraded.hash, upgraded.algo]);
        }
        const session = await createSession(t, user.id, { method: 'password', ip: meta.ip, userAgent: meta.userAgent });
        await audit(t, ctx, meta.req, { actorId: user.id, category: 'security', action: 'login.success', metadata: { sessionMethod: 'password' } });
        return { user: publicUser(user, await rolesOf(t, user.id)), session };
      });
    },

    async logout(sessionId, meta) {
      await db.query("UPDATE sessions SET revoked_at=$2, revoked_reason='logout' WHERE id=$1 AND revoked_at IS NULL", [sessionId, ctx.now()]);
      await audit(db, ctx, meta.req, { category: 'security', action: 'logout' });
    },

    async logoutAll(userId, meta, exceptSessionId = null) {
      const result = await db.query(
        `UPDATE sessions SET revoked_at=$2, revoked_reason='revoked_all' WHERE user_id=$1 AND revoked_at IS NULL
           AND ($3::uuid IS NULL OR id <> $3)`,
        [userId, ctx.now(), exceptSessionId],
      );
      await audit(db, ctx, meta.req, { actorId: userId, category: 'security', action: 'sessions.revoked_all', metadata: { count: result.rowCount } });
      return { revoked: result.rowCount };
    },

    listSessions(userId) {
      return db.many(
        `SELECT id, auth_method AS "authMethod", user_agent AS "userAgent", ip, created_at AS "createdAt",
                last_used_at AS "lastUsedAt", expires_at AS "expiresAt"
         FROM sessions WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>$2 ORDER BY last_used_at DESC`,
        [userId, ctx.now()],
      );
    },

    async revokeSession(userId, sessionId, meta) {
      const result = await db.query(
        "UPDATE sessions SET revoked_at=$3, revoked_reason='user' WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL",
        [sessionId, userId, ctx.now()],
      );
      if (!result.rowCount) throw new HttpError(404, 'Sessão não encontrada.', 'NOT_FOUND');
      await audit(db, ctx, meta.req, { actorId: userId, category: 'security', action: 'session.revoked', entityType: 'session', entityId: sessionId });
    },

    async me(userId) {
      const user = await db.one('SELECT * FROM users WHERE id=$1', [userId]);
      const providers = await db.many(
        `SELECT p.id, p.slug, p.kind, p.display_name AS "displayName", m.role AS "memberRole"
         FROM provider_members m JOIN providers p ON p.id=m.provider_id WHERE m.user_id=$1 AND m.status='active' ORDER BY p.id`,
        [userId],
      );
      const identities = await db.many('SELECT provider FROM auth_identities WHERE user_id=$1', [userId]);
      return { ...publicUser(user, await rolesOf(db, userId)), providers, linkedProviders: identities.map((i) => i.provider) };
    },

    async updateMe(userId, data) {
      const user = await db.one(
        'UPDATE users SET name=COALESCE($2,name), phone=COALESCE($3,phone), updated_at=$4 WHERE id=$1 RETURNING *',
        [userId, data.name ?? null, data.phone ?? null, ctx.now()],
      );
      return publicUser(user, await rolesOf(db, userId));
    },

    async forgotPassword({ email }, meta) {
      // Resposta sempre igual; limites silenciosos por e-mail evitam abuso sem revelar existência.
      try {
        ctx.limiter.hit('forgot-email', email, { windowMs: 3_600_000, max: 5 });
      } catch {
        return;
      }
      const user = await db.one("SELECT * FROM users WHERE lower(email)=$1 AND status IN ('active','deactivated')", [email]);
      if (!user) return;
      await db.tx(async (t) => {
        const raw = await issueToken(t, user.id, 'password_reset');
        await enqueueEmail(t, ctx, {
          to: user.email,
          subject: 'Recuperar acesso • Agenda Fácil',
          body: `Redefina sua senha em até 30 minutos:\n${link('/redefinir', raw)}\nSe não foi você, ignore esta mensagem.`,
          userId: user.id,
        });
        await audit(t, ctx, meta.req, { actorId: user.id, category: 'security', action: 'password.reset_requested' });
      });
    },

    async resetPassword({ token: raw, password }, meta) {
      const alive = await db.one("SELECT 1 FROM auth_tokens WHERE token_hash=$1 AND purpose='password_reset' AND used_at IS NULL AND expires_at>$2", [hashToken(String(raw).slice(0, 200)), ctx.now()]);
      if (!alive) throw INVALID_TOKEN();
      const { hash, algo } = await hashPassword(password, config);
      await db.tx(async (t) => {
        const row = await consumeToken(t, raw, 'password_reset');
        const current = ctx.now();
        await t.query(
          "UPDATE users SET password_hash=$2, password_algo=$3, password_changed_at=$4, email_verified_at=COALESCE(email_verified_at,$4), status=CASE WHEN status='deactivated' THEN 'active' ELSE status END, updated_at=$4 WHERE id=$1",
          [row.user_id, hash, algo, current],
        );
        await t.query("UPDATE sessions SET revoked_at=$2, revoked_reason='password_reset' WHERE user_id=$1 AND revoked_at IS NULL", [row.user_id, current]);
        await audit(t, ctx, meta.req, { actorId: row.user_id, category: 'security', action: 'password.reset' });
      });
    },

    async changePassword(auth, { currentPassword, newPassword }, meta) {
      const user = await db.one('SELECT * FROM users WHERE id=$1', [auth.user.id]);
      if (user.password_hash) {
        const { ok } = await verifyPassword(currentPassword ?? '', user.password_hash, config);
        if (!ok) throw new HttpError(403, 'Senha atual incorreta.', 'INVALID_CURRENT_PASSWORD');
      }
      const { hash, algo } = await hashPassword(newPassword, config);
      await db.tx(async (t) => {
        const current = ctx.now();
        await t.query('UPDATE users SET password_hash=$2, password_algo=$3, password_changed_at=$4, updated_at=$4 WHERE id=$1', [user.id, hash, algo, current]);
        await t.query(
          "UPDATE sessions SET revoked_at=$2, revoked_reason='password_changed' WHERE user_id=$1 AND revoked_at IS NULL AND id<>$3",
          [user.id, current, auth.session.id],
        );
        await audit(t, ctx, meta.req, { actorId: user.id, category: 'security', action: 'password.changed' });
      });
    },

    async verifyEmail({ token: raw }, meta) {
      await db.tx(async (t) => {
        const row = await consumeToken(t, raw, 'email_verify');
        await t.query('UPDATE users SET email_verified_at=COALESCE(email_verified_at,$2), updated_at=$2 WHERE id=$1', [row.user_id, ctx.now()]);
        await audit(t, ctx, meta.req, { actorId: row.user_id, category: 'security', action: 'email.verified' });
      });
    },

    async resendVerification(userId) {
      try {
        ctx.limiter.hit('resend-verify', String(userId), { windowMs: 3_600_000, max: 5 });
      } catch {
        return;
      }
      const user = await db.one('SELECT * FROM users WHERE id=$1', [userId]);
      if (user.email_verified_at) return;
      await db.tx((t) => sendVerification(t, user));
    },

    async googleLogin({ idToken, acceptTerms }, meta) {
      const g = await ctx.googleVerifier(idToken);
      const identity = await db.one(
        `SELECT u.* FROM auth_identities i JOIN users u ON u.id=i.user_id WHERE i.provider='google' AND i.provider_user_id=$1`,
        [g.sub],
      );
      const finish = (user) =>
        db.tx(async (t) => {
          if (user.status === 'suspended') throw new HttpError(403, 'Esta conta está suspensa.', 'ACCOUNT_SUSPENDED');
          if (user.status === 'deleted') throw INVALID_LOGIN();
          if (user.status === 'deactivated')
            await t.query("UPDATE users SET status='active', deactivated_at=NULL WHERE id=$1", [user.id]);
          const session = await createSession(t, user.id, { method: 'google', ip: meta.ip, userAgent: meta.userAgent });
          await audit(t, ctx, meta.req, { actorId: user.id, category: 'security', action: 'login.google' });
          return { user: publicUser(user, await rolesOf(t, user.id)), session };
        });
      if (identity) return finish(identity);
      if (!g.email || !g.emailVerified)
        throw new HttpError(422, 'O Google não confirmou o e-mail desta conta.', 'GOOGLE_EMAIL_UNVERIFIED');
      const existing = await db.one('SELECT * FROM users WHERE lower(email)=$1', [g.email]);
      if (existing) {
        // Não vincula automaticamente: o dono do e-mail precisa confirmar por link de uso único.
        await db.tx(async (t) => {
          const raw = await issueToken(t, existing.id, 'google_link', { sub: g.sub, email: g.email });
          await enqueueEmail(t, ctx, {
            to: existing.email,
            subject: 'Confirme a vinculação do Google • Agenda Fácil',
            body: `Recebemos um pedido para vincular uma conta Google à sua conta Agenda Fácil.\nSe foi você, confirme em até 30 minutos:\n${link('/vincular-google', raw)}\nSe não foi, ignore e considere trocar sua senha.`,
            userId: existing.id,
          });
          await audit(t, ctx, meta.req, { actorId: existing.id, category: 'security', action: 'google.link_requested' });
        });
        throw new HttpError(409, 'Já existe uma conta com este e-mail. Enviamos um link de confirmação para vinculá-la ao Google.', 'ACCOUNT_LINK_REQUIRED');
      }
      if (acceptTerms !== true)
        throw new HttpError(422, 'É necessário aceitar os termos para criar a conta.', 'TERMS_REQUIRED');
      let user;
      try {
        user = await db.tx(async (t) => {
          const current = ctx.now();
          const created = await t.one(
            `INSERT INTO users(name, email, email_verified_at, created_at, updated_at)
             VALUES ($1,$2,$3,$3,$3) RETURNING *`,
            [(g.name || g.email.split('@')[0]).slice(0, 100), g.email, current],
          );
          await t.query("INSERT INTO user_roles(user_id, role) VALUES ($1,'client')", [created.id]);
          await t.query("INSERT INTO auth_identities(user_id, provider, provider_user_id, email) VALUES ($1,'google',$2,$3)", [created.id, g.sub, g.email]);
          for (const purpose of ['terms', 'privacy_policy'])
            await t.query('INSERT INTO consents(user_id, purpose, version, granted_at) VALUES ($1,$2,$3,$4)', [created.id, purpose, '1', current]);
          await audit(t, ctx, meta.req, { actorId: created.id, category: 'security', action: 'user.registered_google' });
          return created;
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw new HttpError(409, 'Não foi possível concluir o cadastro. Tente novamente.', 'CONFLICT');
        throw error;
      }
      return finish(user);
    },

    async confirmGoogleLink({ token: raw }, meta) {
      await db.tx(async (t) => {
        const row = await consumeToken(t, raw, 'google_link');
        try {
          await t.query("INSERT INTO auth_identities(user_id, provider, provider_user_id, email) VALUES ($1,'google',$2,$3)", [row.user_id, row.payload.sub, row.payload.email]);
        } catch (error) {
          if (isUniqueViolation(error)) throw new HttpError(409, 'Esta conta Google já está vinculada a um usuário.', 'GOOGLE_ALREADY_LINKED');
          throw error;
        }
        // Anti pré-sequestro: se o e-mail nunca foi verificado, quem criou a conta com senha pode ser um terceiro.
        // Ao provar a posse do e-mail via Google, descartamos a senha e as sessões anteriores.
        const before = await t.one('SELECT email_verified_at FROM users WHERE id=$1 FOR UPDATE', [row.user_id]);
        if (!before.email_verified_at) {
          await t.query('UPDATE users SET password_hash=NULL, password_algo=NULL WHERE id=$1', [row.user_id]);
          await t.query("UPDATE sessions SET revoked_at=$2, revoked_reason='ownership_proven' WHERE user_id=$1 AND revoked_at IS NULL", [row.user_id, ctx.now()]);
        }
        await t.query('UPDATE users SET email_verified_at=COALESCE(email_verified_at,$2) WHERE id=$1', [row.user_id, ctx.now()]);
        await audit(t, ctx, meta.req, { actorId: row.user_id, category: 'security', action: 'google.linked', metadata: { via: 'email_confirmation' } });
      });
    },

    /** Usuário já autenticado vincula sua conta Google (a sessão comprova a identidade). */
    async linkGoogle(auth, { idToken }, meta) {
      const g = await ctx.googleVerifier(idToken);
      try {
        await db.tx(async (t) => {
          await t.query("INSERT INTO auth_identities(user_id, provider, provider_user_id, email) VALUES ($1,'google',$2,$3)", [auth.user.id, g.sub, g.email]);
          await audit(t, ctx, meta.req, { actorId: auth.user.id, category: 'security', action: 'google.linked', metadata: { via: 'session' } });
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw new HttpError(409, 'Esta conta Google já está vinculada.', 'GOOGLE_ALREADY_LINKED');
        throw error;
      }
    },

    async deactivate(auth, { password }, meta) {
      const user = await db.one('SELECT * FROM users WHERE id=$1', [auth.user.id]);
      if (user.password_hash && !(await verifyPassword(password ?? '', user.password_hash, config)).ok)
        throw new HttpError(403, 'Senha incorreta.', 'INVALID_CURRENT_PASSWORD');
      await db.tx(async (t) => {
        const current = ctx.now();
        await t.query("UPDATE users SET status='deactivated', deactivated_at=$2, updated_at=$2 WHERE id=$1", [user.id, current]);
        await t.query("UPDATE sessions SET revoked_at=$2, revoked_reason='deactivated' WHERE user_id=$1 AND revoked_at IS NULL", [user.id, current]);
        await t.query("UPDATE providers SET status='hidden' WHERE owner_user_id=$1 AND status='active'", [user.id]);
        await audit(t, ctx, meta.req, { actorId: user.id, category: 'security', action: 'account.deactivated' });
      });
    },
  };
}
