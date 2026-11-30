# Integração do Frontend — AgendaFácil API

> **Arquivo gerado** por `npm run docs` (não edite à mão). Especificação completa: `docs/openapi.json` · Swagger (somente fora de produção): `GET /api/docs` · Postman: `docs/postman/AgendaFacil.postman_collection.json`.
> Total: **174 endpoints**.

## 1. Básico

- **URL base:** `http://127.0.0.1:8000` em desenvolvimento (em produção, o valor de `PUBLIC_URL`). Todas as rotas começam com `/api`. A API nova é `/api/v1`; as rotas sem `/v1` são **legadas** (compatíveis com o front antigo, erro no formato `{ "detail": ... }`).
- **Cabeçalhos:** `Content-Type: application/json`; `Accept: application/json`; opcional `X-Request-Id` (devolvido em toda resposta e nos erros — informe ao suporte).
- **Saúde:** `GET /api/health` (liveness) e `GET /api/ready` (banco + migrações).
- **Datas:** ISO 8601 com fuso (`2026-10-05T13:00:00-03:00`). Horário de negócio: America/Sao_Paulo. **Dinheiro: inteiros em centavos** (`priceCents: 15000` = R$ 150,00) nos endpoints v1.

## 2. Autenticação, cookies, CSRF e CORS

**Web (cookie):** `POST /api/v1/auth/login` define dois cookies: `agenda_session` (HttpOnly, SameSite conforme `COOKIE_SAMESITE`, Secure em produção) e `agenda_csrf` (legível por JS). O corpo traz também `csrfToken`.
- Envie `fetch(url, { credentials: 'include' })` em **todas** as chamadas.
- Em requisições que alteram dados (POST/PUT/PATCH/DELETE) em `/api/v1`, envie o cabeçalho `X-CSRF-Token` com o valor do cookie `agenda_csrf` (ou do `csrfToken`). Ausente/diferente → 403 `CSRF_INVALID`. `GET /api/v1/auth/csrf` gera um novo token.
- O backend também rejeita `Origin`/`Referer` fora da lista `CORS_ORIGINS` (403 `ORIGIN_NOT_ALLOWED`).
- **CORS:** só origens explícitas em `CORS_ORIGINS` (padrão em dev: localhost:5173, 3000, 8000). Cabeçalhos aceitos: `Content-Type, Authorization, Idempotency-Key, X-CSRF-Token, X-Request-Id`. Se o front ficar em outro domínio, use `COOKIE_SAMESITE=none` (HTTPS obrigatório).

**Mobile (Android/iOS):** envie `{"clientType":"mobile"}` no login (ou no `/auth/google`); a resposta inclui `token`. Use `Authorization: Bearer <token>` (sem cookies e **sem CSRF**). Guarde o token no Keychain/Keystore. `POST /auth/logout` revoga o token; `GET /auth/sessions` lista dispositivos.

**Sessão expirada/revogada:** 401 `UNAUTHENTICATED`. A sessão dura `SESSION_TTL_DAYS` (padrão 7). Alterar/redefinir senha revoga sessões.

## 3. Convenções de resposta

- **Sucesso (v1):** `{ "data": <objeto|lista> }`. **Listas:** `{ "data": [...], "meta": { "page": 1, "pageSize": 20, "total": 134, "totalPages": 7 } }`. Sem corpo: 204.
- **Erro (v1):**
```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Dados inválidos.", "details": [ { "field": "body.email", "message": "Informe um e-mail válido." } ], "requestId": "…" } }
```
  Use `code` (estável) para lógica e `message` (pt-BR) para exibição. Status: 400 requisição inválida · 401 não autenticado · 403 sem permissão · 404 inexistente (ou de outro usuário) · 409 conflito/estado inválido · 413 corpo grande · 422 validação · 429 limite (cabeçalho `Retry-After`) · 503 serviço externo indisponível.
- **Paginação:** `?page=1&pageSize=20` (máx. 100). **Filtros e ordenação** são parâmetros de consulta documentados em cada endpoint.
- **Idempotência:** endpoints marcados aceitam `Idempotency-Key` (8–128 caracteres, ex.: UUID). Repetir a mesma chave + mesmo corpo devolve a resposta original (cabeçalho `Idempotent-Replayed: true`); mesma chave com corpo diferente → 422. Gere uma chave por intenção do usuário (clique) e reaproveite em reenvios.
- **Segurança de objetos:** recursos de terceiros respondem 404 (não 403) para não revelar existência.

## 4. Fluxos

## Fluxo: autenticação e conta

### 4.1 Cadastro e verificação de e-mail
1. `POST /api/v1/auth/register` com `{ name, email, phone, password, acceptTerms: true }` → **202** sempre (não revela se o e-mail já existe; se já existir, o dono recebe um aviso por e-mail).
2. O usuário recebe um e-mail com link `…/verificar-email/<token>` (válido 48 h, uso único). O front lê o token da URL e chama `POST /api/v1/auth/email/verify { token }`. Token inválido/usado/expirado → 400 `INVALID_TOKEN`. Reenvio: `POST /api/v1/auth/email/resend` (logado).
3. `POST /api/v1/auth/login { email, password }` → `{ data: { user, csrfToken, expiresAt } }` + cookies. `user.emailVerified` indica a verificação; `user.roles` os papéis (`client` para todos; `professional`, `company`, `admin` conforme o caso). **Um mesmo usuário atua como cliente e prestador** — não crie contas duplicadas.
4. Senha: 8 a 128 caracteres. Excesso de falhas (padrão 5 em 15 min) → 429 `ACCOUNT_LOCKED` + `Retry-After`; vale também para e-mails inexistentes (sem enumeração).

### 4.2 Sessões
- `GET /api/v1/auth/me` — usuário, papéis, perfis de prestador (`providers[]`) e provedores vinculados (`linkedProviders`).
- `GET /api/v1/auth/sessions` — dispositivos ativos (`current: true` na atual); `DELETE /api/v1/auth/sessions/:id` revoga uma; `POST /api/v1/auth/logout` encerra a atual; `POST /api/v1/auth/logout-all` revoga todas.
- Web: cookie + `X-CSRF-Token`. Mobile: `clientType: "mobile"` e `Authorization: Bearer`.

### 4.3 Recuperação e alteração de senha
1. `POST /api/v1/auth/password/forgot { email }` → 202 (resposta idêntica exista ou não a conta).
2. E-mail com link `…/redefinir/<token>` (30 min, uso único, armazenado só como hash). `POST /api/v1/auth/password/reset { token, password }` → todas as sessões são revogadas; faça login novamente.
3. Logado: `POST /api/v1/auth/password/change { currentPassword, newPassword }` — mantém só a sessão atual.

### 4.4 Login com Google
1. O front obtém o **ID token** pelo Google Identity Services (web) ou Google Sign-In (Android/iOS) usando o Client ID configurado no backend.
2. `POST /api/v1/auth/google { idToken, clientType?, acceptTerms? }`. O backend valida assinatura, emissor, destinatário e validade e identifica a conta pelo `sub` do Google.
   - Identidade já vinculada → login (200).
   - E-mail novo → cria a conta (exige `acceptTerms: true`, senão 422 `TERMS_REQUIRED`).
   - **E-mail já cadastrado sem vínculo** → **409 `ACCOUNT_LINK_REQUIRED`**: não há vínculo automático. Um e-mail é enviado ao dono com link `…/vincular-google/<token>` (30 min, uso único); o front chama `POST /api/v1/auth/google/link/confirm { token }` e depois repete o login Google.
   - Usuário já logado pode vincular direto: `POST /api/v1/auth/google/link { idToken }`.
3. Google não configurado no servidor → 503 `GOOGLE_NOT_CONFIGURED`. E-mail não verificado pelo Google → 422 `GOOGLE_EMAIL_UNVERIFIED`.

### 4.5 Desativação e exclusão
- `POST /api/v1/auth/deactivate { password? }` — desativa (reversível: um novo login reativa); perfis públicos ficam ocultos.
- Exclusão definitiva (LGPD): `POST /api/v1/me/privacy/deletion { password? }` → 202 com `scheduledFor` (carência `DELETION_GRACE_DAYS`); cancelável com `DELETE /api/v1/me/privacy/deletion` após novo login; após o prazo a conta é **anonimizada**. Exportação dos dados: `GET /api/v1/me/privacy/export`. Consentimentos: `GET/PUT/DELETE /api/v1/me/consents/:purpose` (`marketing_email`, `push_notifications`).

### 4.6 Administração (apenas papel `admin`)
Todos os endpoints `/api/v1/admin/*` exigem papel `admin` e a permissão indicada; usuários comuns recebem 403. Ações são auditadas (`GET /api/v1/admin/audit`). O primeiro administrador é criado pelo operador: `npm run admin:create -- --email ...`.

---

# Fluxo 2 — Contratação por agendamento (v1)

Rotas em `/api/v1`. Cliente autenticado (cookie + `X-CSRF-Token`, ou `Authorization: Bearer`).

1. **Descobrir** prestador e serviço no catálogo/busca (`docs/flows/catalog.md`): você obtém `providerId` e `serviceIds`.
2. **Horários**: `GET /booking/slots?providerId=1&day=2026-10-06&serviceIds=3,4[&agendaId=2]` (público)
   → `{ data: { providerId, agendaId, day, slots: ["2026-10-06T09:00:00-03:00", ...] } }`.
   Passo de 15 min; considera jornada, pausa, bloqueios/férias, outros agendamentos, antecedência ≥ 2h e até 90 dias.
   Em empresas, `agendaId` escolhe o profissional; omitido = agenda principal.
3. **Agendar**: `POST /appointments` (envie `Idempotency-Key`)
   `{ "providerId": 1, "serviceIds": [3], "startsAt": "2026-10-06T10:00:00-03:00", "notes": "", "agendaId": 2, "phone": "11999998888" }`
   (`agendaId` e `phone` opcionais; `phone` obrigatório se a conta não tem telefone)
   → 201 `{ data: { id, status: "confirmed" | "pending", startsAt, endsAt, services[], totalCents, ... } }`.
   `pending` quando o prestador exige aprovação. Erros: 409 `SLOT_UNAVAILABLE` (inclusive sob concorrência), 409 `OUTSIDE_SCHEDULE`,
   409 `CLIENT_CONTACT_CONFLICT`, 403 `SELF_BOOKING`, 422 (grade de 15 min, antecedência, horizonte).
4. **Prestador** (membro com permissão `appointments`): `GET /providers/:providerId/appointments?status=pending&from=2026-10-01&to=2026-10-31&page=1`;
   `POST /appointments/:id/confirm` ou `/decline {reason}`; manual: `POST /providers/:providerId/appointments {client:{name,email,phone}, serviceIds, startsAt, status}`.
5. **Atendimento**: `POST /appointments/:id/complete` (após o término) ou `/no-show` (após o início). `complete` cria lançamento financeiro `pending` e libera avaliação.
6. **Cancelar/reagendar**: `POST /appointments/:id/cancel {reason?}`, `POST /appointments/:id/reschedule {startsAt}`.
   Cliente: só até 3h antes (422 `CANCEL_WINDOW_CLOSED`). Prestador: a qualquer momento permitido pela transição.
7. **Empresa**: `POST /providers/:providerId/agendas {memberUserId, name}` (permissão `team`); `POST /appointments/:id/assign {agendaId}` (permissão `agenda`).
8. **Agenda**: `GET /agendas/:id`, `PUT /agendas/:id/schedule` (`days[0]`=segunda … `days[6]`=domingo; `{enabled,start,end,has_break,break_start,break_end}`);
   bloqueios `POST /agendas/:id/blocks {startsAt,endsAt,reason,kind: block|vacation|holiday}`, `POST /providers/:providerId/blocks` (todas as agendas), `DELETE /agendas/:id/blocks/:blockId`.
9. **Consultas**: `GET /appointments/mine` (cliente, paginado), `GET /appointments/:id`, `GET /appointments/:id/history`.

## Status
`pending → confirmed | cancelled`; `confirmed → completed | cancelled | absent`. Outras transições: 409 `INVALID_TRANSITION`.
`completed` só após `endsAt` e `absent` só após `startsAt` (422 `TOO_EARLY`).

## Garantias
Criação/reagendamento/atribuição travam a agenda (`SELECT … FOR UPDATE`) e a constraint `appointments_no_overlap` impede sobreposição no banco.
Terceiros recebem 404 (não revelam existência). Job de lembretes (5 min) envia e-mail 24h antes, uma vez por atendimento.

## Agendar um orçamento aceito

O marketplace web usa solicitação → proposta → aceite → contrato → agenda. `POST /appointments` aceita `contractId` opcional, obrigatório se houver serviço com `priceType: quote`. O contrato deve pertencer ao cliente autenticado e ao prestador selecionado e estar `awarded` ou `in_progress`.

- O agendamento recebe o valor negociado no contrato e retorna `contractId`; os serviços selecionados definem a duração e o horário.
- Há no máximo um agendamento não cancelado por contrato, protegido por índice único (`CONTRACT_ALREADY_SCHEDULED`, 409). Cancelar o horário permite marcar outro.
- O prestador conclui pela rota do **contrato**. Com horário vinculado, a conclusão exige atendimento confirmado e horário de término atingido; sincroniza o agendamento e registra histórico na mesma transação.
- Concluir diretamente o agendamento vinculado responde 409 `CONTRACT_COMPLETION_REQUIRED`. Receita, reputação e avaliação são contabilizadas somente pelo contrato.
- Cancelar o contrato cancela seu agendamento pendente/confirmado. Agendar serviço sob orçamento sem contrato responde 422 `QUOTE_REQUIRES_CONTRACT`.
- A migração `002_contract_appointments.sql` não altera dados anteriores. APIs legadas e agendamentos sem vínculo continuam disponíveis para compatibilidade.

---

## Catálogo: perfis, equipe, serviços, busca e favoritos

