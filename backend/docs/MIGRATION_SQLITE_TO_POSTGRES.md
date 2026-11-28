# Mapeamento SQLite legado -> PostgreSQL

| Origem (SQLite) | Destino (PostgreSQL) | Observações |
|---|---|---|
| `professionals` | `users` + `providers` (kind `individual`, **mesmo id**) + `provider_members` (owner) + `agendas` (jornada em `schedule`) + papéis `client`, `professional` | `users.id` é novo; `users.legacy_professional_id` guarda a origem. `show_phone=true` e `public_phone=phone` (o legado já exibia o telefone) |
| `client_accounts` | `users` (papel `client`) | `legacy_client_account_id`. E-mail igual ao de um profissional (sem diferenciar maiúsculas) => **mesma conta**, listada em `report.merged` |
| `clients` | `provider_clients` (ids preservados) | `user_id` fica nulo: histórico de convidado **não** é vinculado automaticamente a contas |
| `services` | `services` (ids preservados) | `price` (centavos) -> `price_cents`; `duration` -> `duration_minutes`; `price_type='fixed'` |
| `appointments` | `appointments` (ids preservados) | `account_id` -> `customer_user_id` (via mapa); `total` -> `total_cents`; `reminded` -> `reminded_at`; JSON de serviços preservado |
| `blocks` | `agenda_blocks` (ids preservados) | kind `block` |
| `notifications` | `outbox` (ids preservados) | status `queued/sent/failed/local` mantidos |
| `sessions`, `client_sessions`, `resets` | — | descartados (efêmeros): todos entram novamente |

Senhas: hashes bcrypt são copiados (`password_algo='bcrypt'`) e re-hasheados para scrypt no primeiro login bem-sucedido.
Datas: strings ISO com offset -> `timestamptz`. Sequências (`setval`) continuam após o maior id importado.
Comando: `npm run db:import-sqlite -- --from caminho.sqlite3` (veja `docs/BACKUP_MIGRATION.md`).
Testes: `tests/migration.test.js` (ids, hashes, relacionamentos, login legado pós-migração, recusa de destino não vazio, atomicidade).
