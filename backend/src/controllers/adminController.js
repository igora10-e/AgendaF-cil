export function createAdminController(service) {
  const q = (req) => req.valid.query;
  const b = (req) => req.valid.body;
  const id = (req) => req.valid.params.id;
  return {
    listUsers: (req) => service.listUsers(q(req)),
    getUser: (req) => service.getUser(id(req)),
    suspendUser: (req) => service.suspendUser(req, id(req), b(req).reason),
    reactivateUser: (req) => service.reactivateUser(req, id(req)),
    grantAdmin: (req) => service.grantAdmin(req, id(req)),
    revokeAdmin: (req) => service.revokeAdmin(req, id(req)),
    listProviders: (req) => service.listProviders(q(req)),
    setProviderStatus: (req) => service.setProviderStatus(req, id(req), b(req)),
    listCategories: () => service.listCategories(),
    createCategory: async (req, res) => {
      res.status(201);
      return service.createCategory(req, b(req));
    },
    updateCategory: (req) => service.updateCategory(req, id(req), b(req)),
    deleteCategory: async (req, res) => {
      await service.deleteCategory(req, id(req));
      res.status(204);
    },
    listReviews: (req) => service.listReviews(q(req)),
    moderateReview: (req) => service.moderateReview(req, id(req), b(req)),
    listReports: (req) => service.listReports(q(req)),
    claimReport: (req) => service.claimReport(req, id(req)),
    resolveReport: (req) => service.resolveReport(req, id(req), b(req)),
    listVerifications: (req) => service.listVerifications(q(req)),
    decideVerification: (req) => service.decideVerification(req, id(req), b(req)),
    metrics: (req) => service.metrics(q(req)),
    audit: (req) => service.listAudit(q(req)),
  };
}
