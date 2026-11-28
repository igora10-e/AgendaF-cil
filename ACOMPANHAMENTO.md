# Continuidade do AgendaFácil

Atualizado em 28/11/2026. Trabalho local, sem publicação nem envio ao GitHub.

## Estado encontrado

- Backend Express/PostgreSQL com 173 operações descritas no OpenAPI, autenticação por cookie HttpOnly e CSRF, catálogo, orçamento, agenda, mensagens, financeiro e administração.
- Frontend Next.js 16/React 19 existente, com home, mascote e login em duas etapas. Home e login ainda não integram os fluxos autenticados; busca inicial ilustrativa.
- Alterações locais anteriores preservadas: migração do frontend para Next.js, remoções dos arquivos antigos e arquivos ainda não rastreados. A base Next e o mascote necessários ao aplicativo são incluídos nos commits de frontend; imagens e SVGs anteriores sem relação com as novas funcionalidades permanecem intactos.
- Documentação, validadores, rotas, serviços e infraestrutura existentes são a referência para contratos e permissões.

## Plano de implementação

1. Base de integração e autenticação: API na mesma origem, cookies/CSRF, cadastro, recuperação, confirmação de e-mail, sessão persistente e proteção de páginas.
2. Descoberta e cliente: busca real, perfil público, favoritos, solicitações, propostas, contratos, agendamentos e avaliações.
3. Profissional/empresa: cadastro, seleção de perfil, serviços exclusivamente sob orçamento, oportunidades, propostas, agenda, áreas, portfólio, financeiro e configurações.
4. Comunicação e administração: mensagens, notificações e gestão protegida pelos papéis da API.
5. Produção e validação: ambientes, implantação local reproduzível, HTTPS/reverse proxy, backups, lint, tipos, build e testes em banco isolado.

## Regras mantidas

