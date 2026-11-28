import { createPrivacyController } from '../controllers/privacyController.js';
import { createPrivacyService } from '../services/privacyService.js';
import * as v from '../validators/privacyValidators.js';

const TAG = 'Privacidade (LGPD)';
const user = { auth: 'user', tag: TAG };

export default function privacyRoutes(ctx) {
  const c = createPrivacyController(createPrivacyService(ctx));
  const lim = { name: 'privacy', max: 10, windowMs: 3_600_000, by: 'user' };
  return [
    { method: 'GET', path: '/v1/me/privacy/export', ...user, summary: 'Exporta os dados pessoais do usuário (JSON)', limit: lim, handler: c.export },
    { method: 'GET', path: '/v1/me/consents', ...user, summary: 'Lista consentimentos registrados', handler: c.consents },
    { method: 'PUT', path: '/v1/me/consents/:purpose', ...user, summary: 'Concede consentimento (marketing_email | push_notifications)', params: v.consentParams, body: v.grantConsentBody, handler: c.grant },
    { method: 'DELETE', path: '/v1/me/consents/:purpose', ...user, summary: 'Revoga consentimento', params: v.consentParams, status: 204, handler: c.revoke },
    { method: 'GET', path: '/v1/me/privacy/deletion', ...user, summary: 'Situação da solicitação de exclusão de conta', handler: c.deletionStatus },
    { method: 'POST', path: '/v1/me/privacy/deletion', ...user, summary: 'Solicita exclusão da conta (carência, depois anonimização)', description: 'Desativa a conta e oculta perfis. Exige senha se a conta tiver senha. Cancelável durante a carência.', body: v.deletionBody, status: 202, limit: lim, handler: c.requestDeletion },
    { method: 'DELETE', path: '/v1/me/privacy/deletion', ...user, summary: 'Cancela a solicitação de exclusão em andamento', status: 204, handler: c.cancelDeletion },
  ];
}
