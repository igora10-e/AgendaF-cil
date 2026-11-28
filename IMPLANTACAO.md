# Operação local e preparação para produção

Atualizado em 28/11/2026. Nenhuma publicação foi realizada. O compose de produção é uma configuração preparada, ainda não validada no domínio/servidor final.

## Desenvolvimento

Use Node.js 24. No Windows, `npm.cmd` evita a restrição de execução do `npm.ps1`.

1. Preserve os `.env` locais já existentes. Consulte `backend/.env.example` e `frontend/.env.example` para novas instalações.
2. PostgreSQL existente: porta **5433**, somente em `127.0.0.1`. Não execute seed, importação ou exclusão contra esse banco para testar.
3. No backend, `npm.cmd run db:status` consulta as migrações. Faça backup antes de `npm.cmd run db:migrate`. A migração **002** acrescenta o vínculo de contrato no agendamento sem modificar os registros anteriores.
4. Backend: `npm.cmd start` em `backend` (configure `PORT=8001`). Frontend: `npm.cmd run dev -- --port 3001` em `frontend`.
5. `API_BASE_URL=http://127.0.0.1:8001` pertence ao servidor Next. O navegador usa `/api/v1` na mesma origem. Não há URL de API pública nem tokens em localStorage.
6. Inclua `http://localhost:3001,http://127.0.0.1:3001` em `CORS_ORIGINS`. Configure `FRONTEND_URL=http://127.0.0.1:3001` para links de e-mail. Não substitua o arquivo `.env` atual por um exemplo.

`GET /api/ready` na origem do frontend confirma banco e migrações. `GET /api/health` confirma apenas o processo. O Next encaminha cookies HttpOnly e o cliente envia `X-CSRF-Token` nas escritas. Sessões são verificadas pelo backend; a administração também exige papel `admin` no servidor e nas operações da API.

## Testes isolados

- Backend: `npm.cmd test`, usando **PGlite em memória** por padrão. `TEST_DATABASE_URL` deve apontar exclusivamente para um banco de teste; a suíte cria schemas temporários.
- Frontend: `npm.cmd test`, `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run build`.
- Integração HTTP pela origem Next: inicie `node tests/preview-server.js --ephemeral` em `backend`. Em outro terminal, inicie o Next com `API_BASE_URL=http://127.0.0.1:8002`, porta 3001; execute `node tests/proxy-smoke.mjs --ephemeral` em `frontend`.
- O smoke recusa qualquer API sem o cabeçalho exclusivo `X-Agenda-QA: ephemeral`. O servidor de QA cria dados de exemplo **somente em memória**, sem ler `DATABASE_URL`, SMTP ou dados reais. Encerre ambos os processos de QA ao terminar. Reinicie o frontend com o backend habitual para uso normal.
- As contas em `preview-server.js` são exclusivamente de teste e não existem no banco real.

## Implantação preparada

Arquivos: `compose.production.yml`, `frontend/Dockerfile`, `backend/Dockerfile` e `deploy/Caddyfile`.

1. No servidor escolhido, crie `.env.production` a partir do `.env.example` da raiz. Defina `DOMAIN`, senha PostgreSQL aleatória própria (hex facilita sua inclusão na URL), SMTP e, se utilizado, o Client ID Google.
2. A configuração usa volumes novos, separados do compose local: banco, uploads e certificados. **Não reutilize nomes de volumes para importar dados automaticamente.** Migração do banco atual exige backup e ensaio de restauração em ambiente isolado.
3. Revise e substitua os textos de desenvolvimento em `/termos` e `/privacidade`, identificando o responsável e os canais de atendimento antes de abrir cadastros reais.
4. Após autorização para publicar, os comandos previstos são `docker compose --env-file .env.production -f compose.production.yml build` e `docker compose --env-file .env.production -f compose.production.yml up -d`. Não foram executados nesta sessão.
5. O Caddy atende HTTP/HTTPS, redireciona para HTTPS e emite certificados para o domínio com DNS configurado. Somente **80 e 443** são publicados; banco, backend e frontend permanecem internos.
6. O serviço de migração termina antes de o backend iniciar. Backend e frontend têm healthchecks. `TRUST_PROXY=2` corresponde ao caminho Caddy → Next → Express; reavalie esse valor se alterar a topologia.
7. A imagem Next usa saída `standalone`. Rewrites e `NEXT_PUBLIC_GOOGLE_CLIENT_ID` são definidos na construção: alterar o endereço interno da API ou o Client ID público exige reconstrução da imagem.

Não foi contratado servidor, registrado domínio ou publicado serviço. SMTP, Google, certificados reais e restauração da configuração de produção precisam de validação no ambiente escolhido.

## E-mail e Google

- E-mail: configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_USER`, `SMTP_PASSWORD` no servidor. Sem SMTP, mensagens ficam na outbox local e não chegam à caixa postal. Não exponha a outbox nem os tokens em endpoints públicos.
- `FRONTEND_URL` deve ser a origem HTTPS do frontend para confirmação, redefinição e confirmação de vínculo Google.
- Google: use o mesmo Client ID no backend (`GOOGLE_CLIENT_ID`) e na construção do frontend (`NEXT_PUBLIC_GOOGLE_CLIENT_ID`). Autorize no provedor as origens exatas de desenvolvimento e produção. A interface usa Google Identity Services; não há segredo OAuth no navegador. O backend mantém verificação de assinatura e confirmação por e-mail quando uma conta existente precisa ser vinculada.
- Cadastro público não permite escolher papéis. O primeiro administrador continua sendo criado pelo procedimento de `backend/docs/ADMIN_SETUP.md`.

## Backups, restauração e atualizações

- `node deploy/backup.mjs` gera um dump custom do PostgreSQL do compose de produção em `backups/`, com acesso restrito no sistema operacional quando suportado. O diretório é ignorado pelo Git. O script não imprime as variáveis de ambiente.
- Execute uma rotina diária no agendador do servidor e copie os dumps de forma cifrada para armazenamento externo. Inclua também o volume de uploads; dump do banco não contém os arquivos físicos.
- Teste a restauração em **outro banco** com `pg_restore --exit-on-error --no-owner`. Compare contagens, constraints e arquivos antes de adotar o backup para recuperação. Procedimento e validação PostgreSQL anterior: `backend/docs/BACKUP_MIGRATION.md`.
- Antes de atualizar: backup e revisão das migrações. Migrações não têm rollback automático; se uma versão falhar, restaure em banco separado e só faça a troca após validar. Não execute `down -v` no ambiente com dados.

## Logs e acompanhamento

- Consulte os logs de `backend`, `frontend` e `proxy`; erros de API incluem `requestId`, exibido na interface para correlação. O logger do backend remove campos sensíveis.
- Monitore `/api/ready`, falhas de jobs/outbox, erros HTTP 5xx, espaço em disco, validade dos backups e healthchecks. Nunca registre corpos de login, cookies ou URLs completas de confirmação/redefinição.
- A configuração atual mantém rate limiting por instância. Para múltiplas réplicas, implemente armazenamento compartilhado do limitador antes de escalar; os bloqueios de login já são persistidos no PostgreSQL.
- Limitações herdadas e revisão de segurança: `backend/docs/SECURITY_REVIEW.md`. Esta preparação não substitui teste de implantação, verificação de recuperação e revisão de segurança no ambiente real.
