# Segurança

Referências: OWASP Top 10 e OWASP API Security Top 10. **Este documento não declara o sistema invulnerável nem conforme a nenhuma norma**: lista controles implementados, a evidência (teste automatizado) e os riscos residuais. Os testes citados foram executados no ambiente de desenvolvimento com PGlite (PostgreSQL em memória).

## Controles implementados

| Risco | Controle | Evidência |
|---|---|---|
| SQL Injection | Todas as consultas parametrizadas (`$n`); colunas dinâmicas apenas via allowlist; LIKE com escape | `security.test.js` (payloads em caminho/consulta em todas as rotas GET → nunca 5xx) |
| Broken access control / elevação de privilégio | RBAC no backend (`roles`, `permission`) + vínculo de membro de prestador; admin separado | `security.test.js` (rotas protegidas → 401; rotas de papel → 403), `admin.test.js` |
| IDOR/BOLA | Recursos de terceiros respondem 404; checagem de dono/membro no SQL | testes de cada módulo (isolamento entre usuários/empresas) |
| Mass assignment | `body` zod com `.strict()` — campos extras → 422 | `security.test.js` (`/v1/auth/me` com `roles`, `status`, `id`…), `auth.test.js` |
| Brute force / credential stuffing | Bloqueio persistente por conta e por IP (`login_attempts`), 429 + `Retry-After`; rate limit por rota; verificação de tempo constante com hash fictício | `auth.test.js` (bloqueio e liberação) |
| Enumeração de usuários | Login/recuperação/cadastro com respostas idênticas; mesmo bloqueio para e-mails inexistentes | `security.test.js`, `auth.test.js` |
| Sessões | Token aleatório de 256 bits, só o hash no banco; cookie HttpOnly, SameSite, Secure em produção; revogação individual/total; revogação ao trocar/redefinir senha; limite de 20 sessões | `auth.test.js` |
| CSRF | Double-submit (`X-CSRF-Token` = cookie `agenda_csrf`) em `/api/v1` + validação de `Origin`/`Referer`; Bearer isento | `auth.test.js` |
| CORS | Lista explícita (`CORS_ORIGINS`), sem `*`; origem não permitida → 403 sem cabeçalhos CORS | `security.test.js` |
| Senhas | scrypt (N=2^15 por padrão); bcrypt legado aceito e migrado no login; normalização NFKC | `auth.test.js` |
| Tokens de e-mail/reset | 256 bits, expiração (30 min/48 h), uso único atômico, só hash armazenado | `auth.test.js` |
| Login Google | Verificação local de assinatura RS256 (JWKS), `iss`, `aud`, `exp`; identidade por `sub`; sem vínculo automático por e-mail (confirmação por link enviado ao dono) | `auth.test.js` (provedor simulado com chave RSA real) |
| Uploads | Magic bytes, tamanho, extensão, nomes aleatórios, storage fora da raiz web, documentos privados com autorização | testes do módulo de uploads |
| Requisições grandes / JSON inválido | Limite 700 kb (413); JSON inválido → 400 padronizado | `security.test.js` |
| Vazamento de dados | Respostas sem hash/tokens; erros 500 genéricos (sem stack/SQL) com `requestId`; logs com redação | `security.test.js` |
| Abuso de endpoints públicos | `limit` por rota; idempotência em operações críticas | `auth.test.js` (429) |
| Cabeçalhos | `nosniff`, `X-Frame-Options`, `Referrer-Policy`, CSP restritiva, `Permissions-Policy`, HSTS (produção), `Cache-Control: no-store`, sem `X-Powered-By` | `security.test.js` |
| Configuração insegura | Variáveis validadas; produção exige HTTPS, `DATABASE_URL`, CORS explícito; Swagger desligado em produção | `security.test.js` |
| Auditoria | `audit_logs` (segurança, administração, privacidade) com ator, IP, requestId; sem segredos | `admin.test.js`, `privacy.test.js` |

## O que precisa ser configurado em produção

1. **HTTPS** no proxy; `PUBLIC_URL=https://…`; `TRUST_PROXY` = nº de proxies (sem isso o IP de rate limit/auditoria será o do proxy; com valor errado o IP pode ser forjado via `X-Forwarded-For`).
2. **CORS_ORIGINS** só com o(s) domínio(s) do frontend; `COOKIE_SAMESITE` conforme a topologia (mesmo site → `lax`/`strict`; outro domínio → `none`).
3. **SMTP real** (`SMTP_*`) com SPF/DKIM/DMARC no domínio remetente; sem ele os e-mails de verificação/recuperação não saem (ficam `local`).
4. **Google OAuth:** criar o Client ID, autorizar as origens/aplicativos Android/iOS e definir `GOOGLE_CLIENT_ID`.
5. **Banco:** usuário de privilégio mínimo, TLS (`DATABASE_SSL=true`), backups e teste de restauração; extensões `btree_gist` e `pg_trgm` disponíveis.
6. **Segredos** fora do repositório (gerenciador de segredos); rotação de senhas do banco/SMTP.
7. **Rate limit distribuído / WAF** na borda (o limitador do app é em memória, por instância).
8. **Primeiro admin** via `npm run admin:create` (senha ≥ 12 caracteres); recomendável MFA no futuro.
9. Monitoramento/alertas sobre 5xx, 429, `login.failed` e `/api/ready`.
10. `npm audit` periódico (o `npm install` inicial reportou avisos; avaliar antes de produção).

## Riscos residuais e limitações

- Rate limit por rota é por instância; ataques distribuídos precisam de controle na borda. O bloqueio de login é por conta/IP e pode ser usado para **bloquear temporariamente** uma vítima (trade-off aceito; janela de 15 min).
- Cadastro/login não possuem CAPTCHA nem MFA.
- Endpoints **legados** (`/api/auth/*`, `/api/client/auth/*`) mantêm mensagens como “e-mail já cadastrado” (compatibilidade com o frontend antigo) e, portanto, permitem enumeração; foram mantidos sob rate limit. Planejar descontinuação.
- Links de histórico/reserva por token (legado) são capacidades ao portador: quem tem o link acessa o recurso.
- O storage local não faz varredura antivírus; documentos privados dependem do controle de acesso do backend e do disco.
- Os testes usam PGlite; o comportamento com `pg` em um PostgreSQL real foi coberto apenas quando `TEST_DATABASE_URL` for usado (ver status).
- Logs de auditoria não têm expurgo automático; definir política.
- Não houve teste de penetração independente nem análise de dependências além do `npm audit`.
