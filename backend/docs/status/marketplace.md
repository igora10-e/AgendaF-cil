# Status: marketplace (fork C)

**Feito**: solicitações, oportunidades, propostas, contratos (máquinas de estado em `services/stateMachine.js` + `status_history`), avaliações, denúncias, conversas/mensagens, notificações internas, finanças + CSV, job de expiração. 38 endpoints `/api/v1`. Sem migração nova.

**Arquivos**: `routes/{marketplace,messaging,finance}Routes.js`, `controllers/marketplaceController.js`, `services/{request,review,messaging,finance}Service.js`, `services/stateMachine.js`, `validators/marketplaceValidators.js`, `jobs/marketplaceJob.js`, testes `tests/{requests,reviews,messaging,finance}.test.js` + `tests/helpers.marketplace.js`.

**Decisões**: prestador conclui contrato (cliente contesta via denúncia); cancelar solicitação só em `open`; entradas financeiras de agendamentos são sincronizadas sob demanda (leitura) a partir de `appointments.status='completed'` — se o módulo de agenda passar a criá-las ao concluir, a sincronização continua idempotente; `byService` lê `services[].price_cents` ou `price` (reais, formato legado); reply de avaliação exige dono/gerente.

**Pendências/riscos**: rate limit em memória (por instância); `report` de `request`/`service`/`provider` só checa existência; mensagens sem anexos; sem WebSocket/push (apenas polling); concorrência verificada em PGlite (serializado) — o `FOR UPDATE` deve ser reconfirmado em PostgreSQL real.