Todas as rotas abaixo ficam em `/api/v1`. Sucesso: `{ data }` (listas: `{ data, meta:{page,pageSize,total,totalPages} }`). Erro: `{ error:{code,message,details,requestId} }`. Escritas por cookie exigem `X-CSRF-Token`.

### 1. Tornar-se prestador
`POST /providers` (login obrigatório; aceita `Idempotency-Key`)
```json
{ "kind": "individual", "slug": "studio-marina", "displayName": "Studio Marina", "city": "Palmas", "state": "TO",
  "headline": "Cabelo e estética", "specialties": ["Corte", "Coloração"], "experienceYears": 8 }
```
Empresa: `kind: "company"` + `legalName` + `document` (CNPJ, com ou sem máscara; dígitos verificadores validados). `legalName/document` são proibidos em perfil individual.
Resposta 201 = perfil (visão do dono, com `memberRole: "owner"`). O usuário recebe o papel `professional` (individual) ou `company`. Um usuário tem **1** perfil individual e pode ter várias empresas. Erros: `SLUG_TAKEN` 409, `PROVIDER_EXISTS` 409, `VALIDATION_ERROR` 422.
`GET /providers/me` lista os perfis do usuário (com `memberRole` e `memberPermissions`).

### 2. Editar o perfil
`PATCH /providers/:id/profile` (dono ou gerente). Campos aceitos (todos opcionais, corpo estrito — qualquer outro campo gera 422): `displayName, headline, bio, category, categoryId, specialties[≤15], experienceYears, city, state(UF), publicPhone(10-11 dígitos), showPhone, contactLinks{website,instagram,facebook,linkedin,whatsapp}, availability(available|busy|unavailable), autoApprove, avatarFileId, coverFileId` e, só o dono de empresa, `legalName/document`.
`status`, `verified`, avaliações e `owner` **nunca** são editáveis. `avatarFileId/coverFileId` devem ser arquivos do próprio usuário com `purpose` `avatar`/`cover` (ver `uploads.md`).

### 3. Perfil público
`GET /providers/:slug` (sem login). Só prestadores ativos. Campos: `id, kind, slug, displayName, headline, bio, photoUrl, coverUrl, category, specialties, experienceYears, city, state, availability, verified, ratingAvg, ratingCount, completedCount, contactLinks, phone` (**phone só se `showPhone=true`**), `services[]` ativos, `areas[]`, `portfolio[]`. Nunca expõe documento, e-mail, endereço residencial, proprietário ou equipe.

### 4. Equipe (empresas)
- `GET /providers/:id/members` · `POST /providers/:id/members` `{ "email", "role": "staff|manager", "permissions": ["agenda","services"], "title" }`
- `PATCH /providers/:id/members/:userId` · `DELETE /providers/:id/members/:userId` (204)
Permissões de membro: `services, agenda, requests, proposals, team, finance, appointments`. Dono e gerente têm todas. Exige `team`. Só o dono cria/altera gerentes; o dono não pode ser alterado/removido. A pessoa precisa ter conta (`USER_NOT_FOUND` 404). Ao adicionar, é criada a agenda do membro (`agendaId`); ao remover, a agenda é desativada. Quem não é membro recebe **404** (isolamento entre empresas).

### 5. Áreas e portfólio
`GET|POST /providers/:id/areas` `{ city, state, region?, latitude?, longitude?, radiusKm? }` · `DELETE …/areas/:areaId`
`POST /providers/:id/portfolio` `{ title, description?, fileId }` (arquivo próprio `purpose=portfolio`) · `DELETE …/portfolio/:itemId`. Permissão `services`. Limite: 50 de cada.

### 6. Serviços
`GET /providers/:id/services?page=&pageSize=` (inclui inativos) · `POST` · `PUT …/services/:serviceId` (substitui) · `DELETE`.
```json
{ "name": "Corte", "description": "Corte masculino", "categoryId": 4, "priceType": "fixed", "priceCents": 5000,
  "durationMinutes": 30, "modalities": ["presential","home"], "active": true, "color": "sage", "imageFileIds": [] }
```
`priceType`: `fixed | from | hourly | quote` (`quote` dispensa `priceCents`; valores em **centavos**). `durationMinutes` múltiplo de 15 (15–1440). `categoryId` pode ser categoria ou subcategoria ativa. Excluir serviço com atendimentos → 409 `SERVICE_HAS_HISTORY` (inative com `active:false`).

### 7. Categorias
`GET /categories` → `[{ id, slug, name, description, subcategories:[…] }]` (somente ativas).

### 8. Busca
`GET /search/providers` (público, paginado). Parâmetros: `q`, `category` (slug; inclui subcategorias), `city`, `state`, `modality`, `minPriceCents`, `maxPriceCents`, `minRating`, `available=true`, `verified=true`, `sort=relevance|rating|price`, `page`, `pageSize(≤100)`.
Texto e cidade ignoram acentos/caixa. Categoria, modalidade e preço são avaliados sobre o **mesmo** serviço ativo. Só aparecem prestadores ativos com ao menos um serviço ativo. Cada item traz `minPriceCents` e `services[]`.
`GET /search/suggestions?q=` (≥2 caracteres) → `[{ type: category|provider|service, text, slug? }]`.
Preparado para busca geográfica: `service_areas` já guarda `latitude/longitude/radius_km` (sem API de mapas).

### 9. Favoritos
`GET /me/favorites` · `PUT /me/favorites/:providerId` · `DELETE /me/favorites/:providerId` (204). Ambos idempotentes.

### 10. Verificação
`POST /providers/:id/verification` `{ documentType: identity|cnh|cnpj|address_proof|certificate, fileId }` (somente o dono; arquivo `purpose=verification_document`) → `status: pending`. `cnh` representa a Carteira Nacional de Habilitação e segue a mesma análise administrativa dos demais documentos. `GET …/verification` → `{ verified, verifiedAt, requests[] }`. O selo `verified` só é concedido por aprovação administrativa.

---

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

---

# Financeiro do prestador

Todas as rotas: `/api/v1/providers/:id/finance/...`, membro com permissão `finance` (outros → 404/403). Valores em **centavos**. Sem gateway de pagamento: "recebido" é **declaração do prestador**, não confirmação de fonte autorizada.

- `GET .../summary?from&to` (AAAA-MM-DD, máx. 366 dias, padrão mês corrente): `revenueCents` (faturamento registrado), `receivedCents`, `pendingCents`, `pendingTotalCents`, `servicesDone`, `averageTicketCents`, `recurringClients`, `cancelledCount`, `absentCount`, `monthly[]`, `byService[]`, `comparison` (período anterior de mesmo tamanho, com `changePercent`).
- `GET .../entries?status&from&to&page&pageSize` — lançamentos (atendimentos concluídos e contratos concluídos são sincronizados automaticamente, sem duplicar).
- `POST .../entries` `{ description, amountCents }` (201, idempotente) — lançamento manual pendente.
- `POST .../entries/:entryId/receive` — pending → received (`INVALID_TRANSITION` 409 se não pendente).
- `GET .../export.csv?from&to` — CSV UTF-8; células iniciadas por `= + - @` recebem apóstrofo (anti CSV injection).

---

# API legada (`/api/...`) e equivalente v1

Mantida para o frontend atual: respostas cruas, erros `{ "detail": ... }`, valores em reais, datas ISO `-03:00`, cookies `agenda_session` (profissional)
e `agenda_client_session` (cliente), ambos `HttpOnly; SameSite=Strict`. Sem CSRF por token (a Origin é verificada). Login bloqueia após 5 falhas (429).
Novos clientes devem usar `/api/v1`.

| Legado | v1 |
|---|---|
| `POST /auth/register`, `/client/auth/register` | `POST /v1/auth/register` (+ criação de perfil no catálogo) |
| `POST /auth/login`, `/client/auth/login` | `POST /v1/auth/login` |
| `POST /auth/logout`, `/auth/recover`, `/auth/reset` | `/v1/auth/logout`, `/v1/auth/password/forgot`, `/v1/auth/password/reset` |
| `PUT /profile`, `/services` | catálogo v1 (`docs/flows/catalog.md`) |
| `PUT /schedule`, `/blocks` | `PUT /v1/agendas/:id/schedule`, `/v1/agendas/:id/blocks` |
| `GET/POST /appointments`, `PATCH /appointments/:id/status` | `/v1/providers/:id/appointments`, `/v1/appointments/:id/{confirm,decline,complete,no-show,cancel}` |
| `GET /clients`, `/reports` | módulo financeiro v1 |
| `GET /explore`, `/public/:slug` | busca/catálogo v1 |
| `GET /public/:slug/slots`, `POST /public/:slug/bookings` | `GET /v1/booking/slots`, `POST /v1/appointments` |
| `GET /reservations/:token`, `POST …/cancel`, `GET /history/:token` | links privados de convidado: só no legado (v1 exige conta) |

Diferenças deliberadas: bloqueio de login persistente por conta/IP; recuperação de senha revoga **todas** as sessões; e-mail igual entre profissional e
cliente é o mesmo usuário (o login do cliente aceita a senha dessa conta); `/auth/login` recusa usuários sem perfil profissional.

---

# Mensagens e notificações

## Conversas
- `POST /api/v1/conversations` `{ providerId, requestId | contractId | appointmentId }` (exatamente um vínculo). 201 ao criar, 200 se já existia. Exige vínculo legítimo (cliente dono + proposta/contrato/agendamento; ou membro do prestador com proposta/contrato/agendamento); caso contrário 404.
- `GET /api/v1/conversations` (paginado, com `lastMessage` e `unreadCount`), `GET /api/v1/conversations/:id` (`side: customer|provider`).
- `GET /api/v1/conversations/:id/messages?limit=50&before=<id>` — ordem cronológica; `meta: { hasMore, nextBefore }`.
- `POST /api/v1/conversations/:id/messages` `{ body ≤ 4000 }` (30/min por usuário). Prestador suspenso: `PROVIDER_SUSPENDED`.
- `POST /api/v1/conversations/:id/read` marca como lidas as mensagens do outro lado.
- Participantes: cliente + membros ativos do prestador. Terceiros recebem 404.

## Notificações internas
`GET /api/v1/notifications?unread=true`, `GET /api/v1/notifications/unread-count`, `POST /api/v1/notifications/:id/read`, `POST /api/v1/notifications/read-all`.
Tipos: `request.new`, `proposal.received|updated|accepted|rejected`, `request.cancelled|expired`, `contract.in_progress|completed|cancelled`, `review.received`, `message.new`.
E-mails vão pela outbox (sem envio dentro da transação); mensagens têm e-mail deduplicado por conversa/hora.

---

# Avaliações e denúncias

- `POST /api/v1/reviews` (201, permissão `review:create`, idempotente): `{ appointmentId | contractId (apenas um), rating 1–5, comment? }`.
  Elegível apenas ao cliente do atendimento `completed` / contrato `completed`. Erros: `REVIEW_NOT_ELIGIBLE`(403), `SELF_REVIEW`(403), `REVIEW_EXISTS`(409).
  Não existe edição nem campo de reputação: média e contagem são recalculadas no banco na mesma transação.
- `POST /api/v1/reviews/:id/reply` `{ reply }` — dono/gerente do prestador, uma vez (`ALREADY_REPLIED` 409).
- `GET /api/v1/providers/:id/reviews?rating&page&pageSize` — público; só avaliações `visible`; autor abreviado; `meta.summary = { average, count }`.
- `POST /api/v1/reports` (201): `{ targetType: review|provider|user|message|service|request, targetId, reason: spam|abuse|fraud|inappropriate|fake_review|other, details? }`.
  Uma denúncia aberta por denunciante e alvo (`REPORT_EXISTS`); alvo inexistente → 404; denúncia de mensagem só por participante. Moderação: módulo admin.

---

## Upload de arquivos

### Enviar
`POST /api/v1/files?purpose=<finalidade>` com o **corpo binário** do arquivo (não é multipart nem JSON).
- `Content-Type`: o tipo real (`image/png`, `image/jpeg`, `image/webp`; `application/pdf` somente para `verification_document` e `request_attachment`).
- `X-File-Name` (opcional): nome original, só para exibição futura; nunca usado em caminhos. Se tiver extensão, deve combinar com o conteúdo.
- `purpose`: `avatar | cover | portfolio | service_image | request_attachment | verification_document`.
- Login obrigatório; com cookie, envie `X-CSRF-Token`. Limite: `MAX_UPLOAD_MB` (padrão 5 MB) e 60 uploads/hora/usuário.

```js
await fetch('/api/v1/files?purpose=avatar', { method: 'POST', credentials: 'include',
  headers: { 'Content-Type': file.type, 'X-CSRF-Token': csrf, 'X-File-Name': file.name }, body: file });
```
Resposta 201: `{ data: { id, url: "/api/v1/files/<id>", mimeType, sizeBytes, purpose, visibility, createdAt } }`.
Use o `id` nos demais recursos (`avatarFileId`, `coverFileId`, `fileId` do portfólio, `imageFileIds` do serviço, anexos de solicitações, verificação).

Erros: 401 sem login · 413 `PAYLOAD_TOO_LARGE` · 415 `UNSUPPORTED_MEDIA_TYPE` (conteúdo não é PNG/JPEG/WebP/PDF permitido) · 415 `MIME_MISMATCH` (conteúdo ≠ Content-Type) · 422 `EXTENSION_MISMATCH` · 422 `EMPTY_FILE` · 429.

### Baixar
`GET /api/v1/files/:id`. Públicos (avatar, capa, portfólio, imagem de serviço): qualquer pessoa; cache público 1 h; `X-Content-Type-Options: nosniff`.
Privados (`verification_document`, `request_attachment`): dono; para anexos de solicitação, também o cliente da solicitação e prestadores; para documentos de verificação, administradores com a permissão `admin:verifications`. Qualquer outro recebe **404**. O nome no `Content-Disposition` é sempre gerado pelo servidor.

### Remover
`DELETE /api/v1/files/:id` (dono, 204). Remove vínculos (avatar, portfólio, imagens de serviço) e o arquivo. Documento vinculado a verificação → 409 `FILE_IN_USE`.

