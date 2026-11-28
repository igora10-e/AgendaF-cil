# Convenções do backend (contrato para quem implementa módulos)

Stack: Node 24, Express 5, PostgreSQL (`pg`), ES Modules, zod 4. Testes: `node:test` + PGlite (PostgreSQL real em memória).
Sem novas dependências sem necessidade demonstrada.

## Estrutura por módulo
```
src/routes/<m>Routes.js        -> (ctx) => rota[]   (declarativo; gera Express + OpenAPI)
src/controllers/<m>Controller.js -> adapta HTTP (req.valid.*, req.auth) -> service
src/services/<m>Service.js     -> regras de negócio, transações, autorização de objeto (BOLA)
src/repositories/<m>Repository.js -> SQL (opcional; só quando reutilizado)
src/validators/<m>Validators.js -> schemas zod
src/jobs/<m>Job.js             -> { name, intervalMs, run(ctx) }  (registrar em src/jobs/index.js)
tests/<m>.test.js
```
Registre o módulo adicionando UMA linha em `src/routes/index.js` (`modules`) com `Edit` (não sobrescreva o arquivo).

## Contexto `ctx`
`{ db, config, logger, now(), clock, mailer, googleVerifier, limiter, services, routes() }`.
Use `ctx.now()` (relógio injetável nos testes), nunca `new Date()`/`now()` do SQL para regras de negócio.

## Banco
- `db.query/one/many(sql, params)`; `db.tx(async (t) => ...)` com `t.query/one/many/exec`. Placeholders `$1`.
- **Sempre** queries parametrizadas. Listas: `= ANY($1::bigint[])`. Dinâmico apenas com colunas de uma allowlist.
- Dinheiro em centavos (INTEGER). Instantes em `timestamptz`. IDs bigint (viram `number`).
- Concorrência: trave a linha pai (`SELECT ... FOR UPDATE`) dentro da transação, ou use constraint (violação 23505/23P01 → `HttpError 409`).
  `isUniqueViolation`, `isExclusionViolation` em `src/database/index.js`.
- Esquema: `src/database/migrations/001_core.sql`. Para novas tabelas/colunas crie `00N_nome.sql` NOVO
  (nunca edite uma migração já aplicada; o runner confere checksum). Numere sem colisão: cada módulo usa a faixa
  indicada no seu prompt.

## Rotas (`src/utils/routes.js`)
Rota: `{ method, path, tag, summary, description?, auth: 'public'|'optional'|'user', roles?, permission?, body?, query?, params?, status?, idempotent?, limit?, example?, handler }`.
- Caminhos relativos a `/api`. API nova: `/v1/...`. Legado: sem `/v1`, `legacy: true` (resposta crua, erro `{detail}`).
- v1: sucesso `{ data }`; listas `paged(rows, {page,pageSize,total})` → `{ data, meta }`; erro `{ error: { code, message, details, requestId } }`.
- O handler pode chamar `res.status(201)`; retorne o objeto (sem `res.json`).
- `body`/`query`/`params` são zod (use `.strict()` em bodies → anti mass assignment). Resultado em `req.valid.{body,query,params}`.
- `auth:'user'` exige sessão; `roles` = qualquer um; `permission` = permissão RBAC global. Permissões de **membro de prestador** (`services`, `agenda`, `requests`, `proposals`, `team`, `finance`, `appointments`) via `requireMembership(db, userId, providerId, perm)` em `providerService.js`.
- **Toda rota precisa de `summary` e dos schemas** — a documentação OpenAPI é gerada daí. Rotas de upload binário: `rawBody: ['image/png', ...]`.
- Operações críticas repetíveis (criar solicitação, proposta, agendamento, aceitar proposta): `idempotent: true` (cabeçalho `Idempotency-Key`).
- Rate limit por contexto: `limit: { name, windowMs, max, by: 'ip'|'user' }` em rotas públicas/abusáveis.

## Segurança (obrigatório)
- Autorização de objeto em TODA leitura/escrita por id (IDOR/BOLA): confira dono/membro/participante no SQL (`WHERE id=$1 AND owner=$2`) e responda **404** para recurso de terceiros.
- Nunca devolva `password_hash`, tokens, documentos privados, e-mail/telefone de terceiros sem necessidade, endereço residencial.
- Respostas públicas: só campos necessários (veja `publicProvider` em catálogo).
- Erros: `new HttpError(status, 'mensagem pt-BR', 'CODIGO_ESTAVEL')`.
- Auditoria: `audit(q, ctx, req, {...})` (`services/auditService.js`) para ações administrativas/sensíveis.
- Notificações: `notifyUser`, `notifyProvider`, `enqueueEmail` (`services/outboxService.js`) — gravam na MESMA transação (outbox); nunca envie e-mail dentro da transação.

## Papéis
`client` (todo usuário), `professional`, `company`, `admin` (`user_roles`). Um usuário pode acumular papéis. `createProvider()` (providerService) concede `professional`/`company`.

## Testes
`tests/helpers.js` (NÃO edite; crie `tests/helpers.<m>.js` se precisar): `application(t, opts)` → `{client,newClient,db,ctx,setClock,advance,lastMail,sent}`;
`signUp(system)` → `{client,user,data}`; `makeAdmin`; `ok(res, status)` (→ `data`), `errorCode(res, status)`, `expectStatus`.
Relógio fixo `FIXED = 2026-10-05T08:00:00-03:00`. Execute só o seu arquivo: `node --test --test-timeout=120000 tests/<m>.test.js`.
Cada teste de segurança relevante: BOLA entre usuários, papel errado (403), validação (422), estados inválidos (409).

## Fuso horário
`src/config/time.js` (`stamp`, `parse`, `dayKey`, `addDays`) trata America/Sao_Paulo (-03:00). Armazene `timestamptz`; devolva ISO com offset `-03:00` nos endpoints legados (`stamp(date)`).

## Documentação
Cada módulo escreve `docs/flows/<m>.md` (fluxo ponta a ponta em português, exemplos de requisição/resposta, status possíveis, erros).
`docs/FRONTEND_INTEGRATION.md` é GERADO por `npm run docs` (tabela de endpoints do registro + `docs/flows/*.md`). Não o edite à mão.
Cada módulo escreve também `docs/status/<m>.md` (feito / decisões / testes executados / pendências) — o status geral é consolidado em `docs/IMPLEMENTATION_STATUS.md`.

## Proibições
Não altere `frontend/`. Sem git commit/push. Sem apagar dados/bancos. Sem credenciais reais. Não edite `tests/helpers.js`, `src/utils/routes.js`, `src/app.js`, migração 001 (peça ajuste ao coordenador descrevendo a necessidade, ou contorne no seu módulo).
