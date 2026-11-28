import { HttpError } from '../config/errors.js';

/**
 * Limitador em memória por janela deslizante (instância única).
 * Em múltiplas instâncias, o bloqueio de login continua consistente (persistido no banco);
 * os limites por rota passam a valer por instância (risco residual documentado).
 */
export function createRateLimiter({ enabled = true, clock = () => Date.now() } = {}) {
  const buckets = new Map();
  let lastSweep = 0;
  return {
    reset: () => buckets.clear(),
    /** Registra uma tentativa; lança 429 ao exceder. */
    hit(name, rawKey, { windowMs, max }) {
      if (!enabled) return;
      // IPv6: agrupa por /64 para que um único cliente não contorne o limite trocando de endereço.
      const key = /^ip:[0-9a-f]*:[0-9a-f:]+$/i.test(rawKey) && !rawKey.includes('.') ? rawKey.split(':').slice(0, 5).join(':') : rawKey;
      const id = `${name}:${key}`;
      const current = clock();
      const recent = (buckets.get(id) ?? []).filter((time) => time > current - windowMs);
      if (recent.length >= max) {
        const error = new HttpError(429, 'Muitas tentativas. Aguarde antes de tentar novamente.', 'RATE_LIMITED');
        error.retryAfter = Math.max(1, Math.ceil((recent[0] + windowMs - current) / 1000));
        throw error;
      }
      recent.push(current);
      buckets.set(id, recent);
      if (buckets.size > 20_000 && current - lastSweep > 60_000) {
        lastSweep = current;
        for (const [name2, times] of buckets) if (times.at(-1) < current - 3_600_000) buckets.delete(name2);
      }
    },
  };
}
