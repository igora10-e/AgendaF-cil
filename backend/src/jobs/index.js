/**
 * Agendador simples de tarefas em segundo plano (sem fila externa). Cada job: { name, intervalMs, run(ctx) }.
 * Jobs executam em série (sem sobreposição) e podem ser chamados diretamente nos testes.
 * Para adicionar um job, importe-o e inclua na lista abaixo.
 */
import outboxJob from './outboxJob.js';
import retentionJob from './retentionJob.js';
import marketplaceJob from './marketplaceJob.js';

import reminderJob from './reminderJob.js';

export const jobs = [outboxJob, reminderJob,retentionJob, marketplaceJob];

export function startJobs(ctx, list = jobs) {
  let stopped = false;
  let running = null;
  const timers = list.map((job) => {
    const tick = () => {
      if (stopped || running) return;
      running = Promise.resolve()
        .then(() => job.run(ctx))
        .catch((error) => ctx.logger.error('Falha em job', { job: job.name, error: error?.message }))
        .finally(() => {
          running = null;
        });
    };
    const timer = setInterval(tick, job.intervalMs);
    timer.unref();
    setTimeout(tick, 1000).unref();
    return timer;
  });
  return async () => {
    stopped = true;
    timers.forEach(clearInterval);
    await running;
  };
}

/** Executa todos os jobs uma vez (testes e manutenção manual). */
export async function runAllJobs(ctx, list = jobs) {
  const results = {};
  for (const job of list) results[job.name] = await job.run(ctx);
  return results;
}
