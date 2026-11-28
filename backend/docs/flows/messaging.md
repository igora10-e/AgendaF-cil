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
