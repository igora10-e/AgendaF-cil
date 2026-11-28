# Status da implementação — AgendaFácil marketplace (backend)

> Documento de retomada. Atualizado pelo coordenador; detalhes por módulo em `docs/status/*.md`.
> Convenções de código: `docs/CONVENTIONS.md`.

## Auditoria inicial (referência)
- Projeto original: Node 24 + Express 5 + **SQLite síncrono** (`node:sqlite`), 3 grupos de rotas (auth profissional/cliente, painel do profissional, público/reservas), outbox simples por polling, testes `node:test`.
- Baseline: `npm test` → 1 falha pré-existente (teste de `/api/health` esperava `{status:'ok'}` mas a rota retornava campos extras). Demais testes passavam.
- Riscos observados: rate limit só em memória e por rota fixa, `sameSite: strict` fixo, fotos em base64 no banco, dois cadastros de conta separados (profissional × cliente), `ids` globais por tabela sem unificação de usuário, CORS permissivo em desenvolvimento.

## Decisões técnicas
| Tema | Decisão |
|---|---|
| Banco | PostgreSQL (`pg`). Testes: PGlite (PostgreSQL real em WASM, em memória) ou `TEST_DATABASE_URL` com schema temporário |
| Migrações | SQL versionado em `src/database/migrations`, checksum, transação + advisory lock |
| Esquema | `001_core.sql`: usuários unificados + papéis/permissões, prestadores (individual/empresa) com membros e agendas, serviços, solicitações/propostas/contratos, agendamentos com `EXCLUDE USING gist` anti-conflito, avaliações, mensagens, outbox, auditoria, privacidade, idempotência |
| Dinheiro | centavos (INTEGER) |
| Tempo | `timestamptz`; regras em America/Sao_Paulo na aplicação; relógio injetável |
| Senhas | scrypt (novo) + bcrypt legado aceito e migrado no login |
| Sessões | token aleatório, só o hash no banco; cookie HttpOnly (`agenda_session`) ou `Authorization: Bearer` (mobile) |
| CSRF | Origin allowlist + double-submit `X-CSRF-Token` em `/api/v1` para cookie |
| Rotas | registro declarativo → Express + OpenAPI (nenhum endpoint sem documentação) |
| Google | verificação própria RS256/JWKS (sem dependência), vínculo só com confirmação por e-mail |
| Assíncrono | outbox persistente (`SKIP LOCKED`, backoff, dedupe_key) + agendador de jobs em processo |

## Concluído (núcleo — coordenador)
- Camada de banco, migrações, configuração validada (zod), logger JSON com redação, erros padronizados (v1 `{error}`, legado `{detail}`).
- Autenticação v1 completa (cadastro sem enumeração, verificação de e-mail, login com bloqueio persistente, sessões, logout/logout-all, recuperação e redefinição, troca de senha, Google, desativação).
- Registro de rotas + OpenAPI + Swagger (`/api/docs`, `/api/openapi.json`, fora de produção), idempotência, rate limit, CSRF, CORS restrito, cabeçalhos de segurança.
- Outbox + processador, agendador de jobs.
- Testes: `tests/auth.test.js` — 14/14 passando (executado).

## Em andamento (módulos paralelos)
Ver seções abaixo, preenchidas na consolidação final.

## Consolidação final
Módulos (detalhes em `docs/status/*.md`, fluxos em `docs/flows/*.md`):
| Módulo | Conteúdo | Endpoints |
|---|---|---|
| Núcleo/Auth | autenticação v1, sessões, Google, outbox, jobs, OpenAPI | 17 v1 + sistema |
| Legado + Agenda | 33 endpoints legados em Postgres; agenda v1 (slots, online/manual, reagendar, cancelar, ausência, bloqueios, equipe) | 33 legado + 19 v1 |
| Catálogo | perfis, empresa/equipe, áreas, portfólio, serviços, categorias, busca, favoritos, uploads, verificação | 28 v1 |
| Marketplace | solicitações, oportunidades, propostas, contratos, avaliações, denúncias, mensagens, notificações, finanças + CSV | 38 v1 |
| Admin/Privacidade/Infra | admin (21), LGPD (7), Docker, docs, testes de segurança | 28 v1 |
Total registrado: **173 endpoints** (`docs/openapi.json`, `docs/FRONTEND_INTEGRATION.md`, `docs/postman/`), regenerados por `npm run docs`.

### Testes executados (resultados reais)
- `npm test` (PGlite, `--test-concurrency=1`): **105 testes, 105 passando, 0 falhas**.
- Mesma suíte contra **PostgreSQL real** (embedded-postgres via `TEST_DATABASE_URL`): 104/105 na primeira rodada — o teste restante ficou preso porque a máquina entrou em suspensão (statement_timeout); `finance.test.js` reexecutado isoladamente: 4/4; `finance`+`requests` juntos: 12/12. Não repeti a suíte completa inteira em PostgreSQL real após isso. Aceites simultâneos e reservas simultâneas passaram também em PostgreSQL real.
- Observação: rodar arquivos de teste em paralelo contra um mesmo PostgreSQL pode colidir em `CREATE EXTENSION` — por isso `npm test` usa `--test-concurrency=1`.
- `npm run lint`: limpo. `npm audit --omit=dev`: 0 vulnerabilidades (após `npm audit fix`).
- **Não medido:** cobertura de código (`npm run test:coverage` existe, não executado). **Não executado:** Docker (daemon indisponível), `pg_dump/pg_restore`, envio SMTP real, login Google real (apenas provedor simulado com chave RSA).

