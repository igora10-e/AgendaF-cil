# Revisão de segurança (novembro/2026)

Revisão independente (leitura de código por um revisor sem contexto prévio) + verificação do coordenador.
Não é uma auditoria completa nem prova de ausência de vulnerabilidades; não houve teste de intrusão externo.

## Corrigido (com teste em `tests/hardening.test.js`, salvo indicação)
| # | Achado | Correção |
|---|---|---|
| Alto | Pré-sequestro de conta: quem cadastra o e-mail da vítima mantém senha/sessão após ela vincular o Google | `confirmGoogleLink`: se o e-mail nunca foi verificado, descarta a senha e revoga as sessões; `resetPassword` passa a marcar o e-mail como verificado |
| Alto | Rota legada `PUT /api/profile` trocava o e-mail sem reverificar | e-mail alterado → `email_verified_at = NULL`, e-mail de verificação ao novo endereço, demais sessões revogadas |
| Alto | Qualquer papel `professional/company` lia qualquer anexo privado de solicitação pelo UUID | leitura só para o cliente dono, membro de prestador com proposta na solicitação, ou prestador compatível (categoria/serviço) com solicitação **aberta** e não expirada |
| Alto | Membro com permissão `team` podia dar a si mesmo todas as permissões | não altera o próprio acesso; só concede permissões que possui (dono/gerente: sem limite) |
| Médio | Membro sem permissão lia conversas, contratos e histórico de propostas do prestador | acesso exige dono/gerente ou permissão `requests`/`proposals`/`appointments` |
| Médio | Bloqueio de login permitia a terceiro travar a conta da vítima | bloqueio por **conta+IP** (5 falhas) e, contra ataque distribuído, por volume total (5× o limite) e por IP |
| Médio | Limite de taxa contornável com IPv6; varredura O(n) a cada hit | agrupamento por /64; varredura no máximo 1×/min |
| Médio | Rotas públicas legadas sem rate limit (`/explore`, `/public/*`, `/reservations/*`, `/history/*`); cadastro legado como oráculo de e-mail | limites por IP; cadastro legado limitado a 10/h/IP |
| Médio | Nome com quebra de linha injetava texto em e-mails | nomes com caracteres de controle rejeitados (v1 e legado) |
| Médio | Suspensão do prestador não bloqueava escritas legadas | legado responde 403 `ACCOUNT_SUSPENDED` |
| Baixo | JWKS do Google rebuscado a cada `kid` desconhecido; JSON `null` causava 500 | cooldown de 5 min para novo fetch; validação de tipos (401) |
| Baixo | `Referer` inválido causava 500 no CSRF; `SameSite=None` dependia só do Origin | 403; com `SameSite=None` a `Origin` é obrigatória também nas rotas legadas |
| Baixo | `resetPassword` calculava scrypt antes de validar o token | token validado antes do hash |
| Baixo | Senha longa criada no v1 não logava no legado | login legado aceita até 128 caracteres |
| Info | `TRUST_PROXY=0` em produção | aviso no log na inicialização; documentado |

## Autenticação Google: implementação própria × biblioteca oficial
Mantida a verificação própria (`src/utils/google.js`): valida alg RS256 + `kid`, assinatura contra o JWKS do Google,
`iss`, `aud`, `exp`, `iat`, `sub` e e-mail verificado, com cache e cooldown, timeout e testes com provedor simulado.
`google-auth-library` faria o mesmo, mas traz dezenas de dependências transitivas; como o escopo é apenas validar ID tokens,
preferiu-se menos superfície de supply chain. Reavaliar se for necessário OAuth server-side (code flow), Google One Tap
avançado ou outras APIs Google. **Pendência externa:** criar o OAuth Client ID e informar `GOOGLE_CLIENT_ID`; o fluxo real
com Google não foi testado (somente com chaves RSA simuladas).

## Riscos residuais (não corrigidos)
- Rota legada de cadastro continua respondendo 409 quando o e-mail existe (compatibilidade); mitigado por rate limit estrito.
- E-mail não verificado ainda permite login e uso (compatível com contas migradas); a verificação não é pré-requisito global.
- `POST /v1/providers/:id/members` revela se um e-mail existe (404 `USER_NOT_FOUND`) e adiciona sem convite/aceite.
- Denúncias e conflito de contato em agendamento respondem de forma distinta conforme o alvo/contato existe.
- Agendamentos de convidado (legado/manual) confirmam horário sem verificação do e-mail do convidado; spam por IP limitado, não por e-mail.
- Uploads: sem antivírus, sem remoção de EXIF, sem cota total por usuário nem limpeza de órfãos (limite de 60 uploads/h e 5 MB padrão).
- `GET` financeiro sincroniza lançamentos (escrita em leitura idempotente).
- Rate limit por rota em memória (por instância); bloqueio de login é persistente no banco.
- `/api/explore` legado filtra em memória (sem paginação no SQL).
- Reautenticação recente não é exigida para vincular Google ou definir senha em conta sem senha.
- Sem MFA/CAPTCHA/WAF.
