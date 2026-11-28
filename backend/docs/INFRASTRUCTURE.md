# Infraestrutura

## Desenvolvimento (Windows PowerShell)

Pré-requisitos: Node 24+, PostgreSQL 17 (local ou via Docker).

```powershell
cd backend
npm install
Copy-Item .env.example .env        # ajuste DATABASE_URL
docker compose up -d db            # opcional: só o Postgres (defina POSTGRES_PASSWORD no .env)
npm run db:migrate                 # aplica migrações versionadas
npm run admin:create -- --email admin@exemplo.com --name "Admin"   # pede a senha (ou use $env:ADMIN_PASSWORD)
npm run dev                        # http://127.0.0.1:8000  (Swagger: /api/docs)
```

Stack completa em contêineres: `docker compose up --build` (serviços `db`, `migrate` — executa as migrações e termina —, `backend`). Portas publicadas apenas em `127.0.0.1`.

Sem SMTP, e-mails ficam na tabela `outbox` com status `local`; leia com `npm run outbox`.

## Variáveis de ambiente

Todas documentadas em `.env.example` e validadas na partida (`src/config/env.js`); valor inválido impede o boot com mensagem clara. Em **produção** o boot também recusa: `DATABASE_URL` ausente, `PUBLIC_URL` sem HTTPS, `CORS_ORIGINS` com `*`.

## Produção (checklist)

1. `ENVIRONMENT=production`, `PUBLIC_URL=https://…`, `CORS_ORIGINS=https://app.seudominio.com`.
2. Terminar TLS em proxy/balanceador; `TRUST_PROXY=1` (nº de proxies) para o rate limit e a auditoria usarem o IP real. Cookies passam a `Secure` e HSTS é enviado.
3. `DATABASE_URL` com usuário de privilégio mínimo (sem superuser; a extensão `btree_gist`/`pg_trgm` deve existir — crie com um papel privilegiado uma vez, as migrações usam `CREATE EXTENSION IF NOT EXISTS`). `DATABASE_SSL=true` para bancos gerenciados.
4. Rodar `node src/database/cli.js migrate` **antes** de subir novas versões (o compose faz isso no serviço `migrate`).
5. SMTP e Google configurados (ver `docs/SECURITY.md`). Segredos via gerenciador de segredos do provedor, nunca no repositório.
6. Armazenamento de uploads: `STORAGE_DRIVER=local` exige **volume persistente**; para múltiplas instâncias, implementar o driver de objetos (S3 compatível) atrás da interface de `src/utils/storage.js`.
7. Backups (abaixo) e monitoramento de `/api/ready`.

## Saúde, encerramento e conexões

- `GET /api/health` — liveness (processo vivo). `GET /api/ready` — readiness: `SELECT 1` + migrações todas aplicadas (503 caso contrário). O `HEALTHCHECK` do Dockerfile usa `/api/ready`.
- Encerramento gracioso: `SIGTERM`/`SIGINT` param de aceitar conexões, aguardam as requisições em curso, param os jobs e fecham o pool (limite de 15 s).
- Pool `pg` com `DATABASE_POOL_MAX` (padrão 10), timeout de conexão 10 s e `statement_timeout` de 30 s. Serviços externos (SMTP, JWKS do Google) têm timeouts de 5–15 s.
- Logs: JSON por linha em stdout (`LOG_LEVEL`), com redação de `password`, `token`, `authorization`, `cookie`, etc. e `requestId` por requisição.

## Jobs em segundo plano

Executam no próprio processo (`startWorker`): envio do outbox, retenção/anonimização e demais jobs registrados em `src/jobs/index.js`. Com várias instâncias é seguro: o outbox usa `FOR UPDATE SKIP LOCKED` e leases; os demais jobs são idempotentes.

## Backup e restauração do PostgreSQL

```powershell
# Backup lógico (formato custom, comprimido)
pg_dump --format=custom --no-owner --file "backup_$(Get-Date -Format yyyyMMdd_HHmm).dump" $env:DATABASE_URL
# Restauração em um banco NOVO e vazio (nunca sobre produção sem validar)
createdb agenda_restore
pg_restore --no-owner --dbname agenda_restore --exit-on-error backup_XXXX.dump
# Validação
$env:DATABASE_URL='postgres://…/agenda_restore'; npm run db:status
```
Recomendações: backup diário + WAL/PITR do provedor; testar a restauração periodicamente; copiar também o volume de uploads; reter backups conforme a política de retenção (`docs/PRIVACY_LGPD.md`) — backups contêm dados de usuários já anonimizados no banco vivo.
Para importar o SQLite legado e validar a migração veja `docs/MIGRATION_SQLITE_TO_POSTGRES.md` (quando presente).

## Escalabilidade e limitações conhecidas

- **Rate limit em memória** (`src/utils/rateLimit.js`): vale por instância. Com N instâncias o limite efetivo é N×. O **bloqueio de login** e a idempotência estão no banco e são consistentes. Para limites globais, use rate limit no proxy/WAF ou um repositório compartilhado (decisão futura; não adicionado para evitar infraestrutura extra sem necessidade demonstrada).
- Sessões, filas e idempotência vivem no PostgreSQL: o app é stateless e escala horizontalmente (exceto uploads locais).
- Busca textual usa `pg_trgm` sobre colunas normalizadas; pesquisa geográfica está preparada (`service_areas.latitude/longitude/radius_km`) mas não implementada.

## Docker Compose: portas e execução paralela
`docker-compose.yml` publica `127.0.0.1:${DB_PORT:-5433}` (PostgreSQL) e `127.0.0.1:${BACKEND_PORT:-8000}` (API).
Para validar sem conflitar com outro servidor/banco em execução, use outro nome de projeto e outras portas:
```powershell
$env:POSTGRES_PASSWORD='senha-temporaria'; $env:DB_PORT='5434'; $env:BACKEND_PORT='8002'; $env:PUBLIC_URL='http://127.0.0.1:8002'
docker compose -p agenda-validate up -d --build
docker compose -p agenda-validate down -v   # remove somente os recursos desse projeto
```
Testes em PostgreSQL real: crie um banco exclusivo (`CREATE DATABASE agenda_test`) e rode
`$env:TEST_DATABASE_URL='postgres://usuario:senha@127.0.0.1:5433/agenda_test'; npm test` (cada arquivo usa um schema temporário
que é removido ao final; nunca aponte para o banco de dados reais).
