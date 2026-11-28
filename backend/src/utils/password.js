import bcrypt from 'bcryptjs';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * Hash de senhas com evolução de algoritmo.
 * - Novo padrão: scrypt  ->  "scrypt$<logN>$<r>$<p>$<salt b64>$<hash b64>"
 * - Legado: bcrypt ($2a/$2b/$2y), aceito para login e re-hasheado para scrypt após login válido.
 */
const KEYLEN = 64;
const R = 8;
const P = 1;

function scryptAsync(password, salt, logN) {
  return new Promise((resolve, reject) =>
    scrypt(
      password.normalize('NFKC'),
      salt,
      KEYLEN,
      { N: 2 ** logN, r: R, p: P, maxmem: 256 * 2 ** logN * R },
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  );
}

export async function hashPassword(password, { scryptCost = 15 } = {}) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, scryptCost);
  return {
    hash: `scrypt$${scryptCost}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`,
    algo: 'scrypt',
  };
}

export function detectAlgo(stored = '') {
  if (stored.startsWith('scrypt$')) return 'scrypt';
  if (/^\$2[aby]\$/.test(stored)) return 'bcrypt';
  return null;
}

/** Retorna { ok, needsRehash }. Nunca lança por hash malformado. */
export async function verifyPassword(password, stored, { scryptCost = 15 } = {}) {
  try {
    const algo = detectAlgo(stored);
    if (algo === 'bcrypt') {
      if (Buffer.byteLength(password, 'utf8') > 72) return { ok: false, needsRehash: false };
      const ok = await bcrypt.compare(password, stored);
      return { ok, needsRehash: ok };
    }
    if (algo === 'scrypt') {
      const [, logN, r, p, salt, hash] = stored.split('$');
      if (Number(r) !== R || Number(p) !== P) return { ok: false, needsRehash: false };
      const expected = Buffer.from(hash, 'base64');
      const key = await scryptAsync(password, Buffer.from(salt, 'base64'), Number(logN));
      const ok = key.length === expected.length && timingSafeEqual(key, expected);
      return { ok, needsRehash: ok && Number(logN) < scryptCost };
    }
  } catch {
    // hash inválido ou parâmetros inesperados: trata como senha incorreta
  }
  return { ok: false, needsRehash: false };
}

let dummy;
/** Executa trabalho equivalente quando o usuário não existe, reduzindo diferença de tempo. */
export async function dummyVerify(password, scryptCost) {
  dummy ??= (await hashPassword('dummy-password', { scryptCost })).hash;
  await verifyPassword(password, dummy, { scryptCost });
}
