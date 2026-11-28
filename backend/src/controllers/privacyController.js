export function createPrivacyController(service) {
  return {
    export: (req) => service.exportData(req.auth.user.id, req),
    consents: (req) => service.listConsents(req.auth.user.id),
    grant: (req) => service.grantConsent(req.auth.user.id, req.valid.params.purpose, req.valid.body.version, req),
    revoke: async (req, res) => {
      await service.revokeConsent(req.auth.user.id, req.valid.params.purpose, req);
      res.status(204);
    },
    deletionStatus: (req) => service.deletionStatus(req.auth.user.id),
    requestDeletion: async (req, res) => {
      res.status(202);
      return service.requestDeletion(req.auth, req.valid.body, req);
    },
    cancelDeletion: async (req, res) => {
      await service.cancelDeletion(req.auth.user.id, req);
      res.status(204);
    },
  };
}
