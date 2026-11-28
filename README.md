# AgendaFácil

Marketplace web de serviços: solicitação, proposta, contratação, agendamento e avaliação. Uma conta permite contratar e oferecer serviços como autônomo ou empresa.

- Frontend: Next.js 16, React 19, TypeScript, Tailwind, DM Sans e Lucide; porta 3001.
- Backend: Node.js 24, Express e PostgreSQL; API na porta 8001, banco Docker na porta 5433.
- Autenticação: cookies HttpOnly, CSRF, papéis e permissões validados na API. Nenhum token em localStorage.

Consulte [ACOMPANHAMENTO.md](ACOMPANHAMENTO.md) para o estado da continuidade e [IMPLANTACAO.md](IMPLANTACAO.md) para ambientes, testes e preparação para produção.

## Desenvolvimento e testes

Preserve os ambientes e dados locais existentes. Inicie `npm.cmd start` em `backend` e `npm.cmd run dev -- --port 3001` em `frontend`, após configurar o ambiente e aplicar as migrações.

No backend, `npm.cmd test` usa PGlite isolado por padrão. No frontend, execute `npm.cmd test`, `npm.cmd run lint`, `npm.cmd run typecheck` e `npm.cmd run build`.

## Documentação

- [Contrato da API](backend/docs/FRONTEND_INTEGRATION.md) e [OpenAPI](backend/docs/openapi.json).
- [Orçamentos](backend/docs/flows/contracting-quote.md) e [agendamentos vinculados](backend/docs/flows/booking.md).
- [Segurança](backend/docs/SECURITY_REVIEW.md) e [criação do administrador](backend/docs/ADMIN_SETUP.md).

O projeto permanece local. Produção, Google e SMTP reais exigem configuração e validação no ambiente escolhido. Os textos de desenvolvimento de termos e privacidade precisam de aprovação antes de abrir o serviço ao público.
