import { createAuthController } from '../controllers/authController.js';
import { createAuthService } from '../services/authService.js';
import * as v from '../validators/authValidators.js';

const TAG = 'Autenticação';
const ipLimit = (name, max, windowMs = 15 * 60_000) => ({ name, max, windowMs, by: 'ip' });

export default function authRoutes(ctx) {
  const service = createAuthService(ctx);
  ctx.services.auth = service;
  const c = createAuthController(ctx, service);
  return [
    { method: 'POST', path: '/v1/auth/register', tag: TAG, auth: 'public', summary: 'Cadastro de usuário', description: 'Resposta sempre 202 (não revela se o e-mail já existe). Envia e-mail de verificação.', body: v.registerBody, status: 202, limit: ipLimit('register', 10), handler: c.register, example: { data: { message: 'Se os dados forem válidos, enviamos um e-mail para confirmar sua conta.' } } },
    { method: 'POST', path: '/v1/auth/login', tag: TAG, auth: 'public', summary: 'Login com e-mail e senha', description: 'Define cookies `agenda_session` (HttpOnly) e `agenda_csrf`. Com `clientType: "mobile"` o token também vem no corpo (use Authorization: Bearer).', body: v.loginBody, limit: ipLimit('login', 30), handler: c.login, example: { data: { user: { id: 1, name: 'Ana', email: 'ana@example.com', roles: ['client'] }, csrfToken: '...', expiresAt: '2026-12-04T12:00:00.000Z' } } },
    { method: 'POST', path: '/v1/auth/logout', tag: TAG, auth: 'user', summary: 'Encerra a sessão atual', handler: c.logout },
    { method: 'POST', path: '/v1/auth/logout-all', tag: TAG, auth: 'user', summary: 'Revoga todas as sessões do usuário', handler: c.logoutAll },
    { method: 'GET', path: '/v1/auth/me', tag: TAG, auth: 'user', summary: 'Usuário autenticado, papéis e perfis de prestador', handler: c.me },
    { method: 'PATCH', path: '/v1/auth/me', tag: TAG, auth: 'user', summary: 'Atualiza nome e telefone', body: v.updateMeBody, handler: c.updateMe },
    { method: 'GET', path: '/v1/auth/csrf', tag: TAG, auth: 'user', summary: 'Gera novo token CSRF (cookie + corpo)', handler: c.csrf },
    { method: 'GET', path: '/v1/auth/sessions', tag: TAG, auth: 'user', summary: 'Lista sessões ativas', handler: c.sessions },
    { method: 'DELETE', path: '/v1/auth/sessions/:id', tag: TAG, auth: 'user', summary: 'Revoga uma sessão própria', params: v.sessionIdParam, status: 204, handler: c.revokeSession },
    { method: 'POST', path: '/v1/auth/password/forgot', tag: TAG, auth: 'public', summary: 'Solicita recuperação de senha', description: 'Sempre 202. Token enviado por e-mail: 30 min, uso único.', body: v.forgotBody, status: 202, limit: ipLimit('forgot', 10), handler: c.forgot },
    { method: 'POST', path: '/v1/auth/password/reset', tag: TAG, auth: 'public', summary: 'Redefine a senha com o token do e-mail', description: 'Revoga todas as sessões do usuário.', body: v.resetBody, limit: ipLimit('reset', 20), handler: c.reset },
    { method: 'POST', path: '/v1/auth/password/change', tag: TAG, auth: 'user', summary: 'Altera a senha (exige a atual)', description: 'Revoga as demais sessões; a sessão atual é mantida.', body: v.changePasswordBody, limit: { name: 'change-password', max: 10, windowMs: 15 * 60_000, by: 'user' }, handler: c.changePassword },
    { method: 'POST', path: '/v1/auth/email/verify', tag: TAG, auth: 'public', summary: 'Confirma o e-mail com o token recebido', body: v.tokenBody, limit: ipLimit('verify-email', 30), handler: c.verifyEmail },
    { method: 'POST', path: '/v1/auth/email/resend', tag: TAG, auth: 'user', summary: 'Reenvia o e-mail de verificação', status: 202, handler: c.resendVerification },
    { method: 'POST', path: '/v1/auth/google', tag: TAG, auth: 'public', summary: 'Login/cadastro com Google (ID token)', description: 'O backend valida assinatura, emissor, destinatário e validade. Se já existir conta com o mesmo e-mail sem vínculo, responde 409 `ACCOUNT_LINK_REQUIRED` e envia confirmação por e-mail. Para criar conta nova envie `acceptTerms: true`.', body: v.googleBody, limit: ipLimit('google', 30), handler: c.google },
    { method: 'POST', path: '/v1/auth/google/link/confirm', tag: TAG, auth: 'public', summary: 'Confirma vinculação do Google via token do e-mail', body: v.tokenBody, limit: ipLimit('google-link', 20), handler: c.googleLinkConfirm },
    { method: 'POST', path: '/v1/auth/google/link', tag: TAG, auth: 'user', summary: 'Vincula Google à conta autenticada', body: v.googleLinkBody, limit: { name: 'google-link-auth', max: 10, windowMs: 15 * 60_000, by: 'user' }, handler: c.googleLink },
    { method: 'POST', path: '/v1/auth/deactivate', tag: TAG, auth: 'user', summary: 'Desativa a conta (reversível ao entrar novamente)', body: v.deactivateBody, handler: c.deactivate },
  ];
}