### Desvios/decisões a conhecer
1. Cliente legado mantém cookie próprio `agenda_client_session` (testes legados exigem sessões simultâneas); v1 usa `agenda_session`.
2. Login legado passou a bloquear após 5 falhas por conta (429).
3. Importação SQLite mescla profissional e cliente com o mesmo e-mail (relatado em `report.merged`); recusa destino não vazio.
4. Entradas financeiras de contratos/atendimentos: `pending`; "recebido" é declaração do prestador, sem gateway.

### Riscos residuais e pendências
- Rate limit por rota em memória (por instância); bloqueio de login é persistente. Sem MFA/CAPTCHA.
- Endpoints legados ainda permitem enumeração de e-mail no cadastro (409), mitigada por rate limit.
- Uploads sem antivírus/remoção de EXIF; armazenamento S3 apenas como interface.
- Busca geográfica só preparada (lat/long/raio). `explore` legado filtra em memória.
- Sem atribuição automática de profissional em empresas; sem push (preparado); sem anexos em mensagens.
- Configurar em produção: `DATABASE_URL`, `PUBLIC_URL` https, `CORS_ORIGINS`, `TRUST_PROXY`, SMTP, `GOOGLE_CLIENT_ID`, backups (ver `docs/INFRASTRUCTURE.md`, `docs/SECURITY.md`).

## Validação final (novembro/2026)
Resultados reais desta rodada:
- `npm test` com **PGlite**: 114/114 passando. Cobertura (`npm run test:coverage`): **95,20% linhas, 86,25% branches, 94,04% funções**.
- `npm test` em **PostgreSQL 17 real** (Docker, banco exclusivo `agenda_test`, `TEST_DATABASE_URL`): **114/114 passando** (inclui aceite
  simultâneo de propostas e reservas simultâneas em conexões reais). Um banco `agenda_test` temporário foi criado e removido; `agendafacil` não foi tocado.
- `npm run lint`: limpo. `npm audit --omit=dev`: 0 vulnerabilidades.
- Docker Compose (backend + db + migração) validado em projeto isolado `agenda-validate` (portas 5434/8002), `/api/ready` OK, healthcheck
  do container saudável; stack removido ao final. Servidor em 8001 e banco em 5433 não foram afetados.
- Backup/restauração (`pg_dump`/`pg_restore`) em banco isolado: contagens e 227 constraints idênticas (ver `docs/BACKUP_MIGRATION.md`).
- Criação do administrador via `npm run admin:create` + login + `/api/v1/admin/metrics` validados em banco isolado (`docs/ADMIN_SETUP.md`).
- Revisão de segurança independente: 25 achados; os de severidade alta/média e vários baixos foram corrigidos e testados
  (`tests/hardening.test.js`, 9 testes); detalhes e riscos residuais em `docs/SECURITY_REVIEW.md`.
- Documentação regenerada (`npm run docs`): 173 endpoints, 78 códigos de erro.

### Pendências externas
- `GOOGLE_CLIENT_ID` (OAuth Client ID no Google Cloud): login Google real não testado, só com provedor simulado.
- SMTP (`SMTP_HOST/PORT/FROM/USER/PASSWORD`): sem SMTP as mensagens ficam na outbox com status `local`; envio real não testado.
- Produção: HTTPS, `PUBLIC_URL`, `CORS_ORIGINS` com o domínio do frontend, `TRUST_PROXY`, backups agendados, armazenamento de objetos para uploads (apenas interface), rate limit distribuído se houver várias instâncias.
### Pendências técnicas (ver riscos residuais em `docs/SECURITY_REVIEW.md`)
Convite com aceite para membros de empresa; reautenticação recente para vincular Google; cota/limpeza de uploads, antivírus e EXIF; paginação SQL do `/api/explore` legado; busca geográfica (apenas preparada); MFA/CAPTCHA.

## Continuidade web — 28/11/2026

- Frontend integrado aos fluxos v1 de autenticação, cliente, prestador, comunicação e administração; ver `../../ACOMPANHAMENTO.md`.
- Migração aditiva 002 vincula agendamento a orçamento aceito, evita duplicidade de receita/reputação/avaliação e sincroniza conclusão/cancelamento. Detalhes em `flows/booking.md`.
- `FRONTEND_URL` define a origem dos links de autenticação por e-mail; o padrão anterior via `PUBLIC_URL` continua compatível. CORS de desenvolvimento inclui a porta 3001.
- Suíte desta continuidade em PGlite: **118/118**. Lint limpo. Documentação regenerada: **173 operações, 81 códigos de erro**.
- Migração 002 **não aplicada nem validada no banco PostgreSQL habitual**, cuja conexão foi recusada. Os resultados PostgreSQL/Docker das seções anteriores são históricos e não abrangem esta migração.
- Preparação de produção e limites de verificação desta sessão em `../../IMPLANTACAO.md` e `../../ACOMPANHAMENTO.md`.