### Segurança implementada
Tipo detectado por *magic bytes*; nomes e diretórios derivados de UUID aleatório (`ab/cd/<uuid>.<ext>`), chave validada por regex e caminho conferido dentro da raiz; gravação com `wx` (nunca sobrescreve); arquivos fora do diretório servido (só saem pela API com `Content-Security-Policy: sandbox`); SVG/HTML/executáveis rejeitados.
Produção: a interface `put/get/delete/exists` (`src/utils/storage.js`) permite trocar o disco por armazenamento de objetos (S3/R2) injetando `ctx.storage` — as chaves já são compatíveis. Ainda **não há** varredura de antivírus nem reprocessamento de imagens (remoção de EXIF).

---

## 5. Status possíveis por entidade

| Tabela | Coluna | Valores |
|---|---|---|
| `users` | `status` | `active`, `suspended`, `deactivated`, `deleted` |
| `auth_tokens` | `purpose` | `password_reset`, `email_verify`, `google_link` |
| `files` | `visibility` | `public`, `private` |
| `providers` | `kind` | `individual`, `company` |
| `providers` | `status` | `active`, `suspended`, `hidden` |
| `provider_members` | `status` | `active`, `removed` |
| `agenda_blocks` | `kind` | `block`, `vacation`, `holiday` |
| `services` | `price_type` | `fixed`, `from`, `hourly`, `quote` |
| `service_requests` | `modality` | `presential`, `remote`, `home` |
| `service_requests` | `status` | `open`, `awarded`, `in_progress`, `completed`, `cancelled`, `expired` |
| `proposals` | `status` | `sent`, `accepted`, `rejected`, `withdrawn`, `expired` |
| `contracts` | `status` | `awarded`, `in_progress`, `completed`, `cancelled` |
| `appointments` | `status` | `pending`, `confirmed`, `completed`, `cancelled`, `absent` |
| `reviews` | `status` | `visible`, `hidden`, `removed` |
| `outbox` | `kind` | `email`, `push` |
| `outbox` | `status` | `queued`, `processing`, `sent`, `failed`, `dead`, `local` |
| `reports` | `target_type` | `review`, `provider`, `user`, `message`, `service`, `request` |
| `reports` | `reason` | `spam`, `abuse`, `fraud`, `inappropriate`, `fake_review`, `other` |
| `reports` | `status` | `open`, `reviewing`, `resolved`, `dismissed` |
| `verifications` | `document_type` | `identity`, `cnh`, `cnpj`, `address_proof`, `certificate` |
| `verifications` | `status` | `pending`, `approved`, `rejected` |
| `financial_entries` | `status` | `pending`, `received`, `cancelled` |
| `consents` | `purpose` | `terms`, `privacy_policy`, `marketing_email`, `push_notifications` |
| `data_requests` | `kind` | `export`, `deletion` |
| `data_requests` | `status` | `requested`, `completed`, `rejected`, `cancelled` |

## 6. Códigos de erro

| Código | Observação |
|---|---|
| `ACCOUNT_IDENTITY_MISMATCH` |  |
| `ACCOUNT_LINK_REQUIRED` | 409 — conta existente; confirme o vínculo pelo e-mail |
| `ACCOUNT_LOCKED` | 429 — login bloqueado temporariamente |
| `ACCOUNT_SUSPENDED` | 403 — conta suspensa |
| `AGENDA_EXISTS` |  |
| `ALREADY_MEMBER` |  |
| `ALREADY_REPLIED` |  |
| `BAD_REQUEST` |  |
| `BLOCK_CONFLICT` |  |
| `CANCEL_WINDOW_CLOSED` |  |
| `CANNOT_SUSPEND_ADMIN` |  |
| `CANNOT_SUSPEND_SELF` |  |
| `CATEGORY_IN_USE` | 409 — categoria possui vínculos |
| `CLIENT_CONTACT_CONFLICT` |  |
| `CONFLICT` |  |
| `CONTRACT_ALREADY_SCHEDULED` |  |
| `CONTRACT_COMPLETION_REQUIRED` |  |
| `CSRF_INVALID` | 403 — cabeçalho `X-CSRF-Token` ausente/diferente do cookie |
| `DELETION_ALREADY_REQUESTED` | 409 — exclusão já solicitada |
| `EMPTY_FILE` |  |
| `EXTENSION_MISMATCH` |  |
| `FILE_IN_USE` |  |
| `FORBIDDEN` | 403 — sem permissão |
| `GOOGLE_ALREADY_LINKED` |  |
| `GOOGLE_EMAIL_UNVERIFIED` |  |
| `GOOGLE_NOT_CONFIGURED` | 503 — `GOOGLE_CLIENT_ID` não configurado |
| `GOOGLE_UNAVAILABLE` |  |
| `IDEMPOTENCY_IN_PROGRESS` | 409 — requisição idêntica em processamento |
| `IDEMPOTENCY_KEY_REUSED` | 422 — mesma chave com corpo diferente |
| `INTERNAL_ERROR` |  |
| `INVALID_ATTACHMENT` |  |
| `INVALID_CATEGORY` |  |
| `INVALID_CREDENTIALS` | 401 — e-mail ou senha incorretos |
| `INVALID_CURRENT_PASSWORD` |  |
| `INVALID_DATE` |  |
| `INVALID_FILE` |  |
| `INVALID_GOOGLE_TOKEN` | 401 — ID token do Google inválido |
| `INVALID_IDEMPOTENCY_KEY` |  |
| `INVALID_JSON` |  |
| `INVALID_PERIOD` |  |
| `INVALID_STATE` | 409 — transição de estado não permitida |
| `INVALID_TARGET` |  |
| `INVALID_TOKEN` | 400 — token de e-mail inválido, expirado ou já usado |
| `INVALID_TRANSITION` |  |
| `INVALID_VALIDITY` |  |
| `LAST_ADMIN` | 409 — não é possível remover o último administrador |
| `LIMIT_REACHED` |  |
| `MIME_MISMATCH` |  |
| `NOT_A_COMPANY` |  |
| `NOT_A_MEMBER` |  |
| `NOT_ELIGIBLE` |  |
| `NOT_FOUND` | 404 — não existe ou não pertence a você |
| `ORIGIN_NOT_ALLOWED` | 403 — origem fora de `CORS_ORIGINS` |
| `OUTSIDE_SCHEDULE` |  |
| `PAYLOAD_TOO_LARGE` |  |
| `PROPOSAL_EXISTS` |  |
| `PROPOSAL_EXPIRED` |  |
| `PROVIDER_EXISTS` |  |
| `PROVIDER_INACTIVE` |  |
| `PROVIDER_SUSPENDED` |  |
| `QUOTE_REQUIRES_CONTRACT` |  |
| `RATE_LIMITED` | 429 — respeite `Retry-After` |
| `REPORT_EXISTS` |  |
| `REQUEST_CLOSED` |  |
| `REQUEST_EXPIRED` |  |
| `REVIEW_EXISTS` |  |
| `REVIEW_NOT_ELIGIBLE` |  |
| `SCHEDULE_CONFLICT` |  |
| `SELF_BOOKING` |  |
| `SELF_DEALING` |  |
| `SELF_REVIEW` |  |
| `SERVICE_HAS_HISTORY` |  |
| `SLOT_UNAVAILABLE` |  |
| `SLUG_TAKEN` | 409 — link personalizado em uso |
| `TERMS_REQUIRED` |  |
| `TOO_EARLY` |  |
| `UNAUTHENTICATED` | 401 — sessão ausente/expirada |
| `UNSUPPORTED_MEDIA_TYPE` |  |
| `USER_NOT_FOUND` |  |
| `VALIDATION_ERROR` | 422 — veja `details[]` (campo + mensagem) |
| `VERIFICATION_PENDING` |  |

## 7. Índice de endpoints

