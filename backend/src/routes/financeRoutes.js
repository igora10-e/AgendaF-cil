import { createFinanceService } from '../services/financeService.js';
import { paged } from '../utils/routes.js';
import { idParam } from '../validators/common.js';
import * as v from '../validators/marketplaceValidators.js';

export default function financeRoutes(ctx) {
  const s = createFinanceService(ctx);
  ctx.services.finance = s;
  const me = (req) => req.auth.user;
  const T = 'Financeiro';
  const note = 'Permissão de membro: `finance`. Valores em centavos; "recebido" é declaração do prestador (não confirmação de gateway).';
  return [
    { method: 'GET', path: '/v1/providers/:id/finance/summary', tag: T, auth: 'user', summary: 'Resumo financeiro do período com comparativo', description: `Período máx. 366 dias (padrão: mês corrente). ${note}`, params: idParam, query: v.financeSummaryQuery, handler: (req) => s.summary(me(req), req.valid.params.id, req.valid.query) },
    { method: 'GET', path: '/v1/providers/:id/finance/entries', tag: T, auth: 'user', summary: 'Lançamentos financeiros (paginado)', description: note, params: idParam, query: v.financeEntriesQuery, handler: async (req) => {
      const r = await s.entries(me(req), req.valid.params.id, req.valid.query);
      return paged(r.rows, { page: req.valid.query.page, pageSize: req.valid.query.pageSize, total: r.total });
    } },
    { method: 'POST', path: '/v1/providers/:id/finance/entries', tag: T, auth: 'user', summary: 'Lançamento manual (pendente)', description: note, params: idParam, body: v.manualEntryBody, status: 201, idempotent: true, handler: (req) => s.addManual(me(req), req.valid.params.id, req.valid.body) },
    { method: 'POST', path: '/v1/providers/:id/finance/entries/:entryId/receive', tag: T, auth: 'user', summary: 'Declara o lançamento como recebido', description: note, params: v.entryParams, body: v.emptyBody, handler: (req) => s.markReceived(me(req), req.valid.params.id, req.valid.params.entryId) },
    { method: 'GET', path: '/v1/providers/:id/finance/export.csv', tag: T, auth: 'user', summary: 'Exporta lançamentos do período em CSV', description: `${note} Células iniciadas por = + - @ são neutralizadas (CSV injection).`, params: idParam, query: v.financeExportQuery, handler: async (req, res) => {
      const csv = await s.exportCsv(me(req), req.valid.params.id, req.valid.query);
      res.set('Content-Disposition', 'attachment; filename="financeiro.csv"').type('text/csv; charset=utf-8').send(csv);
    } },
  ];
}
