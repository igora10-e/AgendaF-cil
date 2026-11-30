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
