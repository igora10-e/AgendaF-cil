# Status — Admin, privacidade, infraestrutura e documentação (FORK D)

## Feito
- **Admin** `/api/v1/admin/*` (21 endpoints): usuários (listar/buscar, detalhar, suspender/reativar, conceder/revogar admin), prestadores (listar, status), categorias (CRUD + 409 se em uso), moderação de avaliações (recalcula reputação na mesma transação), denúncias (claim/resolve com ação sobre o alvo), verificações (aprovar/rejeitar → `providers.verified_at`), métricas, auditoria. Toda ação grava `audit_logs` (`admin`). Arquivos: `routes/adminRoutes.js`, `controllers/adminController.js`, `services/adminService.js`, `validators/adminValidators.js`.
- **Privacidade** `/api/v1/me/*` (7 endpoints): exportação, consentimentos, exclusão com carência/cancelamento; job `retentionJob` (anonimização + limpeza operacional). Arquivos: `routes/privacyRoutes.js`, `controllers/privacyController.js`, `services/privacyService.js`, `validators/privacyValidators.js`, `jobs/retentionJob.js`.
- **Infra:** `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `.env.example` (todas as variáveis de `env.js`; carregado e validado em teste manual), `src/database/cli.js`, `src/scripts/createAdmin.js`.
- **Docs:** `src/scripts/generateDocs.js` → `docs/openapi.json`, `docs/FRONTEND_INTEGRATION.md`, `docs/postman/AgendaFacil.postman_collection.json` (gerado com os 151 endpoints registrados no momento); `docs/flows/auth.md`, `INFRASTRUCTURE.md`, `SECURITY.md`, `PRIVACY_LGPD.md`.
- **Ajuste no núcleo:** `src/config/env.js` — variáveis booleanas vazias (`SWAGGER_ENABLED=`) passam a ser tratadas como ausentes (o `.env.example` falhava na validação).

## Decisões
- Admin não suspende a si mesmo nem outro admin (revogar o papel antes); o último admin ativo nunca é removido (`LAST_ADMIN`, com lock nas linhas do papel).
- Login de conta em carência de exclusão a reativa; a exclusão continua agendada até ser cancelada explicitamente.
- Anonimização preserva avaliações, atendimentos, contratos e financeiro (autor anonimizado).
- O gerador de docs monta o registro de rotas com um banco “morto” (Proxy) — módulos não podem acessar o banco no momento da construção das rotas.

## Testes executados (reais)
- `tests/admin.test.js` — 8 testes, 8 passam.
- `tests/privacy.test.js` — 4 testes, 4 passam.
- `tests/security.test.js` — 11 testes, 11 passam (genéricos sobre `ctx.routes()`; cobriram 151 rotas na última execução).
- `eslint` sem erros nos arquivos do FORK D.
- Docker/compose **não foram executados** (daemon indisponível no ambiente); `pg_dump/pg_restore` e `Dockerfile` não validados na prática.

## Pendências
- Reexecutar `npm run docs` ao final da integração dos demais módulos.
- Validar o driver `pg` e o compose contra um PostgreSQL real (`TEST_DATABASE_URL`).
- Política de expurgo de auditoria/backups; MFA/CAPTCHA; rate limit distribuído.
- `docs/MIGRATION_SQLITE_TO_POSTGRES.md` é referenciado em INFRASTRUCTURE.md (responsabilidade do FORK A).
