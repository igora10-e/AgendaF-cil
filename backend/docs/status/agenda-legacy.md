# Status — Fork A (legado, agenda v1, importação SQLite, seed)

**Feito**: API legada completa em Postgres (33 endpoints `legacy: true`); agenda v1 (19 endpoints: slots, agendamento online/manual, confirmar/recusar/cancelar/
reagendar/concluir/ausência, histórico, listagens paginadas, agendas por profissional, bloqueios/férias/feriados, distribuição); job de lembretes;
importador SQLite→PostgreSQL; seed de desenvolvimento; código SQLite antigo e `tests/_old` removidos.

**Decisões**: uma agenda principal por prestador + uma por profissional da empresa; `appointments_no_overlap` (GiST) + lock da agenda;
contato do cliente v1 = dados da conta (reaproveita o cadastro já vinculado à conta); cookie de cliente legado separado (`agenda_client_session`) para
manter o comportamento do frontend atual; v1 não tem links privados de convidado.

**Testes**: `legacy.test.js`, `legacy-client.test.js`, `booking.test.js`, `migration.test.js`, `seed.test.js` (resultados no relatório do coordenador).

**Pendências/limites**: concorrência multi-conexão real só exercitada em PGlite (conexão única) — rodar com `TEST_DATABASE_URL` num PostgreSQL;
`explore` legado filtra em memória (use a busca v1 para volume); lembrete em texto simples; sem atribuição automática de profissional (manual via `assign`).
