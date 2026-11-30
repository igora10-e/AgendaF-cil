# Contratação por orçamento

Respostas v1: `{ data }` / `{ data, meta }`; erros `{ error: { code, message, details, requestId } }`. Autenticação por cookie (com `X-CSRF-Token`) ou Bearer. Operações com `Idempotency-Key`: criar solicitação, enviar proposta, aceitar proposta.

## Fluxo
1. **Cliente** `POST /api/v1/requests` (201) — `title`, `description`, `categoryId`, `city`, `state` (UF), `region?`, `modality` (`presential|remote|home`), `desiredDate?` (AAAA-MM-DD, não passado), `budgetMinCents?`, `budgetMaxCents?`, `attachmentFileIds?` (arquivos próprios, `purpose=request_attachment`), `expiresInDays` (1–90, padrão 30). Até 50 prestadores compatíveis (serviço ativo na categoria + área/cidade, ou modalidade remota) são notificados.
2. **Prestador** `GET /api/v1/opportunities?providerId=` e `GET /api/v1/opportunities/:id?providerId=` exigem vínculo ativo com o perfil e permissão `requests`. Só retornam solicitações abertas, não expiradas e compatíveis. Ambos incluem o nome cadastrado do solicitante em `customerName` e a localização da solicitação em `city` e `state`. O detalhe inclui `customerPhotoUrl` quando o solicitante tem foto de perfil, ou `null` caso contrário. A rota da foto exige o mesmo acesso do detalhe. CPF, telefone, e-mail e endereço residencial da conta ficam fora dessas respostas.
3. **Prestador** `POST /api/v1/requests/:id/proposals` (201, permissão `proposals`): `providerId`, `priceCents`, `executionDays`, `conditions?`, `validUntil?` (padrão +7 dias, máx. 90). Uma proposta ativa por prestador (`PROPOSAL_EXISTS`). Edição: `PATCH /api/v1/proposals/:id` (apenas `sent`, grava histórico). Retirar: `POST /api/v1/proposals/:id/withdraw`. Lista do prestador: `GET /api/v1/proposals?providerId=`.
4. **Cliente** compara `GET /api/v1/requests/:id/proposals` (ordenadas por preço, com reputação do prestador) e `POST /api/v1/proposals/:id/accept` ou `/reject`.
   Aceite é atômico: demais propostas viram `rejected`, solicitação `awarded`, contrato criado. Aceites simultâneos: um sucesso, o outro `409 REQUEST_CLOSED`.
5. **Contrato** `GET /api/v1/contracts`, `GET /api/v1/contracts/:id`; prestador `POST .../start` e `POST .../complete`; qualquer parte `POST .../cancel` com `{ reason }`.
   Decisão: **o prestador conclui**; o cliente contesta via `POST /api/v1/reports` (`targetType: "request"`). Ao concluir: lançamento financeiro pendente, `completed_count` atualizado, cliente notificado e liberado para avaliar (`POST /api/v1/reviews`).
6. Histórico: `GET /api/v1/history/{request|proposal|contract}/:id` (participantes).

## Status e transições
- Solicitação: `open → awarded | cancelled | expired`; `awarded → in_progress | cancelled`; `in_progress → completed | cancelled`.
- Proposta: `sent → accepted | rejected | withdrawn | expired`.
- Contrato: `awarded → in_progress | cancelled`; `in_progress → completed | cancelled`.
- `POST /requests/:id/cancel` só vale para `open`; após o aceite cancele o contrato.

## Erros
`INVALID_TRANSITION`(409), `REQUEST_CLOSED`(409), `REQUEST_EXPIRED`, `PROPOSAL_EXPIRED`, `PROPOSAL_EXISTS`(409), `NOT_ELIGIBLE`(403), `SELF_DEALING`(403), `PROVIDER_INACTIVE`(403), `INVALID_CATEGORY`/`INVALID_ATTACHMENT`/`INVALID_DATE`/`INVALID_VALIDITY`(422), `NOT_FOUND`(404; também para recursos de terceiros).
Um job (`marketplace-expiration`, 5 min) expira solicitações e propostas vencidas.