| Método | Caminho | Grupo | Auth | Resumo |
|---|---|---|---|---|
| GET | `/api/health` | Sistema | public | Liveness: o processo está no ar |
| GET | `/api/v1/health` | Sistema | public | Liveness (v1) |
| GET | `/api/ready` | Sistema | public | Readiness: banco acessível e migrações aplicadas |
| GET | `/api/openapi.json` | Sistema | public | Especificação OpenAPI 3 |
| GET | `/api/docs` | Sistema | public | Swagger UI (somente fora de produção) |
| POST | `/api/v1/auth/register` | Autenticação | public | Cadastro de usuário |
| POST | `/api/v1/auth/login` | Autenticação | public | Login com e-mail e senha |
| POST | `/api/v1/auth/logout` | Autenticação | user | Encerra a sessão atual |
| POST | `/api/v1/auth/logout-all` | Autenticação | user | Revoga todas as sessões do usuário |
| GET | `/api/v1/auth/me` | Autenticação | user | Usuário autenticado, papéis e perfis de prestador |
| PATCH | `/api/v1/auth/me` | Autenticação | user | Atualiza nome e telefone |
| GET | `/api/v1/auth/csrf` | Autenticação | user | Gera novo token CSRF (cookie + corpo) |
| GET | `/api/v1/auth/sessions` | Autenticação | user | Lista sessões ativas |
| DELETE | `/api/v1/auth/sessions/{id}` | Autenticação | user | Revoga uma sessão própria |
| POST | `/api/v1/auth/password/forgot` | Autenticação | public | Solicita recuperação de senha |
| POST | `/api/v1/auth/password/reset` | Autenticação | public | Redefine a senha com o token do e-mail |
| POST | `/api/v1/auth/password/change` | Autenticação | user | Altera a senha (exige a atual) |
| POST | `/api/v1/auth/email/verify` | Autenticação | public | Confirma o e-mail com o token recebido |
| POST | `/api/v1/auth/email/resend` | Autenticação | user | Reenvia o e-mail de verificação |
| POST | `/api/v1/auth/google` | Autenticação | public | Login/cadastro com Google (ID token) |
| POST | `/api/v1/auth/google/link/confirm` | Autenticação | public | Confirma vinculação do Google via token do e-mail |
| POST | `/api/v1/auth/google/link` | Autenticação | user | Vincula Google à conta autenticada |
| POST | `/api/v1/auth/deactivate` | Autenticação | user | Desativa a conta (reversível ao entrar novamente) |
| POST | `/api/auth/register` | Legado | public | Cadastro de profissional (legado) |
| POST | `/api/auth/login` | Legado | public | Login de profissional (legado) |
| GET | `/api/auth/me` | Legado | user | Profissional autenticado (legado) |
| POST | `/api/auth/logout` | Legado | public | Encerra sessão do profissional (legado) |
| POST | `/api/auth/recover` | Legado | public | Recuperação de senha (legado) |
| POST | `/api/auth/reset` | Legado | public | Redefinição de senha (legado) |
| POST | `/api/client/auth/register` | Legado | public | Cadastro de cliente (legado) |
| POST | `/api/client/auth/login` | Legado | public | Login de cliente (legado; cookie agenda_client_session) |
| GET | `/api/client/auth/me` | Legado | public | Cliente autenticado (legado) |
| POST | `/api/client/auth/logout` | Legado | public | Encerra sessão do cliente (legado) |
| PUT | `/api/profile` | Legado | user | Atualiza perfil profissional (legado) |
| GET | `/api/services` | Legado | user | Lista serviços do profissional (legado) |
| POST | `/api/services` | Legado | user | Cria serviço (legado) |
| PUT | `/api/services/{id}` | Legado | user | Edita serviço (legado) |
| DELETE | `/api/services/{id}` | Legado | user | Remove serviço sem histórico (legado) |
| PUT | `/api/schedule` | Legado | user | Salva jornada semanal (legado) |
| GET | `/api/blocks` | Legado | user | Lista bloqueios futuros (legado) |
| POST | `/api/blocks` | Legado | user | Cria bloqueio de horário (legado) |
| DELETE | `/api/blocks/{id}` | Legado | user | Remove bloqueio (legado) |
| GET | `/api/appointments` | Legado | user | Lista agendamentos do profissional (legado) |
| POST | `/api/appointments` | Legado | user | Agendamento manual pelo profissional (legado) |
| PATCH | `/api/appointments/{id}/status` | Legado | user | Altera status do agendamento (legado) |
| GET | `/api/clients` | Legado | user | Clientes do profissional (legado) |
| GET | `/api/clients/{id}/history` | Legado | user | Histórico de um cliente (legado) |
| GET | `/api/reports` | Legado | user | Relatório de faturamento por período (legado) |
| GET | `/api/notifications` | Legado | user | Últimos e-mails da caixa de saída (legado) |
| GET | `/api/explore` | Legado | public | Busca pública de profissionais (legado) |
| GET | `/api/client/bookings` | Legado | public | Agendamentos do cliente autenticado (legado) |
| GET | `/api/public/{slug}` | Legado | public | Página pública do profissional (legado) |
| GET | `/api/public/{slug}/slots` | Legado | public | Horários disponíveis (legado) |
| POST | `/api/public/{slug}/bookings` | Legado | public | Agendamento público (legado) |
| GET | `/api/reservations/{token}` | Legado | public | Consulta reserva por link privado (legado) |
| POST | `/api/reservations/{token}/cancel` | Legado | public | Cancela reserva por link privado (legado) |
| GET | `/api/history/{token}` | Legado | public | Histórico do convidado por link privado (legado) |
| GET | `/api/v1/booking/slots` | Agendamentos | public | Horários disponíveis de um prestador/agenda para um ou mais serviços |
| POST | `/api/v1/appointments` | Agendamentos | user (booking:create) | Agenda um atendimento (cliente autenticado) |
| GET | `/api/v1/appointments/mine` | Agendamentos | user | Meus agendamentos como cliente (paginado) |
| GET | `/api/v1/appointments/{id}` | Agendamentos | user | Detalhe do agendamento (cliente ou membro do prestador) |
| GET | `/api/v1/appointments/{id}/history` | Agendamentos | user | Histórico de status do agendamento |
| POST | `/api/v1/appointments/{id}/cancel` | Agendamentos | user | Cancela (cliente até 3h antes; prestador a qualquer momento) |
| POST | `/api/v1/appointments/{id}/reschedule` | Agendamentos | user | Reagenda mantendo serviços e duração |
| POST | `/api/v1/appointments/{id}/confirm` | Agendamentos | user | Confirma agendamento pendente (prestador) |
| POST | `/api/v1/appointments/{id}/decline` | Agendamentos | user | Recusa agendamento pendente (prestador) |
| POST | `/api/v1/appointments/{id}/complete` | Agendamentos | user | Marca atendimento como concluído (prestador, após o término) |
| POST | `/api/v1/appointments/{id}/no-show` | Agendamentos | user | Registra ausência do cliente (prestador, após o horário) |
| POST | `/api/v1/appointments/{id}/assign` | Agendamentos | user | Redistribui o atendimento para outra agenda/profissional da empresa |
| GET | `/api/v1/providers/{providerId}/appointments` | Agendamentos | user | Agendamentos do prestador (membro com permissão `appointments`) |
| POST | `/api/v1/providers/{providerId}/appointments` | Agendamentos | user | Agendamento manual pelo prestador |
| GET | `/api/v1/providers/{providerId}/agendas` | Agenda | user | Agendas do prestador (principal e por profissional) |
| POST | `/api/v1/providers/{providerId}/agendas` | Agenda | user | Cria agenda de um profissional da empresa (permissão `team`) |
| POST | `/api/v1/providers/{providerId}/blocks` | Agenda | user | Bloqueio/férias/feriado em TODAS as agendas do prestador |
| GET | `/api/v1/agendas/{id}` | Agenda | user | Agenda e horários de trabalho |
| PUT | `/api/v1/agendas/{id}/schedule` | Agenda | user | Define horários de trabalho e intervalos (7 dias, segunda=0) |
| GET | `/api/v1/agendas/{id}/blocks` | Agenda | user | Bloqueios futuros da agenda |
| POST | `/api/v1/agendas/{id}/blocks` | Agenda | user | Cria bloqueio/férias/feriado na agenda |
| DELETE | `/api/v1/agendas/{id}/blocks/{blockId}` | Agenda | user | Remove bloqueio |
| POST | `/api/v1/providers` | Prestadores | user | Cria perfil profissional (individual) ou empresarial |
| GET | `/api/v1/providers/me` | Prestadores | user | Perfis de prestador do usuário autenticado (com papel e permissões) |
| GET | `/api/v1/providers/{slug}` | Prestadores | public | Perfil público por slug |
| PATCH | `/api/v1/providers/{id}/profile` | Prestadores | user | Atualiza o perfil (proprietário/gerente) |
| GET | `/api/v1/providers/{id}/members` | Prestadores | user | Lista a equipe da empresa |
| POST | `/api/v1/providers/{id}/members` | Prestadores | user | Adiciona usuário existente (por e-mail) à equipe |
| PATCH | `/api/v1/providers/{id}/members/{userId}` | Prestadores | user | Altera papel/permissões de um membro |
| DELETE | `/api/v1/providers/{id}/members/{userId}` | Prestadores | user | Remove um membro da equipe |
| GET | `/api/v1/providers/{id}/areas` | Prestadores | user | Áreas de atendimento |
| POST | `/api/v1/providers/{id}/areas` | Prestadores | user | Adiciona área de atendimento |
| DELETE | `/api/v1/providers/{id}/areas/{areaId}` | Prestadores | user | Remove área de atendimento |
| POST | `/api/v1/providers/{id}/portfolio` | Prestadores | user | Publica item de portfólio (arquivo próprio, purpose=portfolio) |
| DELETE | `/api/v1/providers/{id}/portfolio/{itemId}` | Prestadores | user | Remove item de portfólio |
| GET | `/api/v1/providers/{id}/services` | Serviços | user | Lista serviços do prestador (inclui inativos) |
| POST | `/api/v1/providers/{id}/services` | Serviços | user | Cadastra serviço |
| PUT | `/api/v1/providers/{id}/services/{serviceId}` | Serviços | user | Atualiza serviço (substitui os campos) |
| DELETE | `/api/v1/providers/{id}/services/{serviceId}` | Serviços | user | Remove serviço sem histórico |
| GET | `/api/v1/categories` | Categorias | public | Árvore de categorias e subcategorias ativas |
| GET | `/api/v1/me/favorites` | Favoritos | user (favorite:manage) | Lista prestadores favoritos |
| PUT | `/api/v1/me/favorites/{providerId}` | Favoritos | user (favorite:manage) | Adiciona aos favoritos (idempotente) |
| DELETE | `/api/v1/me/favorites/{providerId}` | Favoritos | user (favorite:manage) | Remove dos favoritos (idempotente) |
| POST | `/api/v1/providers/{id}/verification` | Verificação | user | Solicita verificação com documento privado já enviado |
| GET | `/api/v1/providers/{id}/verification` | Verificação | user | Status de verificação e solicitações |
| GET | `/api/v1/search/providers` | Busca | public | Busca profissionais e empresas |
| GET | `/api/v1/search/suggestions` | Busca | public | Sugestões de pesquisa (categorias, prestadores e serviços) |
| POST | `/api/v1/files` | Arquivos | user | Envia um arquivo (corpo binário) |
| GET | `/api/v1/files/{id}` | Arquivos | optional | Baixa um arquivo |
| DELETE | `/api/v1/files/{id}` | Arquivos | user | Remove um arquivo próprio |
| GET | `/api/v1/admin/users` | Administração | user (admin:users) | Lista/busca usuários |
| GET | `/api/v1/admin/users/{id}` | Administração | user (admin:users) | Detalha um usuário |
| POST | `/api/v1/admin/users/{id}/suspend` | Administração | user (admin:users) | Suspende conta (revoga sessões) |
| POST | `/api/v1/admin/users/{id}/reactivate` | Administração | user (admin:users) | Reativa conta suspensa |
| PUT | `/api/v1/admin/users/{id}/roles/admin` | Administração | user (admin:users) | Concede o papel de administrador |
| DELETE | `/api/v1/admin/users/{id}/roles/admin` | Administração | user (admin:users) | Revoga o papel de administrador (nunca o último) |
| GET | `/api/v1/admin/providers` | Administração | user (admin:providers) | Lista profissionais e empresas |
| PATCH | `/api/v1/admin/providers/{id}/status` | Administração | user (admin:providers) | Oculta, suspende ou reativa um prestador |
| GET | `/api/v1/admin/categories` | Administração | user (admin:categories) | Lista categorias e subcategorias (inclui inativas) |
| POST | `/api/v1/admin/categories` | Administração | user (admin:categories) | Cria categoria ou subcategoria |
| PATCH | `/api/v1/admin/categories/{id}` | Administração | user (admin:categories) | Atualiza categoria (nome, slug, ordem, ativa) |
| DELETE | `/api/v1/admin/categories/{id}` | Administração | user (admin:categories) | Apaga categoria sem vínculos (409 se em uso) |
| GET | `/api/v1/admin/reviews` | Administração | user (admin:moderation) | Lista avaliações para moderação |
| POST | `/api/v1/admin/reviews/{id}/moderate` | Administração | user (admin:moderation) | Oculta, restaura ou remove avaliação (recalcula reputação) |
| GET | `/api/v1/admin/reports` | Administração | user (admin:reports) | Lista denúncias por status |
| POST | `/api/v1/admin/reports/{id}/claim` | Administração | user (admin:reports) | Assume a denúncia (open → reviewing) |
| POST | `/api/v1/admin/reports/{id}/resolve` | Administração | user (admin:reports) | Resolve ou descarta denúncia, com ação opcional sobre o alvo |
| GET | `/api/v1/admin/verifications` | Administração | user (admin:verifications) | Lista verificações de prestadores |
| POST | `/api/v1/admin/verifications/{id}/decision` | Administração | user (admin:verifications) | Aprova ou rejeita a verificação (selo só após aprovação) |
| GET | `/api/v1/admin/metrics` | Administração | user (admin:metrics) | Indicadores gerais da plataforma |
| GET | `/api/v1/admin/audit` | Administração | user (admin:audit) | Consulta registros de auditoria |
| GET | `/api/v1/me/privacy/export` | Privacidade (LGPD) | user | Exporta os dados pessoais do usuário (JSON) |
| GET | `/api/v1/me/consents` | Privacidade (LGPD) | user | Lista consentimentos registrados |
| PUT | `/api/v1/me/consents/{purpose}` | Privacidade (LGPD) | user | Concede consentimento (marketing_email | push_notifications) |
| DELETE | `/api/v1/me/consents/{purpose}` | Privacidade (LGPD) | user | Revoga consentimento |
| GET | `/api/v1/me/privacy/deletion` | Privacidade (LGPD) | user | Situação da solicitação de exclusão de conta |
| POST | `/api/v1/me/privacy/deletion` | Privacidade (LGPD) | user | Solicita exclusão da conta (carência, depois anonimização) |
| DELETE | `/api/v1/me/privacy/deletion` | Privacidade (LGPD) | user | Cancela a solicitação de exclusão em andamento |
| POST | `/api/v1/requests` | Solicitações de orçamento | user (request:create) | Cria solicitação de orçamento |
| GET | `/api/v1/requests` | Solicitações de orçamento | user | Lista as solicitações do cliente autenticado |
| GET | `/api/v1/requests/{id}` | Solicitações de orçamento | user | Detalhe de uma solicitação própria |
| POST | `/api/v1/requests/{id}/cancel` | Solicitações de orçamento | user | Cancela solicitação aberta (open → cancelled) |
| GET | `/api/v1/opportunities` | Solicitações de orçamento | user | Oportunidades para um prestador (solicitações abertas compatíveis) |
| GET | `/api/v1/opportunities/{id}` | Solicitações de orçamento | user | Detalhe de uma oportunidade |
| GET | `/api/v1/opportunities/{id}/requester-photo` | Solicitações de orçamento | user | Exibe a foto de perfil do solicitante |
| POST | `/api/v1/requests/{id}/proposals` | Propostas | user | Envia proposta comercial |
| GET | `/api/v1/requests/{id}/proposals` | Propostas | user | Cliente compara as propostas recebidas |
| GET | `/api/v1/proposals` | Propostas | user | Propostas enviadas por um prestador |
| PATCH | `/api/v1/proposals/{id}` | Propostas | user | Edita proposta enviada (grava histórico) |
| POST | `/api/v1/proposals/{id}/withdraw` | Propostas | user | Prestador retira proposta (sent → withdrawn) |
| POST | `/api/v1/proposals/{id}/accept` | Propostas | user | Cliente aceita a proposta e gera o contrato |
| POST | `/api/v1/proposals/{id}/reject` | Propostas | user | Cliente recusa a proposta |
| GET | `/api/v1/history/{entityType}/{id}` | Propostas | user | Histórico de status (request | proposal | contract) para os participantes |
| GET | `/api/v1/contracts` | Contratos | user | Contratos do usuário (como cliente ou como membro de prestador) |
| GET | `/api/v1/contracts/{id}` | Contratos | user | Detalhe do contrato (participantes) |
| POST | `/api/v1/contracts/{id}/start` | Contratos | user | Prestador inicia o atendimento (awarded → in_progress) |
| POST | `/api/v1/contracts/{id}/complete` | Contratos | user | Prestador conclui o serviço (in_progress → completed) |
| POST | `/api/v1/contracts/{id}/cancel` | Contratos | user | Cliente ou prestador cancela o contrato (com motivo) |
| POST | `/api/v1/reviews` | Avaliações | user (review:create) | Avalia um atendimento ou contrato concluído |
| POST | `/api/v1/reviews/{id}/reply` | Avaliações | user | Prestador (dono/gerente) responde uma avaliação, uma única vez |
| GET | `/api/v1/providers/{id}/reviews` | Avaliações | public | Avaliações públicas visíveis de um prestador |
| POST | `/api/v1/reports` | Denúncias | user | Denuncia avaliação, prestador, usuário, mensagem, serviço ou solicitação |
| POST | `/api/v1/conversations` | Mensagens | user | Abre (ou retorna) a conversa vinculada a solicitação, contrato ou agendamento |
| GET | `/api/v1/conversations` | Mensagens | user | Lista conversas do usuário com mensagens não lidas |
| GET | `/api/v1/conversations/{id}` | Mensagens | user | Detalhe da conversa (participantes) |
| GET | `/api/v1/conversations/{id}/messages` | Mensagens | user | Mensagens da conversa (cursor `before`, ordem cronológica) |
| POST | `/api/v1/conversations/{id}/messages` | Mensagens | user | Envia mensagem |
| POST | `/api/v1/conversations/{id}/read` | Mensagens | user | Marca como lidas as mensagens recebidas |
| GET | `/api/v1/notifications` | Notificações | user | Notificações internas do usuário |
| GET | `/api/v1/notifications/unread-count` | Notificações | user | Quantidade de notificações não lidas |
| POST | `/api/v1/notifications/read-all` | Notificações | user | Marca todas como lidas |
| POST | `/api/v1/notifications/{id}/read` | Notificações | user | Marca uma notificação como lida |
| GET | `/api/v1/providers/{id}/finance/summary` | Financeiro | user | Resumo financeiro do período com comparativo |
| GET | `/api/v1/providers/{id}/finance/entries` | Financeiro | user | Lançamentos financeiros (paginado) |
| POST | `/api/v1/providers/{id}/finance/entries` | Financeiro | user | Lançamento manual (pendente) |
| POST | `/api/v1/providers/{id}/finance/entries/{entryId}/receive` | Financeiro | user | Declara o lançamento como recebido |
| GET | `/api/v1/providers/{id}/finance/export.csv` | Financeiro | user | Exporta lançamentos do período em CSV |

## 8. Referência detalhada

### Sistema

#### `GET /api/health`
Liveness: o processo está no ar
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

#### `GET /api/v1/health`
Liveness (v1)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

#### `GET /api/ready`
Readiness: banco acessível e migrações aplicadas
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

#### `GET /api/openapi.json`
Especificação OpenAPI 3
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

