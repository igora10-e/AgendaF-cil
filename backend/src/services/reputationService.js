/**
 * Reputação do prestador: agregados derivados SEMPRE do banco (nunca editáveis pelo cliente).
 * Chame dentro da mesma transação que alterou avaliações/atendimentos/contratos.
 */
export async function recomputeRating(q, providerId) {
  await q.query(
    `UPDATE providers SET
       rating_count = s.n,
       rating_avg = s.avg,
       updated_at = now()
     FROM (SELECT count(*)::int AS n, COALESCE(round(avg(rating)::numeric, 2), 0) AS avg
           FROM reviews WHERE provider_id=$1 AND status='visible') s
     WHERE providers.id=$1`,
    [providerId],
  );
}

export async function recomputeCompleted(q, providerId) {
  await q.query(
    `UPDATE providers SET completed_count = (
        (SELECT count(*) FROM appointments WHERE provider_id=$1 AND status='completed' AND contract_id IS NULL) +
        (SELECT count(*) FROM contracts WHERE provider_id=$1 AND status='completed'))::int
     WHERE id=$1`,
    [providerId],
  );
}
