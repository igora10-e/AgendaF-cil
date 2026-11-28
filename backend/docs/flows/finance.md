# Financeiro do prestador

Todas as rotas: `/api/v1/providers/:id/finance/...`, membro com permissão `finance` (outros → 404/403). Valores em **centavos**. Sem gateway de pagamento: "recebido" é **declaração do prestador**, não confirmação de fonte autorizada.

- `GET .../summary?from&to` (AAAA-MM-DD, máx. 366 dias, padrão mês corrente): `revenueCents` (faturamento registrado), `receivedCents`, `pendingCents`, `pendingTotalCents`, `servicesDone`, `averageTicketCents`, `recurringClients`, `cancelledCount`, `absentCount`, `monthly[]`, `byService[]`, `comparison` (período anterior de mesmo tamanho, com `changePercent`).
- `GET .../entries?status&from&to&page&pageSize` — lançamentos (atendimentos concluídos e contratos concluídos são sincronizados automaticamente, sem duplicar).
- `POST .../entries` `{ description, amountCents }` (201, idempotente) — lançamento manual pendente.
- `POST .../entries/:entryId/receive` — pending → received (`INVALID_TRANSITION` 409 se não pendente).
- `GET .../export.csv?from&to` — CSV UTF-8; células iniciadas por `= + - @` recebem apóstrofo (anti CSV injection).
