# Avaliações e denúncias

- `POST /api/v1/reviews` (201, permissão `review:create`, idempotente): `{ appointmentId | contractId (apenas um), rating 1–5, comment? }`.
  Elegível apenas ao cliente do atendimento `completed` / contrato `completed`. Erros: `REVIEW_NOT_ELIGIBLE`(403), `SELF_REVIEW`(403), `REVIEW_EXISTS`(409).
  Não existe edição nem campo de reputação: média e contagem são recalculadas no banco na mesma transação.
- `POST /api/v1/reviews/:id/reply` `{ reply }` — dono/gerente do prestador, uma vez (`ALREADY_REPLIED` 409).
- `GET /api/v1/providers/:id/reviews?rating&page&pageSize` — público; só avaliações `visible`; autor abreviado; `meta.summary = { average, count }`.
- `POST /api/v1/reports` (201): `{ targetType: review|provider|user|message|service|request, targetId, reason: spam|abuse|fraud|inappropriate|fake_review|other, details? }`.
  Uma denúncia aberta por denunciante e alvo (`REPORT_EXISTS`); alvo inexistente → 404; denúncia de mensagem só por participante. Moderação: módulo admin.
