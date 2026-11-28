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
