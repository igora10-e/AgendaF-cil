/**
 * Registro declarativo de rotas. Cada rota é declarada UMA vez e gera, a partir da mesma
 * definição: o handler Express (com autenticação, autorização, validação, rate limit e
 * idempotência) e a documentação OpenAPI. Assim nenhum endpoint fica sem documentação.
 *
 * Definição de rota:
 *  { method, path, summary, description?, tag, auth: 'public'|'optional'|'user',
 *    roles?: string[] (qualquer um), permission?: string,
 *    body?: ZodSchema, query?: ZodSchema, params?: ZodSchema,
 *    parse?: (raw)=>parsed  // validador legado (função) no lugar de zod
 *    status?: number, idempotent?: boolean, legacy?: boolean,
 *    limit?: { name, windowMs, max, by?: 'ip'|'user' },
 *    example?: any (exemplo de resposta), response?: ZodSchema,
 *    handler: async (req, res) => result }
 */
import { Router } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { HttpError, forbidden } from '../config/errors.js';

export class Paged {
  constructor(data, meta) {
    this.data = data;
    this.meta = meta;
  }
}
export const paged = (rows, { page, pageSize, total }) =>
  new Paged(rows, { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) });

function validateInput(schema, value, where) {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new HttpError(
      422,
      result.error.issues.map((issue) => ({
        field: [where, ...issue.path].filter((p) => p !== '').join('.') || where,
        message: issue.message,
      })),
      'VALIDATION_ERROR',
    );
  }
  return result.data;
}

const stable = (value) =>
  JSON.stringify(value, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );

/** Idempotência: o mesmo Idempotency-Key + mesma requisição reproduz a resposta original. */
async function idempotency(req, res, ctx) {
  const key = req.get('Idempotency-Key');
  if (!key) return null;
  if (!/^[A-Za-z0-9_\-:.]{8,128}$/.test(key))
    throw new HttpError(422, 'Idempotency-Key inválida (8 a 128 caracteres).', 'INVALID_IDEMPOTENCY_KEY');
  const scope = req.auth ? `u:${req.auth.user.id}` : `ip:${req.ip}`;
  const hash = createHash('sha256').update(`${req.method} ${req.path} ${stable(req.body ?? {})}`).digest('hex');
  const created = await ctx.db.one(
    `INSERT INTO idempotency_keys(scope,key,method,path,request_hash,created_at)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (scope,key) DO NOTHING RETURNING id`,
    [scope, key, req.method, req.path, hash, ctx.now()],
  );
  if (!created) {
    const existing = await ctx.db.one('SELECT * FROM idempotency_keys WHERE scope=$1 AND key=$2', [scope, key]);
    if (existing.request_hash !== hash)
      throw new HttpError(422, 'Idempotency-Key já usada com outra requisição.', 'IDEMPOTENCY_KEY_REUSED');
    if (existing.status_code === null)
      throw new HttpError(409, 'Requisição idêntica ainda em processamento.', 'IDEMPOTENCY_IN_PROGRESS');
    res.set('Idempotent-Replayed', 'true');
    res.status(existing.status_code).json(existing.response);
    return 'replayed';
  }
  return created.id;
}

export function mountRoutes(routes, ctx, router = Router()) {
  for (const route of routes) {
    const middleware = async (req, res) => {
      // Rate limit por contexto (IP ou usuário)
      if (route.limit) {
        const by = route.limit.by === 'user' && req.auth ? `u:${req.auth.user.id}` : `ip:${req.ip}`;
        ctx.limiter.hit(route.limit.name ?? `${route.method} ${route.path}`, by, route.limit);
      }
      if (route.auth === 'user' && !req.auth)
        throw new HttpError(401, 'Entre na sua conta para continuar.', 'UNAUTHENTICATED');
      if (route.roles?.length && !route.roles.some((role) => req.auth?.roles.has(role))) throw forbidden();
      if (route.permission && !req.auth?.permissions.has(route.permission)) throw forbidden();
      req.valid = {};
      if (route.params) req.valid.params = validateInput(route.params, req.params, 'params');
      if (route.query) req.valid.query = validateInput(route.query, req.query, 'query');
      if (route.parse) req.valid.body = route.parse(req.body);
      else if (route.body) req.valid.body = validateInput(route.body, req.body ?? {}, 'body');
      let idempotencyId = null;
      if (route.idempotent) {
        idempotencyId = await idempotency(req, res, ctx);
        if (idempotencyId === 'replayed') return;
      }
      let result;
      try {
        result = await route.handler(req, res);
      } catch (error) {
        if (idempotencyId) await ctx.db.query('DELETE FROM idempotency_keys WHERE id=$1', [idempotencyId]);
        throw error;
      }
      if (res.headersSent) return;
      // O handler pode ajustar res.status (ex.: 202); caso contrário vale route.status.
      const status = res.statusCode !== 200 ? res.statusCode : (route.status ?? 200);
      let payload;
      if (status === 204) return res.status(204).end();
      if (route.legacy) payload = result;
      else if (result instanceof Paged) payload = { data: result.data, meta: result.meta };
      else payload = { data: result ?? null };
      if (idempotencyId)
        await ctx.db.query('UPDATE idempotency_keys SET status_code=$1, response=$2 WHERE id=$3', [
          status,
          JSON.stringify(payload),
          idempotencyId,
        ]);
      return res.status(status).json(payload);
    };
    // `route.middleware`: middlewares Express extras (ex.: express.raw para uploads) antes do handler.
    router[route.method.toLowerCase()](route.path, ...(route.middleware ?? []), middleware);
  }
  return router;
}

