# Backup, migração, validação e recuperação

## 1. Backup do SQLite legado (antes de qualquer migração)
Com a aplicação antiga parada (ou em baixa atividade), gere uma cópia consistente (inclui o WAL) em um único arquivo:
```powershell
node --input-type=module -e "import {DatabaseSync} from 'node:sqlite'; const d=new DatabaseSync('data/agenda.sqlite3'); d.exec(`VACUUM INTO 'backup-agenda.sqlite3'`); d.close()"
Get-FileHash backup-agenda.sqlite3   # guarde o hash junto do arquivo
```
Guarde a cópia fora do repositório. **Nunca apague `data/agenda.sqlite3`** antes de concluir o checklist abaixo.

## 2. Importação (SQLite -> PostgreSQL)
```powershell
docker compose up -d db            # ou um PostgreSQL existente (DATABASE_URL)
npm run db:migrate
npm run db:import-sqlite -- --from ./backup-agenda.sqlite3
```
Garantias: transação única (falha = nada gravado); recusa destino com usuários/prestadores; lê o SQLite somente leitura;
preserva ids de prestadores/clientes/serviços/agendamentos/bloqueios/notificações e hashes bcrypt.
Mapeamento: `docs/MIGRATION_SQLITE_TO_POSTGRES.md`.

## 3. Validação
O comando valida e imprime um relatório: contagens origem x destino por tabela, soma dos totais dos agendamentos, igualdade dos hashes
e ids de amostra; qualquer divergência aborta e desfaz tudo. Checklist manual:
- [ ] `merged` no relatório: e-mails que eram profissional **e** cliente viraram uma conta (se `sameHash=false`, o cliente usa "Esqueci minha senha").
- [ ] `withoutUsableHash` vazio (senão, esses usuários precisam redefinir a senha).
- [ ] Login de um profissional e de um cliente reais; conferir agenda, clientes e relatório.
- [ ] `npm run db:status` sem migrações pendentes; `GET /api/ready` = ready.
- [ ] Sessões antigas **não** são migradas: todos entram novamente (esperado).

## 4. Backup do PostgreSQL (rotina)
```powershell
pg_dump --format=custom --file="agenda-$(Get-Date -Format yyyyMMdd-HHmm).dump" $env:DATABASE_URL
```
Mínimo diário e antes de cada deploy com migração; retenção ≥ 14 dias; teste de restauração mensal; armazenar criptografado fora do servidor do banco.

## 5. Recuperação
```powershell
createdb agenda_restore
pg_restore --no-owner --dbname=agenda_restore agenda-AAAAMMDD-HHMM.dump
$env:DATABASE_URL='postgres://usuario:senha@host:5432/agenda_restore'; npm run db:status
```
Valide (seção 3) antes de apontar a aplicação para o banco restaurado. Rollback da importação: o destino estava vazio, então basta recriar
o banco (por um administrador) e repetir; o SQLite original permanece intacto.

## Validação executada (novembro/2026)
Backup e restauração testados em ambiente isolado (compose `agenda-validate`, PostgreSQL 17): `pg_dump -Fc` → novo banco
`restore_check` com `pg_restore --no-owner`. Comparação origem × restauração: mesmas contagens (usuários, categorias,
migrações, consentimentos) e as mesmas 227 constraints (FK, unique, check, exclusion). O banco temporário foi removido ao final.
