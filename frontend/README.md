# AgendaFácil — frontend web

Next.js 16 (App Router), React 19, TypeScript, Tailwind, DM Sans e Lucide. A home e o mascote existentes foram preservados.

## Ambiente

Consulte `.env.example` sem substituir seu `.env.local` existente. `API_BASE_URL` é usado exclusivamente pelo servidor Next, que encaminha `/api/*` ao backend. O navegador usa a mesma origem e cookies HttpOnly; escritas enviam `X-CSRF-Token`.

Execute `npm.cmd run dev -- --port 3001` para iniciar o frontend.

## Áreas

- Públicas: `/`, `/buscar`, `/profissionais/[slug]`.
- Autenticação: `/entrar`, `/cadastro`, `/recuperar-senha`, `/redefinir/[token]`, `/verificar-email/[token]`, `/vincular-google/[token]`.
- Cliente: `/painel`, solicitações/propostas, contratações, agendamentos, favoritos, mensagens, notificações e conta.
- Prestador: `/painel/profissional`, cadastro individual/empresa, oportunidades, propostas, serviços sob orçamento, jornada/bloqueios, perfil/áreas, portfólio, avaliações, financeiro e equipe.
- Administração: `/painel/admin`, protegida também no servidor. A API valida o papel e as permissões a cada operação.

`src/lib/api.ts` centraliza cookies, CSRF, erros, uploads e idempotência. `src/lib/server-auth.ts` valida a sessão no backend. `src/proxy.ts` preserva o destino de retorno ao login; a presença do cookie não substitui a validação da sessão. `loading.tsx` e limites Suspense mantêm o comportamento de navegação da versão instalada do Next.

## Verificação

Execute `npm.cmd test`, `npm.cmd run lint`, `npm.cmd run typecheck` e `npm.cmd run build`.

O teste HTTP `node tests/proxy-smoke.mjs --ephemeral` exige a API PGlite de `backend/tests/preview-server.js`; veja [IMPLANTACAO.md](../IMPLANTACAO.md). Nunca aponte esse fluxo para o banco atual. Os dados criados são efêmeros e não alimentam indicadores do ambiente normal.

## Produção

A imagem Docker usa `standalone`. SMTP, Google, HTTPS e a revisão dos textos públicos dependem da configuração do ambiente final. Consulte [ACOMPANHAMENTO.md](../ACOMPANHAMENTO.md) para a evidência de validação e os limites desta sessão.