#### `GET /api/docs`
Swagger UI (somente fora de produção)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

### Autenticação

#### `POST /api/v1/auth/register`
Cadastro de usuário

Resposta sempre 202 (não revela se o e-mail já existe). Envia e-mail de verificação.
- **Autenticação:** pública
- **Sucesso:** 202 · **Erros possíveis:** 400, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `name` | string | sim | tamanho 2–100 |
| `email` | string | sim | tamanho 0–254 |
| `phone` | string | sim |  |
| `password` | string | sim | tamanho 8–128 |
| `acceptTerms` | boolean | sim | valor fixo: `true` |

```json
{
  "name": "name de exemplo",
  "email": "ana@example.com",
  "phone": "11999998888",
  "password": "Senha@12345",
  "acceptTerms": true
}
```


**Exemplo de resposta**

```json
{
  "data": {
    "message": "Se os dados forem válidos, enviamos um e-mail para confirmar sua conta."
  }
}
```


#### `POST /api/v1/auth/login`
Login com e-mail e senha

Define cookies `agenda_session` (HttpOnly) e `agenda_csrf`. Com `clientType: "mobile"` o token também vem no corpo (use Authorization: Bearer).
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `email` | string | sim | tamanho 0–254 |
| `password` | string | sim | tamanho 1–128 |
| `clientType` | string | não | valores: `web`, `mobile`; padrão: `"web"` |

```json
{
  "email": "ana@example.com",
  "password": "Senha@12345"
}
```


**Exemplo de resposta**

```json
{
  "data": {
    "user": {
      "id": 1,
      "name": "Ana",
      "email": "ana@example.com",
      "roles": [
        "client"
      ]
    },
    "csrfToken": "...",
    "expiresAt": "2026-12-04T12:00:00.000Z"
  }
}
```


#### `POST /api/v1/auth/logout`
Encerra a sessão atual
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `POST /api/v1/auth/logout-all`
Revoga todas as sessões do usuário
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `GET /api/v1/auth/me`
Usuário autenticado, papéis e perfis de prestador
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `PATCH /api/v1/auth/me`
Atualiza nome e telefone
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `name` | string | não | tamanho 2–100 |
| `phone` | string | não |  |

```json
{}
```


#### `GET /api/v1/auth/csrf`
Gera novo token CSRF (cookie + corpo)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `GET /api/v1/auth/sessions`
Lista sessões ativas
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `DELETE /api/v1/auth/sessions/{id}`
Revoga uma sessão própria
- **Autenticação:** obrigatória
- **Sucesso:** 204 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `POST /api/v1/auth/password/forgot`
Solicita recuperação de senha

Sempre 202. Token enviado por e-mail: 30 min, uso único.
- **Autenticação:** pública
- **Sucesso:** 202 · **Erros possíveis:** 400, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `email` | string | sim | tamanho 0–254 |

```json
{
  "email": "ana@example.com"
}
```


#### `POST /api/v1/auth/password/reset`
Redefine a senha com o token do e-mail

Revoga todas as sessões do usuário.
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `token` | string | sim | tamanho 20–200 |
| `password` | string | sim | tamanho 8–128 |

```json
{
  "token": "TOKEN_RECEBIDO",
  "password": "Senha@12345"
}
```


#### `POST /api/v1/auth/password/change`
Altera a senha (exige a atual)

Revoga as demais sessões; a sessão atual é mantida.
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `currentPassword` | string | não | tamanho 0–128 |
| `newPassword` | string | sim | tamanho 8–128 |

```json
{
  "newPassword": "Senha@12345"
}
```


#### `POST /api/v1/auth/email/verify`
Confirma o e-mail com o token recebido
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `token` | string | sim | tamanho 20–200 |

```json
{
  "token": "TOKEN_RECEBIDO"
}
```


#### `POST /api/v1/auth/email/resend`
Reenvia o e-mail de verificação
- **Autenticação:** obrigatória
- **Sucesso:** 202 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `POST /api/v1/auth/google`
Login/cadastro com Google (ID token)

O backend valida assinatura, emissor, destinatário e validade. Se já existir conta com o mesmo e-mail sem vínculo, responde 409 `ACCOUNT_LINK_REQUIRED` e envia confirmação por e-mail. Para criar conta nova envie `acceptTerms: true`.
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `idToken` | string | sim | tamanho 20–8192 |
| `acceptTerms` | boolean | não |  |
| `clientType` | string | não | valores: `web`, `mobile`; padrão: `"web"` |

```json
{
  "idToken": "TOKEN_RECEBIDO"
}
```


#### `POST /api/v1/auth/google/link/confirm`
Confirma vinculação do Google via token do e-mail
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `token` | string | sim | tamanho 20–200 |

```json
{
  "token": "TOKEN_RECEBIDO"
}
```


#### `POST /api/v1/auth/google/link`
Vincula Google à conta autenticada
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `idToken` | string | sim | tamanho 20–8192 |

```json
{
  "idToken": "TOKEN_RECEBIDO"
}
```


#### `POST /api/v1/auth/deactivate`
Desativa a conta (reversível ao entrar novamente)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `password` | string | não | tamanho 0–128 |

```json
{}
```


### Legado

#### `POST /api/auth/register`
Cadastro de profissional (legado)
- **Autenticação:** pública
- **Sucesso:** 201 · **Erros possíveis:** 400, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `name` | string | sim |  |
| `email` | string | sim |  |
| `phone` | string | sim | Telefone brasileiro com DDD |
| `password` | string | sim | tamanho 8–72 |
| `business` | string | sim |  |
| `slug` | string | sim |  |

```json
{
  "name": "name de exemplo",
  "email": "ana@example.com",
  "phone": "11999998888",
  "password": "Senha@12345",
  "business": "business de exemplo",
  "slug": "meu-link"
}
```


#### `POST /api/auth/login`
Login de profissional (legado)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `email` | string | sim |  |
| `password` | string | sim |  |

```json
{
  "email": "ana@example.com",
  "password": "Senha@12345"
}
```


