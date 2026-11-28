# Criação segura do administrador

Não existe cadastro público de administradores nem credencial padrão. O papel `admin` só é concedido por linha de comando
com acesso ao servidor/banco, ou por outro administrador (`PUT /api/v1/admin/users/:id/roles/admin`, auditado).

## Primeiro administrador (PowerShell)
```powershell
cd backend
# Opção A: senha pedida no terminal (entrada oculta)
npm run admin:create -- --email admin@seu-dominio.com --name "Administrador"

# Opção B: senha por variável de ambiente (não fica no histórico do arquivo .env)
$env:ADMIN_PASSWORD = Read-Host "Senha (mín. 12 caracteres)" -MaskInput   # PowerShell 7+
npm run admin:create -- --email admin@seu-dominio.com
Remove-Item Env:ADMIN_PASSWORD
```
- Exige `DATABASE_URL` válido (mesmo `.env` do backend) e migrações aplicadas (`npm run db:migrate`).
- Senha de 12 a 128 caracteres; armazenada como hash scrypt. Nada sensível é impresso.
- Se o e-mail já existir, apenas promove (não altera a senha). Cada concessão gera registro em `audit_logs`.
- Use um e-mail exclusivo para administração, senha única (gerenciador de senhas) e, em produção, HTTPS.
- Login: `POST /api/v1/auth/login` (mesmo endpoint de usuários); as rotas `/api/v1/admin/*` exigem o papel e a permissão específica.
- Revogação: `DELETE /api/v1/admin/users/:id/roles/admin` (o último administrador não pode ser removido).

## Validado
Executado em banco isolado (compose `agenda-validate`): criação, login e `GET /api/v1/admin/metrics` com sucesso.
