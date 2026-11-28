import { createHash } from 'node:crypto';
import { SESSION_COOKIE } from './security.js';

export const hashToken = (value = '') => createHash('sha256').update(String(value)).digest('hex');

/**
 * Identifica o usuário em cada requisição (cookie HttpOnly ou Bearer). Define req.auth =
 * { user, session, roles:Set, permissions:Set, via } ou null. Nunca confia em dados do cliente.
 */
export function authenticate(ctx) {
  return async (req, _res, next) => {
    req.auth = null;
    const header = req.get('Authorization') ?? '';
    const bearer = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(header)?.[1];
    const token = bearer ?? req.cookies?.[SESSION_COOKIE];
    if (!token || typeof token !== 'string' || token.length > 200) return next();
    try {
      const current = ctx.now();
      const row = await ctx.db.one(
        `SELECT s.id AS session_id, s.last_used_at, s.created_at AS session_created_at, u.*,
                ARRAY(SELECT role FROM user_roles WHERE user_id = u.id) AS roles,
                ARRAY(SELECT DISTINCT rp.permission FROM user_roles ur
                      JOIN role_permissions rp ON rp.role = ur.role WHERE ur.user_id = u.id) AS permissions
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > $2 AND u.status = 'active'`,
        [hashToken(token), current],
      );
      if (row) {
        const { session_id, last_used_at, session_created_at, roles, permissions, ...user } = row;
        delete user.password_hash;
        delete user.password_algo;
        req.auth = {
          user,
          session: { id: session_id, createdAt: session_created_at },
          roles: new Set(roles),
          permissions: new Set(permissions),
          via: bearer ? 'bearer' : 'cookie',
        };
        if (current - new Date(last_used_at) > 5 * 60_000)
          await ctx.db.query('UPDATE sessions SET last_used_at=$1 WHERE id=$2', [current, session_id]);
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

/** Garante que o usuário autenticado pode agir como cliente e como prestador. */
export function hasRole(req, role) {
  return Boolean(req.auth?.roles.has(role));
}
