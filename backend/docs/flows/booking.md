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