// ===== OpenAPI =====
const jsonSchema = (schema) => {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
  return rest;
};

function parametersFor(route) {
  const params = [...route.path.matchAll(/:(\w+)/g)].map(([, name]) => ({
    name,
    in: 'path',
    required: true,
    schema: { type: 'string' },
  }));
  if (route.query) {
    const schema = jsonSchema(route.query);
    for (const [name, property] of Object.entries(schema.properties ?? {}))
      params.push({
        name,
        in: 'query',
        required: (schema.required ?? []).includes(name),
        schema: property,
        ...(property.description ? { description: property.description } : {}),
      });
  }
  return params;
}

const ERRORS = { 400: 'Requisição inválida', 401: 'Não autenticado', 403: 'Sem permissão', 404: 'Não encontrado', 409: 'Conflito de estado', 422: 'Validação falhou', 429: 'Limite de requisições excedido' };

export function buildOpenApi(routes, { publicUrl, version = '1.0.0' } = {}) {
  const paths = {};
  for (const route of routes) {
    const path = route.path.replace(/:(\w+)/g, '{$1}');
    const fullPath = `/api${path}`;
    const status = String(route.status ?? 200);
    const secured = route.auth !== 'public';
    const operation = {
      tags: [route.tag ?? 'Geral'],
      summary: route.summary,
      ...(route.description ? { description: route.description } : {}),
      operationId: `${route.method.toLowerCase()}_${fullPath.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '')}`,
      parameters: parametersFor(route),
      ...(route.legacy ? { deprecated: false, 'x-legacy': true } : {}),
      ...(secured ? { security: [{ cookieAuth: [] }, { bearerAuth: [] }] } : {}),
      'x-auth': route.auth,
      ...(route.roles ? { 'x-roles': route.roles } : {}),
      ...(route.permission ? { 'x-permission': route.permission } : {}),
      ...(route.idempotent
        ? { 'x-idempotent': true }
        : {}),
      responses: {
        [status]: {
          description: 'Sucesso',
          ...(status !== '204'
            ? {
                content: {
                  'application/json': {
                    schema: route.response
                      ? jsonSchema(route.response)
                      : { type: 'object', description: route.legacy ? 'Objeto de resposta legado' : 'Envelope { data, meta? }' },
                    ...(route.example !== undefined ? { example: route.example } : {}),
                  },
                },
              }
            : {}),
        },
        ...Object.fromEntries(
          Object.entries(ERRORS)
            .filter(([code]) => (code !== '401' && code !== '403') || secured)
            .map(([code, description]) => [
              code,
              { description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
            ]),
        ),
      },
    };
    if (route.body || route.bodyDoc)
      operation.requestBody = {
        required: true,
        content: { 'application/json': { schema: jsonSchema(route.body ?? route.bodyDoc) } },
      };
    if (route.rawBody)
      operation.requestBody = {
        required: true,
        content: Object.fromEntries(route.rawBody.map((type) => [type, { schema: { type: 'string', format: 'binary' } }])),
      };
    if (route.idempotent)
      operation.parameters.push({
        name: 'Idempotency-Key',
        in: 'header',
        required: false,
        schema: { type: 'string', minLength: 8, maxLength: 128 },
        description: 'Repete a operação com segurança: a mesma chave devolve a resposta original.',
      });
    paths[fullPath] ??= {};
    paths[fullPath][route.method.toLowerCase()] = operation;
  }
  return {
    openapi: '3.0.3',
    info: {
      title: 'AgendaFácil API',
      version,
      description:
        'Marketplace de serviços. Autenticação por cookie HttpOnly (`agenda_session`) ou `Authorization: Bearer <token>`. Veja docs/FRONTEND_INTEGRATION.md.',
    },
    servers: [{ url: publicUrl ?? 'http://127.0.0.1:8000' }],
    paths,
    components: {
      securitySchemes: {
        cookieAuth: { type: 'apiKey', in: 'cookie', name: 'agenda_session' },
        bearerAuth: { type: 'http', scheme: 'bearer' },
      },
      schemas: {
        Error: {
          type: 'object',
          properties: {
            error: {
              type: 'object',
              properties: {
                code: { type: 'string', example: 'VALIDATION_ERROR' },
                message: { type: 'string' },
                details: { type: 'array', items: { type: 'object', properties: { field: { type: 'string' }, message: { type: 'string' } } } },
                requestId: { type: 'string' },
              },
            },
          },
        },
      },
    },
  };
}
