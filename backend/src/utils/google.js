import { createPublicKey, verify } from 'node:crypto';
import { HttpError } from '../config/errors.js';

const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

const b64 = (value) => Buffer.from(value, 'base64url');

/**
 * Verificador de ID token do Google (assinatura RS256, emissor, destinatário e validade).
 * `fetchImpl`, `now` e `jwksUrl` são injetáveis para testes (provedor simulado).
 */
export function createGoogleVerifier({
  clientId,
  fetchImpl = fetch,
  now = () => Date.now(),
  jwksUrl = JWKS_URL,
  timeoutMs = 5000,
} = {}) {
  let cache = { keys: null, expires: 0 };

  let lastRefresh = 0;
  // kid desconhecido só força nova busca do JWKS no máximo a cada 5 minutos (evita amplificação).
  const rateLimitedRefresh = () => {
    if (now() - lastRefresh < 5 * 60_000) return false;
    lastRefresh = now();
    return true;
  };
  async function keys(force = false) {
    if (!force && cache.keys && cache.expires > now()) return cache.keys;
    const response = await fetchImpl(jwksUrl, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw new Error('Falha ao obter chaves do Google.');
    const body = await response.json();
    cache = { keys: body.keys ?? [], expires: now() + 60 * 60_000 };
    return cache.keys;
  }

  const invalid = () => new HttpError(401, 'Token do Google inválido.', 'INVALID_GOOGLE_TOKEN');

  return async function verifyGoogleIdToken(idToken) {
    if (!clientId) throw new HttpError(503, 'Login com Google não configurado.', 'GOOGLE_NOT_CONFIGURED');
    if (typeof idToken !== 'string' || idToken.split('.').length !== 3 || idToken.length > 8192)
      throw invalid();
    const [h, p, s] = idToken.split('.');
    let header, payload;
    try {
      header = JSON.parse(b64(h).toString('utf8'));
      payload = JSON.parse(b64(p).toString('utf8'));
    } catch {
      throw invalid();
    }
    const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
    if (!isObject(header) || !isObject(payload) || header.alg !== 'RS256' || typeof header.kid !== 'string') throw invalid();
    let jwk;
    try {
      jwk = (await keys()).find((k) => k.kid === header.kid) ?? (await keys(rateLimitedRefresh())).find((k) => k.kid === header.kid);
    } catch {
      throw new HttpError(503, 'Não foi possível validar o token do Google agora.', 'GOOGLE_UNAVAILABLE');
    }
    if (!jwk) throw invalid();
    const ok = verify(
      'RSA-SHA256',
      Buffer.from(`${h}.${p}`),
      createPublicKey({ key: jwk, format: 'jwk' }),
      b64(s),
    );
    const seconds = Math.floor(now() / 1000);
    if (
      !ok ||
      !ISSUERS.has(payload.iss) ||
      payload.aud !== clientId ||
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      !Number.isFinite(payload.exp) ||
      payload.exp <= seconds ||
      (payload.iat && payload.iat > seconds + 300)
    )
      throw invalid();
    return {
      sub: payload.sub,
      email: typeof payload.email === 'string' ? payload.email.toLowerCase() : null,
      emailVerified: payload.email_verified === true || payload.email_verified === 'true',
      name: typeof payload.name === 'string' ? payload.name.slice(0, 100) : '',
    };
  };
}
