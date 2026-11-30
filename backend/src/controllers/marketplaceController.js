import { paged } from '../utils/routes.js';

/** Adapta HTTP -> serviços do marketplace (solicitações, propostas, contratos, avaliações, denúncias). */
export function createMarketplaceController({ requests, reviews }) {
  const user = (req) => req.auth.user;
  const meta = (req) => req;
  const page = (result, query) => paged(result.rows, { page: query.page, pageSize: query.pageSize, total: result.total });
  return {
    createRequest: async (req, res) => {
      res.status(201);
      return requests.create(user(req), req.valid.body, meta(req));
    },
    listRequests: async (req) => page(await requests.list(user(req), req.valid.query), req.valid.query),
    getRequest: (req) => requests.detail(user(req), req.valid.params.id),
    cancelRequest: (req) => requests.cancel(user(req), req.valid.params.id, meta(req)),
    opportunities: async (req) => page(await requests.opportunities(user(req), req.valid.query), req.valid.query),
    opportunity: (req) => requests.opportunityDetail(user(req), req.valid.params.id, req.valid.query.providerId),
    opportunityPhoto: async (req, res) => {
      const { file, buffer } = await requests.opportunityPhoto(req.auth, req.valid.params.id, req.valid.query.providerId);
      res.set({
        'Content-Type': file.mime_type,
        'Cache-Control': 'private, no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
      });
      res.send(buffer);
    },
    propose: async (req, res) => {
      res.status(201);
      return requests.propose(user(req), req.valid.params.id, req.valid.body, meta(req));
    },
    requestProposals: (req) => requests.requestProposals(user(req), req.valid.params.id),
    myProposals: async (req) => page(await requests.myProposals(user(req), req.valid.query), req.valid.query),
    editProposal: (req) => requests.editProposal(user(req), req.valid.params.id, req.valid.body),
    withdraw: (req) => requests.withdraw(user(req), req.valid.params.id),
    accept: (req) => requests.accept(user(req), req.valid.params.id, meta(req)),
    reject: (req) => requests.reject(user(req), req.valid.params.id),
    contracts: async (req) => page(await requests.contracts(user(req), req.valid.query), req.valid.query),
    contract: (req) => requests.contractDetail(user(req), req.valid.params.id),
    contractAction: (action) => (req) =>
      requests.contractAction(user(req), req.valid.params.id, action, req.valid.body ?? {}, meta(req)),
    history: (req) => requests.history(user(req), req.valid.params.entityType, req.valid.params.id),
    createReview: async (req, res) => {
      res.status(201);
      return reviews.create(user(req), req.valid.body, meta(req));
    },
    replyReview: (req) => reviews.reply(user(req), req.valid.params.id, req.valid.body.reply, meta(req)),
    providerReviews: async (req) => {
      const result = await reviews.listForProvider(req.valid.params.id, req.valid.query);
      const out = paged(result.rows, { page: req.valid.query.page, pageSize: req.valid.query.pageSize, total: result.total });
      out.meta.summary = result.summary;
      return out;
    },
    report: async (req, res) => {
      res.status(201);
      return reviews.report(user(req), req.valid.body, meta(req));
    },
  };
}
