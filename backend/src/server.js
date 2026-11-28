import { createApp } from './app.js';
import { getConfig } from './config/env.js';

const config = getConfig();
const app = await createApp({ config, startWorker: true });
const { logger } = app.locals.ctx;
const server = app.listen(config.port, config.host, () =>
  logger.info('Servidor iniciado', { url: `http://${config.host}:${config.port}`, environment: config.environment }),
);
server.requestTimeout = 30_000;
server.headersTimeout = 20_000;
server.keepAliveTimeout = 5_000;
server.on('error', async (error) => {
  logger.error('Não foi possível iniciar o servidor', { error: error.code || error.message });
  await app.locals.close();
  process.exitCode = 1;
});
let stopping = false;
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  logger.info('Encerrando', { signal });
  const force = setTimeout(() => process.exit(1), 15_000);
  force.unref();
  server.close(async () => {
    await app.locals.close();
    process.exit(0);
  });
  server.closeIdleConnections();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
