## Fluxo: autenticação e conta

### 4.1 Cadastro e verificação de e-mail
1. `POST /api/v1/auth/register` com `{ name, email, phone, password, acceptTerms: true }` → **202** sempre (não revela se o e-mail já existe; se já existir, o dono recebe um aviso por e-mail).
2. O usuário recebe um e-mail com link `…/verificar-email/<token>` (válido 48 h, uso único). O front lê o token da URL e chama `POST /api/v1/auth/email/verify { token }`. Token inválido/usado/expirado → 400 `INVALID_TOKEN`. Reenvio: `POST /api/v1/auth/email/resend` (logado).
3. `POST /api/v1/auth/login { email, password }` → `{ data: { user, csrfToken, expiresAt } }` + cookies. `user.emailVerified` indica a verificação; `user.roles` os papéis (`client` para todos; `professional`, `company`, `admin` conforme o caso). **Um mesmo usuário atua como cliente e prestador** — não crie contas duplicadas.
4. Senha: 8 a 128 caracteres. Excesso de falhas (padrão 5 em 15 min) → 429 `ACCOUNT_LOCKED` + `Retry-After`; vale também para e-mails inexistentes (sem enumeração).

### 4.2 Sessões
- `GET /api/v1/auth/me` — usuário, papéis, perfis de prestador (`providers[]`) e provedores vinculados (`linkedProviders`).
- `GET /api/v1/auth/sessions` — dispositivos ativos (`current: true` na atual); `DELETE /api/v1/auth/sessions/:id` revoga uma; `POST /api/v1/auth/logout` encerra a atual; `POST /api/v1/auth/logout-all` revoga todas.
- Web: cookie + `X-CSRF-Token`. Mobile: `clientType: "mobile"` e `Authorization: Bearer`.

### 4.3 Recuperação e alteração de senha
1. `POST /api/v1/auth/password/forgot { email }` → 202 (resposta idêntica exista ou não a conta).
2. E-mail com link `…/redefinir/<token>` (30 min, uso único, armazenado só como hash). `POST /api/v1/auth/password/reset { token, password }` → todas as sessões são revogadas; faça login novamente.
3. Logado: `POST /api/v1/auth/password/change { currentPassword, newPassword }` — mantém só a sessão atual.

### 4.4 Login com Google
1. O front obtém o **ID token** pelo Google Identity Services (web) ou Google Sign-In (Android/iOS) usando o Client ID configurado no backend.
2. `POST /api/v1/auth/google { idToken, clientType?, acceptTerms? }`. O backend valida assinatura, emissor, destinatário e validade e identifica a conta pelo `sub` do Google.
   - Identidade já vinculada → login (200).
   - E-mail novo → cria a conta (exige `acceptTerms: true`, senão 422 `TERMS_REQUIRED`).
   - **E-mail já cadastrado sem vínculo** → **409 `ACCOUNT_LINK_REQUIRED`**: não há vínculo automático. Um e-mail é enviado ao dono com link `…/vincular-google/<token>` (30 min, uso único); o front chama `POST /api/v1/auth/google/link/confirm { token }` e depois repete o login Google.
   - Usuário já logado pode vincular direto: `POST /api/v1/auth/google/link { idToken }`.
3. Google não configurado no servidor → 503 `GOOGLE_NOT_CONFIGURED`. E-mail não verificado pelo Google → 422 `GOOGLE_EMAIL_UNVERIFIED`.

### 4.5 Desativação e exclusão
- `POST /api/v1/auth/deactivate { password? }` — desativa (reversível: um novo login reativa); perfis públicos ficam ocultos.
- Exclusão definitiva (LGPD): `POST /api/v1/me/privacy/deletion { password? }` → 202 com `scheduledFor` (carência `DELETION_GRACE_DAYS`); cancelável com `DELETE /api/v1/me/privacy/deletion` após novo login; após o prazo a conta é **anonimizada**. Exportação dos dados: `GET /api/v1/me/privacy/export`. Consentimentos: `GET/PUT/DELETE /api/v1/me/consents/:purpose` (`marketing_email`, `push_notifications`).

### 4.6 Administração (apenas papel `admin`)
Todos os endpoints `/api/v1/admin/*` exigem papel `admin` e a permissão indicada; usuários comuns recebem 403. Ações são auditadas (`GET /api/v1/admin/audit`). O primeiro administrador é criado pelo operador: `npm run admin:create -- --email ...`.
