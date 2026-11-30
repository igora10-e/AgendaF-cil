/**
 * Gera a documentação de integração a partir do registro de rotas (fonte única):
 *   docs/openapi.json, docs/FRONTEND_INTEGRATION.md e docs/postman/AgendaFacil.postman_collection.json
 * Uso: npm run docs
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../app.js';
import { loadConfig } from '../config/env.js';
import { buildOpenApi } from '../utils/routes.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const docs = join(root, 'docs');
const src = join(root, 'src');

// ---- contexto mínimo: o banco nunca é usado para montar o registro de rotas ----
const deadDb = new Proxy({}, { get: () => () => { throw new Error('banco indisponível na geração de docs'); } });
const config = loadConfig({
  ENVIRONMENT: 'development',
  LOG_LEVEL: 'silent',
  STORAGE_DIR: join(tmpdir(), 'agenda-docs-uploads'),
  PUBLIC_URL: 'http://127.0.0.1:8000',
});
const app = await createApp({ config, db: deadDb, rateLimits: false });
const routes = app.locals.ctx.routes();
await app.locals.close();
const spec = buildOpenApi(routes, { publicUrl: config.publicUrl });

mkdirSync(join(docs, 'postman'), { recursive: true });
writeFileSync(join(docs, 'openapi.json'), `${JSON.stringify(spec, null, 2)}\n`);

// ===== utilidades de schema =====
const rules = (s) => {
  const r = [];
  if (s.enum) r.push(`valores: ${s.enum.map((v) => `\`${v}\``).join(', ')}`);
  if (s.const !== undefined) r.push(`valor fixo: \`${s.const}\``);
  if (s.format) r.push(`formato ${s.format}`);
  if (s.minLength !== undefined || s.maxLength !== undefined) r.push(`tamanho ${s.minLength ?? 0}–${s.maxLength ?? '∞'}`);
  if (s.minimum !== undefined || s.maximum !== undefined) r.push(`${s.minimum ?? '−∞'} a ${s.maximum ?? '∞'}`);
  if (s.pattern) r.push(`padrão \`${s.pattern}\``);
  if (s.default !== undefined) r.push(`padrão: \`${JSON.stringify(s.default)}\``);
  if (s.minItems !== undefined || s.maxItems !== undefined) r.push(`itens ${s.minItems ?? 0}–${s.maxItems ?? '∞'}`);
  if (s.description) r.push(s.description);
  return r.join('; ').replace(/\|/g, '\\|');
};
const typeOf = (s) => {
  if (s.anyOf || s.oneOf) return (s.anyOf ?? s.oneOf).map(typeOf).join(' \\| ');
  if (s.type === 'array') return `${typeOf(s.items ?? {})}[]`;
  return Array.isArray(s.type) ? s.type.join(' \\| ') : (s.type ?? (s.enum ? 'string' : 'any'));
};

function fieldTable(schema) {
  const props = schema?.properties;
  if (!props) return '';
  const required = new Set(schema.required ?? []);
  const rows = Object.entries(props).map(
    ([name, s]) => `| \`${name}\` | ${typeOf(s)} | ${required.has(name) ? 'sim' : 'não'} | ${rules(s)} |`,
  );
  return `| Campo | Tipo | Obrigatório | Regras |\n|---|---|---|---|\n${rows.join('\n')}\n`;
}

function sample(s, name = '') {
  if (!s) return null;
  if (s.default !== undefined) return s.default;
  if (s.const !== undefined) return s.const;
  if (s.enum) return s.enum[0];
  if (s.anyOf || s.oneOf) return sample((s.anyOf ?? s.oneOf).find((x) => x.type !== 'null') ?? s.anyOf[0], name);
  const type = Array.isArray(s.type) ? s.type.find((t) => t !== 'null') : s.type;
  if (type === 'object' || s.properties) {
    const out = {};
    const required = new Set(s.required ?? []);
    for (const [key, value] of Object.entries(s.properties ?? {})) if (required.has(key)) out[key] = sample(value, key);
    return out;
  }
  if (type === 'array') return [sample(s.items, name)];
  if (type === 'integer' || type === 'number') return s.minimum ?? 1;
  if (type === 'boolean') return true;
  if (s.format === 'email' || /email/i.test(name)) return 'ana@example.com';
  if (s.format === 'date-time') return '2026-10-05T13:00:00-03:00';
  if (s.format === 'uuid') return '00000000-0000-4000-8000-000000000000';
  if (/phone|telefone/i.test(name)) return '11999998888';
  if (/password|senha/i.test(name)) return 'Senha@12345';
  if (/slug/i.test(name)) return 'meu-link';
  if (/token/i.test(name)) return 'TOKEN_RECEBIDO';
  if (/^(uf|state)$/i.test(name)) return 'TO';
  if (/date/i.test(name)) return '2026-10-05';
  const base = name ? `${name} de exemplo` : 'texto';
  const min = s.minLength ?? 0;
  return base.length >= min ? base : base.padEnd(min, 'x');
}

// ===== Postman =====
const byTag = new Map();
for (const [path, methods] of Object.entries(spec.paths))
  for (const [method, op] of Object.entries(methods)) {
    const tag = op.tags[0];
    byTag.set(tag, [...(byTag.get(tag) ?? []), { path, method: method.toUpperCase(), op }]);
  }

const loginScript = [
  "const body = pm.response.json();",
  "if (body && body.data && body.data.csrfToken) pm.collectionVariables.set('csrf', body.data.csrfToken);",
  "if (body && body.data && body.data.token) pm.collectionVariables.set('bearer', body.data.token);",
];
const postmanItem = ({ path, method, op }) => {
  const url = `{{baseUrl}}${path.replace(/\{(\w+)\}/g, ':$1')}`;
  const bodySchema = op.requestBody?.content?.['application/json']?.schema;
  const unsafe = method !== 'GET';
  const item = {
    name: `${method} ${path.replace('/api', '')} — ${op.summary}`,
    request: {
      method,
      header: [
        ...(bodySchema ? [{ key: 'Content-Type', value: 'application/json' }] : []),
        ...(unsafe && op['x-auth'] !== 'public' ? [{ key: 'X-CSRF-Token', value: '{{csrf}}', description: 'Só para sessão por cookie. Remova ao usar Bearer.' }] : []),
        { key: 'Authorization', value: 'Bearer {{bearer}}', disabled: true, description: 'Habilite para clientes mobile (login com clientType: "mobile").' },
        ...(op['x-idempotent'] ? [{ key: 'Idempotency-Key', value: '{{$guid}}' }] : []),
      ],
      url: {
        raw: url,
        host: ['{{baseUrl}}'],
        path: path.split('/').filter(Boolean).map((p) => p.replace(/^\{(\w+)\}$/, ':$1')),
        variable: [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({ key: name, value: '1' })),
        query: op.parameters.filter((p) => p.in === 'query').map((p) => ({ key: p.name, value: '', disabled: !p.required, description: p.description })),
      },
      description: [op.description, `Auth: ${op['x-auth']}`, op['x-permission'] && `Permissão: ${op['x-permission']}`].filter(Boolean).join('\n\n'),
      ...(bodySchema ? { body: { mode: 'raw', raw: JSON.stringify(sample(bodySchema), null, 2), options: { raw: { language: 'json' } } } } : {}),
    },
    response: [],
  };
  if (/\/v1\/auth\/(login|google)$/.test(path))
    item.event = [{ listen: 'test', script: { type: 'text/javascript', exec: loginScript } }];
  return item;
};
const collection = {
  info: {
    name: 'AgendaFácil API',
    description: 'Gerada por `npm run docs`. Faça login (POST /v1/auth/login): o script salva `csrf` (e `bearer` com clientType mobile). O Postman reaproveita o cookie de sessão.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [
    { key: 'baseUrl', value: 'http://127.0.0.1:8000' },
    { key: 'csrf', value: '' },
    { key: 'bearer', value: '' },
  ],
  item: [...byTag].map(([name, list]) => ({ name, item: list.map(postmanItem) })),
};
writeFileSync(join(docs, 'postman', 'AgendaFacil.postman_collection.json'), `${JSON.stringify(collection, null, 2)}\n`);

// ===== status por entidade (CHECK das migrações) =====
const statusRows = new Map();
const migrationsDir = join(src, 'database', 'migrations');
for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
  let table = null;
  for (const line of readFileSync(join(migrationsDir, file), 'utf8').split(/\r?\n/)) {
    const t = /(?:CREATE|ALTER) TABLE (\w+)/.exec(line);
    if (t) table = t[1];
    const c = /^\s*(status|kind|price_type|modality|visibility|purpose|reason|target_type|document_type)\s+TEXT.*?CHECK \(\1 IN \(([^)]*)\)/.exec(line);
    const altered = /ADD CONSTRAINT \w+ CHECK \((\w+) IN \(([^)]*)\)/.exec(line);
    const constraint = c ?? altered;
    if (constraint && table) statusRows.set(`${table}.${constraint[1]}`, `| \`${table}\` | \`${constraint[1]}\` | ${constraint[2].replace(/'/g, '`').replace(/\s+/g, ' ')} |`);
  }
}

// ===== códigos de erro =====
const codes = new Set(['BAD_REQUEST', 'UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND', 'CONFLICT', 'PAYLOAD_TOO_LARGE', 'UNSUPPORTED_MEDIA_TYPE', 'VALIDATION_ERROR', 'RATE_LIMITED', 'INTERNAL_ERROR', 'INVALID_JSON']);
const skip = new Set(['DATABASE_URL', 'DATABASE_SSL', 'SCRYPT_COST']);
function scan(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['scripts', 'database'].includes(entry.name)) scan(full);
    } else if (entry.name.endsWith('.js') && !full.endsWith(join('config', 'env.js'))) {
      for (const m of readFileSync(full, 'utf8').matchAll(/['"]([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)['"]/g)) if (!skip.has(m[1])) codes.add(m[1]);
    }
  }
}
scan(src);
const CODE_HELP = {
  UNAUTHENTICATED: '401 — sessão ausente/expirada',
  FORBIDDEN: '403 — sem permissão',
  NOT_FOUND: '404 — não existe ou não pertence a você',
  VALIDATION_ERROR: '422 — veja `details[]` (campo + mensagem)',
  RATE_LIMITED: '429 — respeite `Retry-After`',
  ACCOUNT_LOCKED: '429 — login bloqueado temporariamente',
  INVALID_CREDENTIALS: '401 — e-mail ou senha incorretos',
  INVALID_TOKEN: '400 — token de e-mail inválido, expirado ou já usado',
  CSRF_INVALID: '403 — cabeçalho `X-CSRF-Token` ausente/diferente do cookie',
  ORIGIN_NOT_ALLOWED: '403 — origem fora de `CORS_ORIGINS`',
  ACCOUNT_SUSPENDED: '403 — conta suspensa',
  ACCOUNT_LINK_REQUIRED: '409 — conta existente; confirme o vínculo pelo e-mail',
  GOOGLE_NOT_CONFIGURED: '503 — `GOOGLE_CLIENT_ID` não configurado',
  INVALID_GOOGLE_TOKEN: '401 — ID token do Google inválido',
  IDEMPOTENCY_KEY_REUSED: '422 — mesma chave com corpo diferente',
  IDEMPOTENCY_IN_PROGRESS: '409 — requisição idêntica em processamento',
  INVALID_STATE: '409 — transição de estado não permitida',
  SLUG_TAKEN: '409 — link personalizado em uso',
  LAST_ADMIN: '409 — não é possível remover o último administrador',
  CATEGORY_IN_USE: '409 — categoria possui vínculos',
  DELETION_ALREADY_REQUESTED: '409 — exclusão já solicitada',
};

// ===== FRONTEND_INTEGRATION.md =====
const flowsDir = join(docs, 'flows');
let flows = '';
try {
  flows = readdirSync(flowsDir).filter((f) => f.endsWith('.md')).sort().map((f) => readFileSync(join(flowsDir, f), 'utf8').trim()).join('\n\n---\n\n');
} catch {
  flows = '_Nenhum fluxo documentado ainda._';
}

const endpointSections = [...byTag]
  .map(([tag, list]) => {
    const body = list
      .map(({ path, method, op }) => {
        const params = op.parameters.filter((p) => p.name !== 'Idempotency-Key');
        const bodySchema = op.requestBody?.content?.['application/json']?.schema;
        const ok = Object.entries(op.responses).filter(([c]) => c.startsWith('2')).map(([c]) => c);
        const errs = Object.keys(op.responses).filter((c) => !c.startsWith('2'));
        const example = Object.values(op.responses).find((r) => r.content)?.content?.['application/json']?.example;
        return [
          `#### \`${method} ${path}\``,
          `${op.summary}${op.description ? `\n\n${op.description}` : ''}`,
          `- **Autenticação:** ${{ public: 'pública', optional: 'opcional (conteúdo varia se logado)', user: 'obrigatória' }[op['x-auth']]}${op['x-roles'] ? ` · papéis: ${op['x-roles'].join(' ou ')}` : ''}${op['x-permission'] ? ` · permissão: \`${op['x-permission']}\`` : ''}${op['x-idempotent'] ? ' · aceita `Idempotency-Key`' : ''}`,
          `- **Sucesso:** ${ok.join(', ')} · **Erros possíveis:** ${errs.join(', ')}`,
          params.length ? `\n**Parâmetros**\n\n| Nome | Em | Obrigatório | Regras |\n|---|---|---|---|\n${params.map((p) => `| \`${p.name}\` | ${p.in} | ${p.required ? 'sim' : 'não'} | ${typeOf(p.schema)}${rules(p.schema) ? `; ${rules(p.schema)}` : ''} |`).join('\n')}\n` : '',
          bodySchema ? `\n**Corpo (JSON)**\n\n${fieldTable(bodySchema)}\n\`\`\`json\n${JSON.stringify(sample(bodySchema), null, 2)}\n\`\`\`\n` : '',
          op.requestBody?.content && !bodySchema ? `\n**Corpo:** binário (${Object.keys(op.requestBody.content).join(', ')})\n` : '',
          example ? `\n**Exemplo de resposta**\n\n\`\`\`json\n${JSON.stringify(example, null, 2)}\n\`\`\`\n` : '',
        ]
          .filter(Boolean)
          .join('\n');
      })
      .join('\n\n');
    return `### ${tag}\n\n${body}`;
  })
  .join('\n\n');

const summaryTable = [...byTag]
  .flatMap(([tag, list]) => list.map(({ path, method, op }) => `| ${method} | \`${path}\` | ${tag} | ${op['x-auth']}${op['x-permission'] ? ` (${op['x-permission']})` : ''} | ${op.summary} |`))
  .join('\n');

const md = `# Integração do Frontend — AgendaFácil API

> **Arquivo gerado** por \`npm run docs\` (não edite à mão). Especificação completa: \`docs/openapi.json\` · Swagger (somente fora de produção): \`GET /api/docs\` · Postman: \`docs/postman/AgendaFacil.postman_collection.json\`.
> Total: **${routes.length} endpoints**.

## 1. Básico

- **URL base:** \`http://127.0.0.1:8000\` em desenvolvimento (em produção, o valor de \`PUBLIC_URL\`). Todas as rotas começam com \`/api\`. A API nova é \`/api/v1\`; as rotas sem \`/v1\` são **legadas** (compatíveis com o front antigo, erro no formato \`{ "detail": ... }\`).
- **Cabeçalhos:** \`Content-Type: application/json\`; \`Accept: application/json\`; opcional \`X-Request-Id\` (devolvido em toda resposta e nos erros — informe ao suporte).
- **Saúde:** \`GET /api/health\` (liveness) e \`GET /api/ready\` (banco + migrações).
- **Datas:** ISO 8601 com fuso (\`2026-10-05T13:00:00-03:00\`). Horário de negócio: America/Sao_Paulo. **Dinheiro: inteiros em centavos** (\`priceCents: 15000\` = R$ 150,00) nos endpoints v1.

## 2. Autenticação, cookies, CSRF e CORS

**Web (cookie):** \`POST /api/v1/auth/login\` define dois cookies: \`agenda_session\` (HttpOnly, SameSite conforme \`COOKIE_SAMESITE\`, Secure em produção) e \`agenda_csrf\` (legível por JS). O corpo traz também \`csrfToken\`.
- Envie \`fetch(url, { credentials: 'include' })\` em **todas** as chamadas.
- Em requisições que alteram dados (POST/PUT/PATCH/DELETE) em \`/api/v1\`, envie o cabeçalho \`X-CSRF-Token\` com o valor do cookie \`agenda_csrf\` (ou do \`csrfToken\`). Ausente/diferente → 403 \`CSRF_INVALID\`. \`GET /api/v1/auth/csrf\` gera um novo token.
- O backend também rejeita \`Origin\`/\`Referer\` fora da lista \`CORS_ORIGINS\` (403 \`ORIGIN_NOT_ALLOWED\`).
- **CORS:** só origens explícitas em \`CORS_ORIGINS\` (padrão em dev: localhost:5173, 3000, 8000). Cabeçalhos aceitos: \`Content-Type, Authorization, Idempotency-Key, X-CSRF-Token, X-Request-Id\`. Se o front ficar em outro domínio, use \`COOKIE_SAMESITE=none\` (HTTPS obrigatório).

**Mobile (Android/iOS):** envie \`{"clientType":"mobile"}\` no login (ou no \`/auth/google\`); a resposta inclui \`token\`. Use \`Authorization: Bearer <token>\` (sem cookies e **sem CSRF**). Guarde o token no Keychain/Keystore. \`POST /auth/logout\` revoga o token; \`GET /auth/sessions\` lista dispositivos.

**Sessão expirada/revogada:** 401 \`UNAUTHENTICATED\`. A sessão dura \`SESSION_TTL_DAYS\` (padrão 7). Alterar/redefinir senha revoga sessões.

## 3. Convenções de resposta

- **Sucesso (v1):** \`{ "data": <objeto|lista> }\`. **Listas:** \`{ "data": [...], "meta": { "page": 1, "pageSize": 20, "total": 134, "totalPages": 7 } }\`. Sem corpo: 204.
- **Erro (v1):**
\`\`\`json
{ "error": { "code": "VALIDATION_ERROR", "message": "Dados inválidos.", "details": [ { "field": "body.email", "message": "Informe um e-mail válido." } ], "requestId": "…" } }
\`\`\`
  Use \`code\` (estável) para lógica e \`message\` (pt-BR) para exibição. Status: 400 requisição inválida · 401 não autenticado · 403 sem permissão · 404 inexistente (ou de outro usuário) · 409 conflito/estado inválido · 413 corpo grande · 422 validação · 429 limite (cabeçalho \`Retry-After\`) · 503 serviço externo indisponível.
- **Paginação:** \`?page=1&pageSize=20\` (máx. 100). **Filtros e ordenação** são parâmetros de consulta documentados em cada endpoint.
- **Idempotência:** endpoints marcados aceitam \`Idempotency-Key\` (8–128 caracteres, ex.: UUID). Repetir a mesma chave + mesmo corpo devolve a resposta original (cabeçalho \`Idempotent-Replayed: true\`); mesma chave com corpo diferente → 422. Gere uma chave por intenção do usuário (clique) e reaproveite em reenvios.
- **Segurança de objetos:** recursos de terceiros respondem 404 (não 403) para não revelar existência.

## 4. Fluxos

${flows}

---

## 5. Status possíveis por entidade

| Tabela | Coluna | Valores |
|---|---|---|
${[...statusRows.values()].join('\n')}

## 6. Códigos de erro

| Código | Observação |
|---|---|
${[...codes].sort().map((c) => `| \`${c}\` | ${CODE_HELP[c] ?? ''} |`).join('\n')}

## 7. Índice de endpoints

| Método | Caminho | Grupo | Auth | Resumo |
|---|---|---|---|---|
${summaryTable}

## 8. Referência detalhada

${endpointSections}
`;
writeFileSync(join(docs, 'FRONTEND_INTEGRATION.md'), md);
console.log(`Gerado: openapi.json, FRONTEND_INTEGRATION.md, Postman (${routes.length} endpoints, ${codes.size} códigos de erro).`);