#### `GET /api/auth/me`
Profissional autenticado (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `POST /api/auth/logout`
Encerra sessão do profissional (legado)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

#### `POST /api/auth/recover`
Recuperação de senha (legado)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `email` | string | sim |  |

```json
{
  "email": "ana@example.com"
}
```


#### `POST /api/auth/reset`
Redefinição de senha (legado)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `token` | string | sim |  |
| `password` | string | sim | tamanho 8–72 |

```json
{
  "token": "TOKEN_RECEBIDO",
  "password": "Senha@12345"
}
```


#### `POST /api/client/auth/register`
Cadastro de cliente (legado)
- **Autenticação:** pública
- **Sucesso:** 201 · **Erros possíveis:** 400, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `name` | string | sim |  |
| `email` | string | sim |  |
| `phone` | string | sim | Telefone brasileiro com DDD |
| `password` | string | sim | tamanho 8–72 |

```json
{
  "name": "name de exemplo",
  "email": "ana@example.com",
  "phone": "11999998888",
  "password": "Senha@12345"
}
```


#### `POST /api/client/auth/login`
Login de cliente (legado; cookie agenda_client_session)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `email` | string | sim |  |
| `password` | string | sim |  |

```json
{
  "email": "ana@example.com",
  "password": "Senha@12345"
}
```


#### `GET /api/client/auth/me`
Cliente autenticado (legado)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

#### `POST /api/client/auth/logout`
Encerra sessão do cliente (legado)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

#### `PUT /api/profile`
Atualiza perfil profissional (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `name` | string | sim |  |
| `email` | string | sim |  |
| `phone` | string | sim | Telefone brasileiro com DDD |
| `business` | string | sim |  |
| `slug` | string | sim |  |
| `bio` | string | não |  |
| `photo` | string | não |  |
| `auto_approve` | boolean | não |  |
| `category` | string | não |  |
| `city` | string | não |  |

```json
{
  "name": "name de exemplo",
  "email": "ana@example.com",
  "phone": "11999998888",
  "business": "business de exemplo",
  "slug": "meu-link"
}
```


#### `GET /api/services`
Lista serviços do profissional (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `POST /api/services`
Cria serviço (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `name` | string | sim |  |
| `description` | string | sim |  |
| `duration` | integer | sim | -9007199254740991 a 9007199254740991; Minutos, múltiplo de 15 (15-480) |
| `price` | number | sim | Reais, até 2 casas |
| `active` | boolean | não |  |
| `color` | string | não | valores: `sage`, `peach`, `lavender`, `blue` |

```json
{
  "name": "name de exemplo",
  "description": "description de exemplo",
  "duration": -9007199254740991,
  "price": 1
}
```


#### `PUT /api/services/{id}`
Edita serviço (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `name` | string | sim |  |
| `description` | string | sim |  |
| `duration` | integer | sim | -9007199254740991 a 9007199254740991; Minutos, múltiplo de 15 (15-480) |
| `price` | number | sim | Reais, até 2 casas |
| `active` | boolean | não |  |
| `color` | string | não | valores: `sage`, `peach`, `lavender`, `blue` |

```json
{
  "name": "name de exemplo",
  "description": "description de exemplo",
  "duration": -9007199254740991,
  "price": 1
}
```


#### `DELETE /api/services/{id}`
Remove serviço sem histórico (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `PUT /api/schedule`
Salva jornada semanal (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `days` | object[] | sim | itens 7–7 |

```json
{
  "days": [
    {
      "enabled": true,
      "start": "start de exemplo",
      "end": "end de exemplo",
      "has_break": true,
      "break_start": "break_start de exemplo",
      "break_end": "break_end de exemplo"
    }
  ]
}
```


#### `GET /api/blocks`
Lista bloqueios futuros (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `POST /api/blocks`
Cria bloqueio de horário (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `start` | string | sim |  |
| `end` | string | sim |  |
| `reason` | string | sim |  |

```json
{
  "start": "start de exemplo",
  "end": "end de exemplo",
  "reason": "reason de exemplo"
}
```


#### `DELETE /api/blocks/{id}`
Remove bloqueio (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `GET /api/appointments`
Lista agendamentos do profissional (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `start` | query | não | string |
| `end` | query | não | string |


#### `POST /api/appointments`
Agendamento manual pelo profissional (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `name` | string | sim |  |
| `email` | string | sim |  |
| `phone` | string | sim | Telefone brasileiro com DDD |
| `service_ids` | integer[] | sim | itens 1–10 |
| `start` | string | sim | ISO 8601; sem fuso = America/Sao_Paulo |
| `notes` | string | não |  |

```json
{
  "name": "name de exemplo",
  "email": "ana@example.com",
  "phone": "11999998888",
  "service_ids": [
    -9007199254740991
  ],
  "start": "start de exemplo"
}
```


#### `PATCH /api/appointments/{id}/status`
Altera status do agendamento (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `status` | string | sim | valores: `confirmed`, `completed`, `cancelled`, `absent` |

```json
{
  "status": "confirmed"
}
```


#### `GET /api/clients`
Clientes do profissional (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `GET /api/clients/{id}/history`
Histórico de um cliente (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `GET /api/reports`
Relatório de faturamento por período (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `start` | query | sim | string |
| `end` | query | sim | string |


#### `GET /api/notifications`
Últimos e-mails da caixa de saída (legado)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `GET /api/explore`
Busca pública de profissionais (legado)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `q` | query | não | string |
| `category` | query | não | string |
| `city` | query | não | string |


#### `GET /api/client/bookings`
Agendamentos do cliente autenticado (legado)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

#### `GET /api/public/{slug}`
Página pública do profissional (legado)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `slug` | path | sim | string |


#### `GET /api/public/{slug}/slots`
Horários disponíveis (legado)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `slug` | path | sim | string |
| `day` | query | sim | string |
| `service_ids` | query | sim | string; IDs separados por vírgula |


#### `POST /api/public/{slug}/bookings`
Agendamento público (legado)
- **Autenticação:** pública
- **Sucesso:** 201 · **Erros possíveis:** 400, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `slug` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `name` | string | sim |  |
| `email` | string | sim |  |
| `phone` | string | sim | Telefone brasileiro com DDD |
| `service_ids` | integer[] | sim | itens 1–10 |
| `start` | string | sim | ISO 8601; sem fuso = America/Sao_Paulo |
| `notes` | string | não |  |

```json
{
  "name": "name de exemplo",
  "email": "ana@example.com",
  "phone": "11999998888",
  "service_ids": [
    -9007199254740991
  ],
  "start": "start de exemplo"
}
```


#### `GET /api/reservations/{token}`
Consulta reserva por link privado (legado)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `token` | path | sim | string |


#### `POST /api/reservations/{token}/cancel`
Cancela reserva por link privado (legado)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `token` | path | sim | string |


#### `GET /api/history/{token}`
Histórico do convidado por link privado (legado)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `token` | path | sim | string |


### Agendamentos

#### `GET /api/v1/booking/slots`
Horários disponíveis de um prestador/agenda para um ou mais serviços

Considera jornada, pausas, bloqueios, agendamentos, antecedência mínima de 2h e horizonte de 90 dias. Retorna instantes ISO (-03:00).
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `providerId` | query | sim | integer; 1 a 9007199254740991 |
| `agendaId` | query | não | integer; 1 a 9007199254740991; Agenda/profissional; padrão: agenda principal |
| `day` | query | sim | string; padrão `^\d{4}-\d{2}-\d{2}$` |
| `serviceIds` | query | sim | string; padrão `^\d+(,\d+){0,9}$`; IDs de serviço separados por vírgula |


**Exemplo de resposta**

```json
{
  "data": {
    "providerId": 1,
    "agendaId": 1,
    "day": "2026-10-06",
    "slots": [
      "2026-10-06T09:00:00-03:00"
    ]
  }
}
```


#### `POST /api/v1/appointments`
Agenda um atendimento (cliente autenticado)

Contato = dados da conta. Status inicial `confirmed` (aprovação automática) ou `pending`. Horário ocupado: 409 `SLOT_UNAVAILABLE`.
- **Autenticação:** obrigatória · permissão: `booking:create` · aceita `Idempotency-Key`
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `providerId` | integer | sim | 1 a 9007199254740991 |
| `contractId` | integer | não | 1 a 9007199254740991; Contrato de orçamento aceito do cliente e prestador; obrigatório para serviços sob orçamento |
| `agendaId` | integer | não | 1 a 9007199254740991 |
| `serviceIds` | integer[] | sim | itens 1–10 |
| `startsAt` | string | sim | formato date-time; padrão `^(?:(?:\d\d[2468][048]\|\d\d[13579][26]\|\d\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\d\|30)\|(?:02)-(?:0[1-9]\|1\d\|2[0-8])))T(?:(?:[01]\d\|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z\|([+-](?:[01]\d\|2[0-3]):[0-5]\d)))$`; Início (ISO 8601 com fuso), alinhado a 15 min |
| `notes` | string | não | tamanho 0–500; padrão: `""` |
| `phone` | string | não | Obrigatório se a conta não tem telefone |

```json
{
  "providerId": 1,
  "serviceIds": [
    1
  ],
  "startsAt": "2026-10-05T13:00:00-03:00"
}
```


#### `GET /api/v1/appointments/mine`
Meus agendamentos como cliente (paginado)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `status` | query | não | string; valores: `pending`, `confirmed`, `completed`, `cancelled`, `absent` |
| `from` | query | não | string; padrão `^\d{4}-\d{2}-\d{2}$` |
| `to` | query | não | string; padrão `^\d{4}-\d{2}-\d{2}$` |
| `agendaId` | query | não | integer; 1 a 9007199254740991 |


#### `GET /api/v1/appointments/{id}`
Detalhe do agendamento (cliente ou membro do prestador)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `GET /api/v1/appointments/{id}/history`
Histórico de status do agendamento
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `POST /api/v1/appointments/{id}/cancel`
Cancela (cliente até 3h antes; prestador a qualquer momento)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `reason` | string | não | tamanho 0–300; padrão: `""` |

```json
{}
```


#### `POST /api/v1/appointments/{id}/reschedule`
Reagenda mantendo serviços e duração

Cliente: até 3h antes. Reaplica regras de jornada e conflito na mesma transação.
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `startsAt` | string | sim | formato date-time; padrão `^(?:(?:\d\d[2468][048]\|\d\d[13579][26]\|\d\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\d\|30)\|(?:02)-(?:0[1-9]\|1\d\|2[0-8])))T(?:(?:[01]\d\|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z\|([+-](?:[01]\d\|2[0-3]):[0-5]\d)))$` |

```json
{
  "startsAt": "2026-10-05T13:00:00-03:00"
}
```


#### `POST /api/v1/appointments/{id}/confirm`
Confirma agendamento pendente (prestador)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `POST /api/v1/appointments/{id}/decline`
Recusa agendamento pendente (prestador)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `reason` | string | não | tamanho 0–300; padrão: `""` |

```json
{}
```


#### `POST /api/v1/appointments/{id}/complete`
Marca atendimento como concluído (prestador, após o término)

Gera lançamento financeiro pendente e libera avaliação.
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `POST /api/v1/appointments/{id}/no-show`
Registra ausência do cliente (prestador, após o horário)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `POST /api/v1/appointments/{id}/assign`
Redistribui o atendimento para outra agenda/profissional da empresa
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `agendaId` | integer | sim | 1 a 9007199254740991 |

```json
{
  "agendaId": 1
}
```


#### `GET /api/v1/providers/{providerId}/appointments`
Agendamentos do prestador (membro com permissão `appointments`)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `providerId` | path | sim | string |
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `status` | query | não | string; valores: `pending`, `confirmed`, `completed`, `cancelled`, `absent` |
| `from` | query | não | string; padrão `^\d{4}-\d{2}-\d{2}$` |
| `to` | query | não | string; padrão `^\d{4}-\d{2}-\d{2}$` |
| `agendaId` | query | não | integer; 1 a 9007199254740991 |


#### `POST /api/v1/providers/{providerId}/appointments`
Agendamento manual pelo prestador
- **Autenticação:** obrigatória · aceita `Idempotency-Key`
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `providerId` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `agendaId` | integer | não | 1 a 9007199254740991 |
| `client` | object | sim |  |
| `serviceIds` | integer[] | sim | itens 1–10 |
| `startsAt` | string | sim | formato date-time; padrão `^(?:(?:\d\d[2468][048]\|\d\d[13579][26]\|\d\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\d\|30)\|(?:02)-(?:0[1-9]\|1\d\|2[0-8])))T(?:(?:[01]\d\|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z\|([+-](?:[01]\d\|2[0-3]):[0-5]\d)))$` |
| `notes` | string | não | tamanho 0–500; padrão: `""` |
| `status` | string | não | valores: `pending`, `confirmed`; padrão: `"confirmed"` |

```json
{
  "client": {
    "name": "name de exemplo",
    "email": "ana@example.com",
    "phone": "11999998888"
  },
  "serviceIds": [
    1
  ],
  "startsAt": "2026-10-05T13:00:00-03:00"
}
```


### Agenda

#### `GET /api/v1/providers/{providerId}/agendas`
Agendas do prestador (principal e por profissional)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `providerId` | path | sim | string |


#### `POST /api/v1/providers/{providerId}/agendas`
Cria agenda de um profissional da empresa (permissão `team`)
- **Autenticação:** obrigatória
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `providerId` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `memberUserId` | integer | sim | 1 a 9007199254740991; Membro ativo da empresa dono desta agenda |
| `name` | string | sim | tamanho 2–100 |
| `schedule` | object | não |  |

```json
{
  "memberUserId": 1,
  "name": "name de exemplo"
}
```


#### `POST /api/v1/providers/{providerId}/blocks`
Bloqueio/férias/feriado em TODAS as agendas do prestador

Tudo ou nada: conflito com atendimento existente retorna 409.
- **Autenticação:** obrigatória
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `providerId` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `startsAt` | string | sim | formato date-time; padrão `^(?:(?:\d\d[2468][048]\|\d\d[13579][26]\|\d\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\d\|30)\|(?:02)-(?:0[1-9]\|1\d\|2[0-8])))T(?:(?:[01]\d\|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z\|([+-](?:[01]\d\|2[0-3]):[0-5]\d)))$` |
| `endsAt` | string | sim | formato date-time; padrão `^(?:(?:\d\d[2468][048]\|\d\d[13579][26]\|\d\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\d\|30)\|(?:02)-(?:0[1-9]\|1\d\|2[0-8])))T(?:(?:[01]\d\|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z\|([+-](?:[01]\d\|2[0-3]):[0-5]\d)))$` |
| `reason` | string | sim | tamanho 2–100 |
| `kind` | string | não | valores: `block`, `vacation`, `holiday`; padrão: `"block"` |

```json
{
  "startsAt": "2026-10-05T13:00:00-03:00",
  "endsAt": "2026-10-05T13:00:00-03:00",
  "reason": "reason de exemplo"
}
```


#### `GET /api/v1/agendas/{id}`
Agenda e horários de trabalho
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `PUT /api/v1/agendas/{id}/schedule`
Define horários de trabalho e intervalos (7 dias, segunda=0)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `days` | object[] | sim | itens 7–7 |

```json
{
  "days": [
    {
      "enabled": true,
      "start": "start de exemplo",
      "end": "end de exemplo",
      "has_break": true,
      "break_start": "break_start de exemplo",
      "break_end": "break_end de exemplo"
    }
  ]
}
```


#### `GET /api/v1/agendas/{id}/blocks`
Bloqueios futuros da agenda
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `POST /api/v1/agendas/{id}/blocks`
Cria bloqueio/férias/feriado na agenda
- **Autenticação:** obrigatória
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `startsAt` | string | sim | formato date-time; padrão `^(?:(?:\d\d[2468][048]\|\d\d[13579][26]\|\d\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\d\|30)\|(?:02)-(?:0[1-9]\|1\d\|2[0-8])))T(?:(?:[01]\d\|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z\|([+-](?:[01]\d\|2[0-3]):[0-5]\d)))$` |
| `endsAt` | string | sim | formato date-time; padrão `^(?:(?:\d\d[2468][048]\|\d\d[13579][26]\|\d\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\d\|30)\|(?:02)-(?:0[1-9]\|1\d\|2[0-8])))T(?:(?:[01]\d\|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z\|([+-](?:[01]\d\|2[0-3]):[0-5]\d)))$` |
| `reason` | string | sim | tamanho 2–100 |
| `kind` | string | não | valores: `block`, `vacation`, `holiday`; padrão: `"block"` |

```json
{
  "startsAt": "2026-10-05T13:00:00-03:00",
  "endsAt": "2026-10-05T13:00:00-03:00",
  "reason": "reason de exemplo"
}
```


#### `DELETE /api/v1/agendas/{id}/blocks/{blockId}`
Remove bloqueio
- **Autenticação:** obrigatória
- **Sucesso:** 204 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `blockId` | path | sim | string |


### Prestadores

#### `POST /api/v1/providers`
Cria perfil profissional (individual) ou empresarial

Um usuário pode ter 1 perfil individual e várias empresas. CNPJ validado (dígitos verificadores). Concede o papel professional/company.
- **Autenticação:** obrigatória · aceita `Idempotency-Key`
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `kind` | string | sim | valores: `individual`, `company` |
| `slug` | string | sim | tamanho 3–60; padrão `^[a-z0-9]+(?:-[a-z0-9]+)*$` |
| `legalName` | string | não | tamanho 2–150 |
| `document` | string | não |  |
| `displayName` | string | sim | tamanho 2–100 |
| `headline` | string | não | tamanho 0–160 |
| `bio` | string | não | tamanho 0–2000 |
| `category` | string | não | tamanho 2–80 |
| `categoryId` | integer | não | 1 a 9007199254740991 |
| `specialties` | string[] | não | itens 0–15 |
| `experienceYears` | integer | não | 0 a 80 |
| `city` | string | não | tamanho 0–100 |
| `state` | string | não | padrão `^[A-Z]{2}$` |
| `publicPhone` | string | não | padrão `^\d{10,11}$` |

```json
{
  "kind": "individual",
  "slug": "meu-link",
  "displayName": "displayName de exemplo"
}
```


#### `GET /api/v1/providers/me`
Perfis de prestador do usuário autenticado (com papel e permissões)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `GET /api/v1/providers/{slug}`
Perfil público por slug

Somente prestadores ativos. Sem documento, e-mail ou endereço; telefone apenas se autorizado (showPhone).
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `slug` | path | sim | string |


#### `PATCH /api/v1/providers/{id}/profile`
Atualiza o perfil (proprietário/gerente)

Campos de reputação, verificação, status e proprietário não são editáveis.
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `displayName` | string | não | tamanho 2–100 |
| `headline` | string | não | tamanho 0–160 |
| `bio` | string | não | tamanho 0–2000 |
| `category` | string | não | tamanho 2–80 |
| `categoryId` | integer | não | 1 a 9007199254740991 |
| `specialties` | string[] | não | itens 0–15 |
| `experienceYears` | integer | não | 0 a 80 |
| `city` | string | não | tamanho 0–100 |
| `state` | string | não | padrão `^[A-Z]{2}$` |
| `publicPhone` | string | não | padrão `^\d{10,11}$` |
| `legalName` | string | não | tamanho 2–150 |
| `document` | string | não |  |
| `showPhone` | boolean | não |  |
| `contactLinks` | object | não |  |
| `availability` | string | não | valores: `available`, `busy`, `unavailable` |
| `autoApprove` | boolean | não |  |
| `avatarFileId` | string \| null | não |  |
| `coverFileId` | string \| null | não |  |

```json
{}
```


#### `GET /api/v1/providers/{id}/members`
Lista a equipe da empresa
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `POST /api/v1/providers/{id}/members`
Adiciona usuário existente (por e-mail) à equipe

Permissão de membro `team`. Somente o proprietário cria gerentes. Cria a agenda do membro.
- **Autenticação:** obrigatória
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `email` | string | sim | tamanho 0–254 |
| `role` | string | não | valores: `manager`, `staff`; padrão: `"staff"` |
| `permissions` | string[] | não | padrão: `[]`; itens 0–7 |
| `title` | string | não | tamanho 0–80; padrão: `""` |

```json
{
  "email": "ana@example.com"
}
```


#### `PATCH /api/v1/providers/{id}/members/{userId}`
Altera papel/permissões de um membro
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `userId` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `role` | string | não | valores: `manager`, `staff` |
| `permissions` | string[] | não |  |
| `title` | string | não | tamanho 0–80 |

```json
{}
```


#### `DELETE /api/v1/providers/{id}/members/{userId}`
Remove um membro da equipe

O proprietário não pode ser removido.
- **Autenticação:** obrigatória
- **Sucesso:** 204 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `userId` | path | sim | string |


#### `GET /api/v1/providers/{id}/areas`
Áreas de atendimento
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `POST /api/v1/providers/{id}/areas`
Adiciona área de atendimento

Latitude/longitude/raio opcionais (preparação para busca geográfica sem API paga).
- **Autenticação:** obrigatória
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `city` | string | sim | tamanho 2–100 |
| `state` | string | sim | padrão `^[A-Z]{2}$` |
| `region` | string | não | tamanho 0–100; padrão: `""` |
| `latitude` | number | não | -90 a 90 |
| `longitude` | number | não | -180 a 180 |
| `radiusKm` | integer | não | 1 a 500 |

```json
{
  "city": "city de exemplo",
  "state": "TO"
}
```


#### `DELETE /api/v1/providers/{id}/areas/{areaId}`
Remove área de atendimento
- **Autenticação:** obrigatória
- **Sucesso:** 204 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `areaId` | path | sim | string |


#### `POST /api/v1/providers/{id}/portfolio`
Publica item de portfólio (arquivo próprio, purpose=portfolio)
- **Autenticação:** obrigatória
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `title` | string | sim | tamanho 2–100 |
| `description` | string | não | tamanho 0–1000; padrão: `""` |
| `fileId` | string | sim | formato uuid; padrão `^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}\|00000000-0000-0000-0000-000000000000\|ffffffff-ffff-ffff-ffff-ffffffffffff)$` |

```json
{
  "title": "title de exemplo",
  "fileId": "00000000-0000-4000-8000-000000000000"
}
```


#### `DELETE /api/v1/providers/{id}/portfolio/{itemId}`
Remove item de portfólio
- **Autenticação:** obrigatória
- **Sucesso:** 204 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `itemId` | path | sim | string |


### Serviços

#### `GET /api/v1/providers/{id}/services`
Lista serviços do prestador (inclui inativos)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |


#### `POST /api/v1/providers/{id}/services`
Cadastra serviço

Permissão de membro `services`. priceType: fixed|from|hourly|quote (quote dispensa priceCents). Valores em centavos.
- **Autenticação:** obrigatória
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `name` | string | sim | tamanho 2–100 |
| `description` | string | não | tamanho 0–1000; padrão: `""` |
| `categoryId` | integer | não | 1 a 9007199254740991 |
| `priceType` | string | não | valores: `fixed`, `from`, `hourly`, `quote`; padrão: `"fixed"` |
| `priceCents` | integer | não | 0 a 100000000 |
| `durationMinutes` | integer | sim | 15 a 1440 |
| `modalities` | string[] | não | padrão: `["presential"]`; itens 1–3 |
| `active` | boolean | não | padrão: `true` |
| `color` | string | não | valores: `sage`, `peach`, `lavender`, `blue`; padrão: `"sage"` |
| `imageFileIds` | string[] | não | padrão: `[]`; itens 0–8 |

```json
{
  "name": "name de exemplo",
  "durationMinutes": 15
}
```


#### `PUT /api/v1/providers/{id}/services/{serviceId}`
Atualiza serviço (substitui os campos)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `serviceId` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `name` | string | sim | tamanho 2–100 |
| `description` | string | não | tamanho 0–1000; padrão: `""` |
| `categoryId` | integer | não | 1 a 9007199254740991 |
| `priceType` | string | não | valores: `fixed`, `from`, `hourly`, `quote`; padrão: `"fixed"` |
| `priceCents` | integer | não | 0 a 100000000 |
| `durationMinutes` | integer | sim | 15 a 1440 |
| `modalities` | string[] | não | padrão: `["presential"]`; itens 1–3 |
| `active` | boolean | não | padrão: `true` |
| `color` | string | não | valores: `sage`, `peach`, `lavender`, `blue`; padrão: `"sage"` |
| `imageFileIds` | string[] | não | padrão: `[]`; itens 0–8 |

```json
{
  "name": "name de exemplo",
  "durationMinutes": 15
}
```


#### `DELETE /api/v1/providers/{id}/services/{serviceId}`
Remove serviço sem histórico

409 SERVICE_HAS_HISTORY se já houve atendimentos: inative em vez de apagar.
- **Autenticação:** obrigatória
- **Sucesso:** 204 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `serviceId` | path | sim | string |


### Categorias

#### `GET /api/v1/categories`
Árvore de categorias e subcategorias ativas
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

### Favoritos

#### `GET /api/v1/me/favorites`
Lista prestadores favoritos
- **Autenticação:** obrigatória · permissão: `favorite:manage`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |


#### `PUT /api/v1/me/favorites/{providerId}`
Adiciona aos favoritos (idempotente)
- **Autenticação:** obrigatória · permissão: `favorite:manage`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `providerId` | path | sim | string |


#### `DELETE /api/v1/me/favorites/{providerId}`
Remove dos favoritos (idempotente)
- **Autenticação:** obrigatória · permissão: `favorite:manage`
- **Sucesso:** 204 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `providerId` | path | sim | string |


### Verificação

#### `POST /api/v1/providers/{id}/verification`
Solicita verificação com documento privado já enviado

O selo só é concedido por aprovação administrativa.
- **Autenticação:** obrigatória
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `documentType` | string | sim | valores: `identity`, `cnh`, `cnpj`, `address_proof`, `certificate` |
| `fileId` | string | sim | formato uuid; padrão `^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}\|00000000-0000-0000-0000-000000000000\|ffffffff-ffff-ffff-ffff-ffffffffffff)$` |

```json
{
  "documentType": "identity",
  "fileId": "00000000-0000-4000-8000-000000000000"
}
```


#### `GET /api/v1/providers/{id}/verification`
Status de verificação e solicitações
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


### Busca

#### `GET /api/v1/search/providers`
Busca profissionais e empresas

Filtros combinados (mesmo serviço ativo satisfaz categoria/modalidade/preço). Ordenação: relevance|rating|price. Paginação obrigatória (pageSize ≤ 100).
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `q` | query | não | string; tamanho 0–100 |
| `category` | query | não | string; tamanho 0–80; Slug da categoria ou subcategoria (inclui filhas) |
| `city` | query | não | string; tamanho 0–100 |
| `state` | query | não | string; padrão `^[A-Z]{2}$` |
| `modality` | query | não | string; valores: `presential`, `remote`, `home` |
| `minPriceCents` | query | não | integer; 0 a 9007199254740991 |
| `maxPriceCents` | query | não | integer; 0 a 9007199254740991 |
| `minRating` | query | não | number; 1 a 5 |
| `available` | query | não | string; valores: `0`, `1`, `true`, `false`; Somente prestadores com disponibilidade "available" |
| `verified` | query | não | string; valores: `0`, `1`, `true`, `false`; Somente verificados |
| `sort` | query | não | string; valores: `relevance`, `rating`, `price`; padrão: `"relevance"` |


#### `GET /api/v1/search/suggestions`
Sugestões de pesquisa (categorias, prestadores e serviços)
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `q` | query | sim | string; tamanho 2–60 |


### Arquivos

#### `POST /api/v1/files`
Envia um arquivo (corpo binário)

Envie os bytes do arquivo com `Content-Type` real (image/png, image/jpeg, image/webp; application/pdf apenas para verification_document e request_attachment). Opcional: cabeçalho `X-File-Name`. O tipo real é verificado pelo conteúdo. Retorna id e url.
- **Autenticação:** obrigatória
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `purpose` | query | sim | string; valores: `avatar`, `cover`, `portfolio`, `request_attachment`, `service_image`, `verification_document`; Finalidade do arquivo |


**Corpo:** binário (image/png, image/jpeg, image/webp, application/pdf)


#### `GET /api/v1/files/{id}`
Baixa um arquivo

Públicos: qualquer um. Privados: somente dono, participante autorizado ou administrador com permissão de verificações.
- **Autenticação:** opcional (conteúdo varia se logado)
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `DELETE /api/v1/files/{id}`
Remove um arquivo próprio

409 FILE_IN_USE se vinculado a uma verificação.
- **Autenticação:** obrigatória
- **Sucesso:** 204 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


### Administração

#### `GET /api/v1/admin/users`
Lista/busca usuários
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:users`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `q` | query | não | string; tamanho 0–100 |
| `status` | query | não | string; valores: `active`, `suspended`, `deactivated`, `deleted` |
| `role` | query | não | string; valores: `client`, `professional`, `company`, `admin` |


#### `GET /api/v1/admin/users/{id}`
Detalha um usuário
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:users`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `POST /api/v1/admin/users/{id}/suspend`
Suspende conta (revoga sessões)

Não permite suspender a si mesmo nem outro administrador.
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:users`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `reason` | string | sim | tamanho 3–500 |

```json
{
  "reason": "reason de exemplo"
}
```


#### `POST /api/v1/admin/users/{id}/reactivate`
Reativa conta suspensa
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:users`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `PUT /api/v1/admin/users/{id}/roles/admin`
Concede o papel de administrador
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:users`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `DELETE /api/v1/admin/users/{id}/roles/admin`
Revoga o papel de administrador (nunca o último)
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:users`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `GET /api/v1/admin/providers`
Lista profissionais e empresas
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:providers`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `q` | query | não | string; tamanho 0–100 |
| `kind` | query | não | string; valores: `individual`, `company` |
| `status` | query | não | string; valores: `active`, `suspended`, `hidden` |


#### `PATCH /api/v1/admin/providers/{id}/status`
Oculta, suspende ou reativa um prestador
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:providers`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `status` | string | sim | valores: `active`, `suspended`, `hidden` |
| `reason` | string | não | tamanho 3–500 |

```json
{
  "status": "active"
}
```


#### `GET /api/v1/admin/categories`
Lista categorias e subcategorias (inclui inativas)
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:categories`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `POST /api/v1/admin/categories`
Cria categoria ou subcategoria
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:categories`
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `name` | string | sim | tamanho 2–80 |
| `slug` | string | sim | tamanho 3–60; padrão `^[a-z0-9]+(?:-[a-z0-9]+)*$` |
| `parentId` | integer \| null | não |  |
| `description` | string | não | tamanho 0–500; padrão: `""` |
| `active` | boolean | não | padrão: `true` |
| `sortOrder` | integer | não | 0 a 10000; padrão: `0` |

```json
{
  "name": "name de exemplo",
  "slug": "meu-link"
}
```


#### `PATCH /api/v1/admin/categories/{id}`
Atualiza categoria (nome, slug, ordem, ativa)
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:categories`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `name` | string | não | tamanho 2–80 |
| `slug` | string | não | tamanho 3–60; padrão `^[a-z0-9]+(?:-[a-z0-9]+)*$` |
| `parentId` | integer \| null | não |  |
| `description` | string | não | tamanho 0–500 |
| `active` | boolean | não |  |
| `sortOrder` | integer | não | 0 a 10000 |

```json
{}
```


#### `DELETE /api/v1/admin/categories/{id}`
Apaga categoria sem vínculos (409 se em uso)
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:categories`
- **Sucesso:** 204 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `GET /api/v1/admin/reviews`
Lista avaliações para moderação
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:moderation`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `status` | query | não | string; valores: `visible`, `hidden`, `removed` |
| `providerId` | query | não | integer; 1 a 9007199254740991 |


#### `POST /api/v1/admin/reviews/{id}/moderate`
Oculta, restaura ou remove avaliação (recalcula reputação)
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:moderation`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `action` | string | sim | valores: `hide`, `restore`, `remove` |
| `reason` | string | sim | tamanho 3–500 |

```json
{
  "action": "hide",
  "reason": "reason de exemplo"
}
```


#### `GET /api/v1/admin/reports`
Lista denúncias por status
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:reports`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `status` | query | não | string; valores: `open`, `reviewing`, `resolved`, `dismissed` |


#### `POST /api/v1/admin/reports/{id}/claim`
Assume a denúncia (open → reviewing)
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:reports`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `POST /api/v1/admin/reports/{id}/resolve`
Resolve ou descarta denúncia, com ação opcional sobre o alvo
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:reports`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `outcome` | string | sim | valores: `resolved`, `dismissed` |
| `resolution` | string | não | tamanho 0–1000; padrão: `""` |
| `targetAction` | string | não | valores: `none`, `hide_review`, `remove_review`, `suspend_provider`, `suspend_user`; padrão: `"none"` |

```json
{
  "outcome": "resolved"
}
```


#### `GET /api/v1/admin/verifications`
Lista verificações de prestadores
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:verifications`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `status` | query | não | string; valores: `pending`, `approved`, `rejected`; padrão: `"pending"` |


#### `POST /api/v1/admin/verifications/{id}/decision`
Aprova ou rejeita a verificação (selo só após aprovação)
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:verifications`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `decision` | string | sim | valores: `approve`, `reject` |
| `reason` | string | não | tamanho 0–500; padrão: `""` |

```json
{
  "decision": "approve"
}
```


#### `GET /api/v1/admin/metrics`
Indicadores gerais da plataforma
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:metrics`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `granularity` | query | não | string; valores: `day`, `month`; padrão: `"day"` |
| `from` | query | não | string; formato date-time; padrão `^(?:(?:\d\d[2468][048]\|\d\d[13579][26]\|\d\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\d\|30)\|(?:02)-(?:0[1-9]\|1\d\|2[0-8])))T(?:(?:[01]\d\|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z\|([+-](?:[01]\d\|2[0-3]):[0-5]\d)))$` |
| `to` | query | não | string; formato date-time; padrão `^(?:(?:\d\d[2468][048]\|\d\d[13579][26]\|\d\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\d\|30)\|(?:02)-(?:0[1-9]\|1\d\|2[0-8])))T(?:(?:[01]\d\|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z\|([+-](?:[01]\d\|2[0-3]):[0-5]\d)))$` |


#### `GET /api/v1/admin/audit`
Consulta registros de auditoria
- **Autenticação:** obrigatória · papéis: admin · permissão: `admin:audit`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `actorId` | query | não | integer; 1 a 9007199254740991 |
| `action` | query | não | string; tamanho 0–100 |
| `category` | query | não | string; valores: `security`, `admin`, `privacy`, `business` |
| `from` | query | não | string; formato date-time; padrão `^(?:(?:\d\d[2468][048]\|\d\d[13579][26]\|\d\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\d\|30)\|(?:02)-(?:0[1-9]\|1\d\|2[0-8])))T(?:(?:[01]\d\|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z\|([+-](?:[01]\d\|2[0-3]):[0-5]\d)))$` |
| `to` | query | não | string; formato date-time; padrão `^(?:(?:\d\d[2468][048]\|\d\d[13579][26]\|\d\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\d\|30)\|(?:02)-(?:0[1-9]\|1\d\|2[0-8])))T(?:(?:[01]\d\|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z\|([+-](?:[01]\d\|2[0-3]):[0-5]\d)))$` |


### Privacidade (LGPD)

#### `GET /api/v1/me/privacy/export`
Exporta os dados pessoais do usuário (JSON)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `GET /api/v1/me/consents`
Lista consentimentos registrados
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `PUT /api/v1/me/consents/{purpose}`
Concede consentimento (marketing_email | push_notifications)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `purpose` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `version` | string | não | tamanho 1–20; padrão: `"1"` |

```json
{}
```


#### `DELETE /api/v1/me/consents/{purpose}`
Revoga consentimento
- **Autenticação:** obrigatória
- **Sucesso:** 204 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `purpose` | path | sim | string |


#### `GET /api/v1/me/privacy/deletion`
Situação da solicitação de exclusão de conta
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `POST /api/v1/me/privacy/deletion`
Solicita exclusão da conta (carência, depois anonimização)

Desativa a conta e oculta perfis. Exige senha se a conta tiver senha. Cancelável durante a carência.
- **Autenticação:** obrigatória
- **Sucesso:** 202 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `password` | string | não | tamanho 0–128 |

```json
{}
```


#### `DELETE /api/v1/me/privacy/deletion`
Cancela a solicitação de exclusão em andamento
- **Autenticação:** obrigatória
- **Sucesso:** 204 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

### Solicitações de orçamento

#### `POST /api/v1/requests`
Cria solicitação de orçamento

Notifica até 50 prestadores compatíveis (categoria + região). Anexos: ids de arquivos do próprio cliente (purpose `request_attachment`).
- **Autenticação:** obrigatória · permissão: `request:create` · aceita `Idempotency-Key`
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `title` | string | sim | tamanho 5–120 |
| `description` | string | sim | tamanho 10–4000 |
| `categoryId` | integer | sim | 1 a 9007199254740991 |
| `city` | string | sim | tamanho 2–100 |
| `state` | string | sim | padrão `^[A-Z]{2}$` |
| `region` | string | não | tamanho 0–100; padrão: `""` |
| `modality` | string | não | valores: `presential`, `remote`, `home`; padrão: `"presential"` |
| `desiredDate` | string | não | padrão `^\d{4}-\d{2}-\d{2}$` |
| `budgetMinCents` | integer | não | 0 a 100000000 |
| `budgetMaxCents` | integer | não | 0 a 100000000 |
| `attachmentFileIds` | string[] | não | padrão: `[]`; itens 0–10 |
| `expiresInDays` | integer | não | 1 a 90; padrão: `30` |

```json
{
  "title": "title de exemplo",
  "description": "description de exemplo",
  "categoryId": 1,
  "city": "city de exemplo",
  "state": "TO"
}
```


#### `GET /api/v1/requests`
Lista as solicitações do cliente autenticado
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `status` | query | não | string; valores: `open`, `awarded`, `in_progress`, `completed`, `cancelled`, `expired` |


#### `GET /api/v1/requests/{id}`
Detalhe de uma solicitação própria
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `POST /api/v1/requests/{id}/cancel`
Cancela solicitação aberta (open → cancelled)

Propostas enviadas são recusadas. Para encerrar após aceite use o cancelamento do contrato.
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|


```json
{}
```


#### `GET /api/v1/opportunities`
Oportunidades para um prestador (solicitações abertas compatíveis)

Exige `providerId` de um perfil ativo do qual o usuário é membro com permissão `requests`. Inclui o nome cadastrado do solicitante em `customerName`. CPF, telefone, e-mail e endereço residencial cadastrados ficam fora da resposta.
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `providerId` | query | sim | integer; 1 a 9007199254740991 |
| `categoryId` | query | não | integer; 1 a 9007199254740991 |
| `city` | query | não | string; tamanho 0–100 |


#### `GET /api/v1/opportunities/{id}`
Detalhe de uma oportunidade

Aplica as regras de acesso da listagem. Inclui `customerName` e `customerPhotoUrl` (nulo quando não há foto de perfil cadastrada), além de `city` e `state` da solicitação.
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `providerId` | query | sim | integer; 1 a 9007199254740991 |


#### `GET /api/v1/opportunities/{id}/requester-photo`
Exibe a foto de perfil do solicitante

Retorna a imagem com as mesmas permissões do detalhe. Retorna 404 se a oportunidade ou a foto estiver indisponível para esse perfil.
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `providerId` | query | sim | integer; 1 a 9007199254740991 |


### Propostas

#### `POST /api/v1/requests/{id}/proposals`
Envia proposta comercial

Membro com permissão `proposals`. Uma proposta ativa por prestador. Validade padrão 7 dias.
- **Autenticação:** obrigatória · aceita `Idempotency-Key`
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `providerId` | integer | sim | 1 a 9007199254740991 |
| `priceCents` | integer | sim | 0 a 100000000 |
| `executionDays` | integer | sim | 1 a 730 |
| `conditions` | string | não | tamanho 0–2000; padrão: `""` |
| `validUntil` | string | não | formato date-time; padrão `^(?:(?:\d\d[2468][048]\|\d\d[13579][26]\|\d\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\d\|30)\|(?:02)-(?:0[1-9]\|1\d\|2[0-8])))T(?:(?:[01]\d\|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z\|([+-](?:[01]\d\|2[0-3]):[0-5]\d)))$` |

```json
{
  "providerId": 1,
  "priceCents": 0,
  "executionDays": 1
}
```


#### `GET /api/v1/requests/{id}/proposals`
Cliente compara as propostas recebidas
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `GET /api/v1/proposals`
Propostas enviadas por um prestador
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `providerId` | query | sim | integer; 1 a 9007199254740991 |
| `status` | query | não | string; valores: `sent`, `accepted`, `rejected`, `withdrawn`, `expired` |


#### `PATCH /api/v1/proposals/{id}`
Edita proposta enviada (grava histórico)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `priceCents` | integer | não | 0 a 100000000 |
| `executionDays` | integer | não | 1 a 730 |
| `conditions` | string | não | tamanho 0–2000 |
| `validUntil` | string | não | formato date-time; padrão `^(?:(?:\d\d[2468][048]\|\d\d[13579][26]\|\d\d0[48]\|[02468][048]00\|[13579][26]00)-02-29\|\d{4}-(?:(?:0[13578]\|1[02])-(?:0[1-9]\|[12]\d\|3[01])\|(?:0[469]\|11)-(?:0[1-9]\|[12]\d\|30)\|(?:02)-(?:0[1-9]\|1\d\|2[0-8])))T(?:(?:[01]\d\|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z\|([+-](?:[01]\d\|2[0-3]):[0-5]\d)))$` |

```json
{}
```


#### `POST /api/v1/proposals/{id}/withdraw`
Prestador retira proposta (sent → withdrawn)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|


```json
{}
```


#### `POST /api/v1/proposals/{id}/accept`
Cliente aceita a proposta e gera o contrato

Operação atômica: as demais propostas são recusadas e a solicitação passa a `awarded`. Aceites simultâneos resultam em um único sucesso (409 `REQUEST_CLOSED` para os demais).
- **Autenticação:** obrigatória · aceita `Idempotency-Key`
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|


```json
{}
```


#### `POST /api/v1/proposals/{id}/reject`
Cliente recusa a proposta
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|


```json
{}
```


#### `GET /api/v1/history/{entityType}/{id}`
Histórico de status (request | proposal | contract) para os participantes
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `entityType` | path | sim | string |
| `id` | path | sim | string |


### Contratos

#### `GET /api/v1/contracts`
Contratos do usuário (como cliente ou como membro de prestador)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `status` | query | não | string; valores: `awarded`, `in_progress`, `completed`, `cancelled` |


#### `GET /api/v1/contracts/{id}`
Detalhe do contrato (participantes)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `POST /api/v1/contracts/{id}/start`
Prestador inicia o atendimento (awarded → in_progress)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|


```json
{}
```


#### `POST /api/v1/contracts/{id}/complete`
Prestador conclui o serviço (in_progress → completed)

Gera lançamento financeiro pendente e libera a avaliação do cliente. O cliente pode contestar via `POST /v1/reports` (targetType `request`).
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|


```json
{}
```


#### `POST /api/v1/contracts/{id}/cancel`
Cliente ou prestador cancela o contrato (com motivo)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `reason` | string | sim | tamanho 3–500 |

```json
{
  "reason": "reason de exemplo"
}
```


### Avaliações

#### `POST /api/v1/reviews`
Avalia um atendimento ou contrato concluído

Somente o cliente do atendimento concluído; uma avaliação por atendimento.
- **Autenticação:** obrigatória · permissão: `review:create` · aceita `Idempotency-Key`
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `appointmentId` | integer | não | 1 a 9007199254740991 |
| `contractId` | integer | não | 1 a 9007199254740991 |
| `rating` | integer | sim | 1 a 5 |
| `comment` | string | não | tamanho 0–2000; padrão: `""` |

```json
{
  "rating": 1
}
```


#### `POST /api/v1/reviews/{id}/reply`
Prestador (dono/gerente) responde uma avaliação, uma única vez
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `reply` | string | sim | tamanho 2–2000 |

```json
{
  "reply": "reply de exemplo"
}
```


#### `GET /api/v1/providers/{id}/reviews`
Avaliações públicas visíveis de um prestador
- **Autenticação:** pública
- **Sucesso:** 200 · **Erros possíveis:** 400, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `rating` | query | não | integer; 1 a 5 |


### Denúncias

#### `POST /api/v1/reports`
Denuncia avaliação, prestador, usuário, mensagem, serviço ou solicitação
- **Autenticação:** obrigatória
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `targetType` | string | sim | valores: `review`, `provider`, `user`, `message`, `service`, `request` |
| `targetId` | integer | sim | 1 a 9007199254740991 |
| `reason` | string | sim | valores: `spam`, `abuse`, `fraud`, `inappropriate`, `fake_review`, `other` |
| `details` | string | não | tamanho 0–2000; padrão: `""` |

```json
{
  "targetType": "review",
  "targetId": 1,
  "reason": "spam"
}
```


### Mensagens

#### `POST /api/v1/conversations`
Abre (ou retorna) a conversa vinculada a solicitação, contrato ou agendamento

Só existe com vínculo legítimo entre o cliente e o prestador. Retorna 201 ao criar e 200 se já existia.
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `providerId` | integer | sim | 1 a 9007199254740991 |
| `requestId` | integer | não | 1 a 9007199254740991 |
| `contractId` | integer | não | 1 a 9007199254740991 |
| `appointmentId` | integer | não | 1 a 9007199254740991 |

```json
{
  "providerId": 1
}
```


#### `GET /api/v1/conversations`
Lista conversas do usuário com mensagens não lidas
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |


#### `GET /api/v1/conversations/{id}`
Detalhe da conversa (participantes)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


#### `GET /api/v1/conversations/{id}/messages`
Mensagens da conversa (cursor `before`, ordem cronológica)
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `before` | query | não | integer; 1 a 9007199254740991; Retorna mensagens com id menor que este (rolagem para o passado) |
| `limit` | query | não | integer; 1 a 100; padrão: `50` |


#### `POST /api/v1/conversations/{id}/messages`
Envia mensagem
- **Autenticação:** obrigatória
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `body` | string | sim | tamanho 1–4000 |

```json
{
  "body": "body de exemplo"
}
```


#### `POST /api/v1/conversations/{id}/read`
Marca como lidas as mensagens recebidas
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|


```json
{}
```


### Notificações

#### `GET /api/v1/notifications`
Notificações internas do usuário
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `unread` | query | não | string; valores: `true`, `false` |


#### `GET /api/v1/notifications/unread-count`
Quantidade de notificações não lidas
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

#### `POST /api/v1/notifications/read-all`
Marca todas como lidas
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|


```json
{}
```


#### `POST /api/v1/notifications/{id}/read`
Marca uma notificação como lida
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|


```json
{}
```


### Financeiro

#### `GET /api/v1/providers/{id}/finance/summary`
Resumo financeiro do período com comparativo

Período máx. 366 dias (padrão: mês corrente). Permissão de membro: `finance`. Valores em centavos; "recebido" é declaração do prestador (não confirmação de gateway).
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `from` | query | não | string; padrão `^\d{4}-\d{2}-\d{2}$` |
| `to` | query | não | string; padrão `^\d{4}-\d{2}-\d{2}$` |


#### `GET /api/v1/providers/{id}/finance/entries`
Lançamentos financeiros (paginado)

Permissão de membro: `finance`. Valores em centavos; "recebido" é declaração do prestador (não confirmação de gateway).
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `page` | query | não | integer; 1 a 100000; padrão: `1`; Página (inicia em 1) |
| `pageSize` | query | não | integer; 1 a 100; padrão: `20`; Itens por página (máx. 100) |
| `from` | query | não | string; padrão `^\d{4}-\d{2}-\d{2}$` |
| `to` | query | não | string; padrão `^\d{4}-\d{2}-\d{2}$` |
| `status` | query | não | string; valores: `pending`, `received`, `cancelled` |


#### `POST /api/v1/providers/{id}/finance/entries`
Lançamento manual (pendente)

Permissão de membro: `finance`. Valores em centavos; "recebido" é declaração do prestador (não confirmação de gateway).
- **Autenticação:** obrigatória · aceita `Idempotency-Key`
- **Sucesso:** 201 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|
| `description` | string | sim | tamanho 2–200 |
| `amountCents` | integer | sim | 0 a 100000000 |

```json
{
  "description": "description de exemplo",
  "amountCents": 0
}
```


#### `POST /api/v1/providers/{id}/finance/entries/{entryId}/receive`
Declara o lançamento como recebido

Permissão de membro: `finance`. Valores em centavos; "recebido" é declaração do prestador (não confirmação de gateway).
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `entryId` | path | sim | string |


**Corpo (JSON)**

| Campo | Tipo | Obrigatório | Regras |
|---|---|---|---|


```json
{}
```


#### `GET /api/v1/providers/{id}/finance/export.csv`
Exporta lançamentos do período em CSV

Permissão de membro: `finance`. Valores em centavos; "recebido" é declaração do prestador (não confirmação de gateway). Células iniciadas por = + - @ são neutralizadas (CSV injection).
- **Autenticação:** obrigatória
- **Sucesso:** 200 · **Erros possíveis:** 400, 401, 403, 404, 409, 422, 429

**Parâmetros**

| Nome | Em | Obrigatório | Regras |
|---|---|---|---|
| `id` | path | sim | string |
| `from` | query | não | string; padrão `^\d{4}-\d{2}-\d{2}$` |
| `to` | query | não | string; padrão `^\d{4}-\d{2}-\d{2}$` |

