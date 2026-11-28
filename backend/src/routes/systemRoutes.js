import { migrationStatus } from '../database/migrate.js';
import { buildOpenApi } from '../utils/routes.js';

const SWAGGER_HTML = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>AgendaFácil API</title>
<link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css"></head>
<body><div id="ui"></div>
<script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
<script>SwaggerUIBundle({ url: '/api/openapi.json', dom_id: '#ui', withCredentials: true });</script></body></html>`;

export default function systemRoutes(ctx) {
  const health = async () => ({
    status: 'ok',
    sistema: 'AgendaFacil',
    timestamp: new Date().toISOString(),
    horarioLocal: new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', hour12: false }),
  });
  const routes = [
    { method: 'GET', path: '/health', tag: 'Sistema', auth: 'public', summary: 'Liveness: o processo está no ar', legacy: true, handler: health },
    { method: 'GET', path: '/v1/health', tag: 'Sistema', auth: 'public', summary: 'Liveness (v1)', legacy: true, handler: health },
    {
      method: 'GET',
      path: '/ready',
      tag: 'Sistema',
      auth: 'public',
      summary: 'Readiness: banco acessível e migrações aplicadas',
      legacy: true,
      handler: async (_req, res) => {
        try {
          await ctx.db.ping();
          const pending = (await migrationStatus(ctx.db)).filter((m) => !m.applied);
          if (pending.length) throw new Error('migrações pendentes');
          return { status: 'ready' };
        } catch {
          res.status(503);
          return { status: 'not_ready' };
        }
      },
    },
  ];
  if (ctx.config.swaggerEnabled) {
    routes.push(
      { method: 'GET', path: '/openapi.json', tag: 'Sistema', auth: 'public', summary: 'Especificação OpenAPI 3', legacy: true, handler: async () => buildOpenApi(ctx.routes(), { publicUrl: ctx.config.publicUrl }) },
      {
        method: 'GET',
        path: '/docs',
        tag: 'Sistema',
        auth: 'public',
        summary: 'Swagger UI (somente fora de produção)',
        legacy: true,
        handler: async (_req, res) => {
          res.set('Content-Security-Policy', "default-src 'self' https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com; script-src 'self' 'unsafe-inline' https://unpkg.com; img-src 'self' data:; connect-src 'self'");
          res.type('html').send(SWAGGER_HTML);
        },
      },
    );
  }
  return routes;
}
