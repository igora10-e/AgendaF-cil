import { paged } from '../utils/routes.js';

export function createCatalogController(ctx, s) {
  const uid = (req) => req.auth.user.id;
  return {
    createProvider: async (req, res) => {
      res.status(201);
      return s.createProvider(req.auth, req.valid.body);
    },
    mine: async (req) => s.myProviders(uid(req)),
    bySlug: async (req) => s.publicBySlug(req.valid.params.slug),
    update: async (req) => s.updateProvider(req.auth, req.valid.params.id, req.valid.body),

    members: async (req) => s.listMembers(req.auth, req.valid.params.id),
    addMember: async (req, res) => {
      res.status(201);
      return s.addMember(req.auth, req.valid.params.id, req.valid.body);
    },
    updateMember: async (req) => s.updateMember(req.auth, req.valid.params.id, req.valid.params.userId, req.valid.body),
    removeMember: async (req, res) => {
      await s.removeMember(req.auth, req.valid.params.id, req.valid.params.userId);
      res.status(204);
    },

    areas: async (req) => s.listAreas(req.auth, req.valid.params.id),
    addArea: async (req, res) => {
      res.status(201);
      return s.addArea(req.auth, req.valid.params.id, req.valid.body);
    },
    removeArea: async (req, res) => {
      await s.removeArea(req.auth, req.valid.params.id, req.valid.params.areaId);
      res.status(204);
    },

    addPortfolio: async (req, res) => {
      res.status(201);
      return s.addPortfolio(req.auth, req.valid.params.id, req.valid.body);
    },
    removePortfolio: async (req, res) => {
      await s.removePortfolio(req.auth, req.valid.params.id, req.valid.params.itemId);
      res.status(204);
    },

    services: async (req) => {
      const { rows, total } = await s.listServices(req.auth, req.valid.params.id, req.valid.query);
      return paged(rows, { ...req.valid.query, total });
    },
    createService: async (req, res) => {
      res.status(201);
      return s.createService(req.auth, req.valid.params.id, req.valid.body);
    },
    updateService: async (req) => s.updateService(req.auth, req.valid.params.id, req.valid.params.serviceId, req.valid.body),
    deleteService: async (req, res) => {
      await s.deleteService(req.auth, req.valid.params.id, req.valid.params.serviceId);
      res.status(204);
    },

    categories: async () => s.categoryTree(),

    favorites: async (req) => {
      const { rows, total } = await s.listFavorites(uid(req), req.valid.query);
      return paged(rows, { ...req.valid.query, total });
    },
    addFavorite: async (req) => s.addFavorite(uid(req), req.valid.params.providerId),
    removeFavorite: async (req, res) => {
      await s.removeFavorite(uid(req), req.valid.params.providerId);
      res.status(204);
    },

    requestVerification: async (req, res) => {
      res.status(201);
      return s.requestVerification(req.auth, req.valid.params.id, req.valid.body);
    },
    verificationStatus: async (req) => s.verificationStatus(req.auth, req.valid.params.id),
  };
}