Identidade existente (#115E59, #99E2D0, #E0F5EF, #172B29, DM Sans, Lucide), web responsiva, conta única para contratar/oferecer, nenhuma criação de admin pública e nenhum token em localStorage. Não apagar dados, não executar reset/clean destrutivo e não contratar/publicar serviços.

## Implementado nesta continuidade

- Cliente de API na mesma origem com cookies HttpOnly, CSRF, recuperação do cookie CSRF, erros legíveis com referência, uploads binários e idempotência estável durante novas tentativas. Nenhum token em localStorage.
- Login existente integrado, cadastro, confirmação de e-mail, recuperação/redefinição, confirmação de vínculo Google, sessão persistente, papéis, logout e guarda de páginas. O retorno após login preserva a rota solicitada. Google Identity Services preparado e condicionado ao Client ID.
- Busca real por texto/categoria/subcategoria/localização/modalidade, perfil público, serviços sob orçamento, portfólio, avaliações e favoritos. A seleção de categorias da home e sua identidade visual foram preservadas.
- Área do cliente: solicitações com anexos, propostas comparáveis, aceite/recusa, contratos, histórico, início/conclusão conforme o papel, cancelamento, agendamento por horários disponíveis, avaliações, relatos de problemas e configuração da conta/sessões/exportação de dados.
- Área profissional: cadastro individual/empresa, seleção de perfil, visão geral com números da API, oportunidades, envio/edição/retirada de propostas, serviços sob orçamento, agendamentos, jornada/intervalos/bloqueios, perfil, áreas, imagens, portfólio, envio de documento privado, equipe, avaliações e financeiro com CSV e declaração de recebimento.
- Mensagens por vínculo legítimo, leitura com atualização periódica, paginação de mensagens antigas e notificações reais.
- Administração protegida no servidor e na API: indicadores, usuários, papéis, prestadores/empresas, categorias, moderação, denúncias, verificações e auditoria. Nenhum cadastro público de administrador.
- Configuração de produção preparada: imagem Next standalone, compose separado com PostgreSQL interno, migração antes da API, Caddy/HTTPS, cabeçalhos, volumes, healthchecks, exemplo de ambiente, script de backup e instruções em `IMPLANTACAO.md`.

## Mudanças necessárias no backend

- Migração aditiva **002_contract_appointments.sql**: vínculo opcional de agendamento com contrato aceito. Sem alteração das linhas existentes.
- Serviço sob orçamento exige contrato para agendamento online v1. Cliente, prestador e estado são validados; índice único impede agendamento ativo duplicado por contrato.
- Conclusão ocorre pelo contrato, após o horário do atendimento confirmado; agenda e histórico são sincronizados na mesma transação. Cancelamento do contrato cancela o horário pendente/confirmado.
- Receita, contagem de serviços e avaliações não são duplicadas entre contrato e agenda. Agendamentos anteriores/legados permanecem compatíveis.
- `FRONTEND_URL` separa os links de e-mail da origem interna da API. CORS de desenvolvimento inclui as duas origens na porta 3001. Exemplos de ambiente foram alinhados às portas locais.
- OpenAPI/documentação regenerados: **173 operações, 81 códigos de erro**.

## Validação executada

- Baseline original do backend: **114/114**, PGlite isolado.
- Etapa contrato/agenda + agenda/propostas/financeiro: **24/24**.
- Suíte completa final do backend: **118/118**, 0 falhas, 0 cancelamentos, aproximadamente 99 segundos. Uma execução anterior concorrente com a compilação excedeu o timeout de um teste; a execução final sem os processos de desenvolvimento passou integralmente.
- Testes do transporte frontend: **6/6**, incluindo HttpOnly por integração, CSRF, recuperação para alterações de conta, idempotência, corpo binário, erros e retorno seguro.
- Lint do backend e frontend e TypeScript: passaram.
- Teste HTTP pela origem Next passou: páginas públicas/protegidas, cookie HttpOnly, ausência de token de sessão no JSON web, CSRF, papéis/admin, favoritos, solicitação → oportunidade → proposta → aceite → agenda, mensagens, notificações e logout. Os últimos acessos de desenvolvimento não produziram os avisos de navegação identificados e corrigidos anteriormente.
- Build otimizado final **standalone passou**, incluindo TypeScript e geração das 21 páginas/entradas estáticas. Proxy e rotas dinâmicas gerados sem erros de build.
- Sintaxe YAML do compose e ausência de portas publicadas para db/backend/frontend verificadas. Somente o proxy declara 80/443. Sintaxe dos scripts Node verificada.
- Todos os testes de escrita utilizaram PGlite em memória. Os servidores efêmeros de QA foram encerrados. Não executar o smoke contra o ambiente habitual; ele exige marcador exclusivo de API efêmera.

## Pendências e limites reais

1. **Banco habitual:** a conexão em `127.0.0.1:5433` foi recusada nesta sessão. Uma consulta inicial listou o contêiner existente; a consulta adicional de saúde do Docker não foi autorizada. Não foram alterados dados nem executadas migrações no banco habitual. Antes de usar o código atualizado nesse ambiente: restabelecer a conexão, fazer backup e aplicar a migração 002.
2. **Verificação visual:** a automação do navegador/Windows não conectou ao helper nativo (`native pipe is unavailable`). Não houve inspeção por screenshot nem E2E de cliques em navegador. Responsividade foi implementada no CSS e as páginas foram verificadas via HTTP; a revisão visual ainda precisa ocorrer quando a ferramenta estiver disponível.
3. **Google e SMTP:** dependem de Client ID, origens OAuth e credenciais SMTP reais. Não testados externamente e nenhuma credencial foi criada/exposta. Sem SMTP, o backend mantém e-mails na outbox local.
4. **Publicação:** configuração preparada, sem build Docker, provisionamento, certificados reais, restauração do novo compose ou teste de domínio final nesta sessão. Backups agendados e monitoramento precisam ser ativados no servidor escolhido.
5. **Textos públicos:** `/termos` e `/privacidade` identificam explicitamente o ambiente de desenvolvimento. Identificação do responsável, canais e documentos definitivos precisam ser aprovados antes de abrir cadastros reais.
6. **Riscos herdados:** consultar `backend/docs/SECURITY_REVIEW.md` (limitação por instância, uploads sem antivírus/cota global, convites de equipe sem aceite etc.). Não foi feita nova auditoria de segurança completa nem medição de cobertura nesta continuidade.

## Retomada

Consulte este arquivo e `IMPLANTACAO.md`. Inicie pela conexão do banco local e migração 002; depois faça a revisão visual desktop/mobile e valide SMTP/Google com as configurações reais. Não trate resultados históricos de PostgreSQL/Docker dos documentos anteriores como validação desta nova migração em PostgreSQL real.

Nenhum push, deploy, contratação de serviço ou alteração dos arquivos `.env` locais foi realizado.
