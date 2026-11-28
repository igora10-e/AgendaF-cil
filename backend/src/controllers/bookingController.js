import { paged } from '../utils/routes.js';

export function createBookingController(agendas, appointments) {
  const listing = (result, query) => paged(result.rows, { page: query.page, pageSize: query.pageSize, total: result.total });
  return {
    slots: (req) => appointments.slots(req.valid.query),
    book: (req, res) => (res.status(201), appointments.book(req, req.valid.body)),
    bookManual: (req, res) => (res.status(201), appointments.bookManual(req, req.valid.params.providerId, req.valid.body)),
    mine: async (req) => listing(await appointments.listMine(req.auth.user, req.valid.query), req.valid.query),
    forProvider: async (req) => listing(await appointments.listForProvider(req.auth.user, req.valid.params.providerId, req.valid.query), req.valid.query),
    get: (req) => appointments.get(req.auth.user, req.valid.params.id),
    history: (req) => appointments.history(req.auth.user, req.valid.params.id),
    confirm: (req) => appointments.providerAction(req, req.valid.params.id, 'confirmed'),
    decline: (req) => appointments.providerAction(req, req.valid.params.id, 'cancelled', req.valid.body.reason),
    complete: (req) => appointments.providerAction(req, req.valid.params.id, 'completed'),
    noShow: (req) => appointments.providerAction(req, req.valid.params.id, 'absent'),
    cancel: (req) => appointments.cancel(req, req.valid.params.id, req.valid.body.reason),
    reschedule: (req) => appointments.reschedule(req, req.valid.params.id, req.valid.body.startsAt),
    assign: (req) => appointments.assign(req, req.valid.params.id, req.valid.body.agendaId),

    listAgendas: (req) => agendas.listAgendas(req.auth.user.id, req.valid.params.providerId),
    createAgenda: (req, res) => (res.status(201), agendas.createAgenda(req, req.valid.params.providerId, req.valid.body)),
    getAgenda: (req) => agendas.getAgenda(req.auth.user.id, req.valid.params.id),
    updateSchedule: (req) => agendas.updateSchedule(req.auth.user.id, req.valid.params.id, req.valid.body.days),
    listBlocks: (req) => agendas.listBlocks(req.auth.user.id, req.valid.params.id),
    createBlock: async (req, res) => {
      const target = await agendas.blockTargets(req.auth.user.id, req.valid.params.id);
      res.status(201);
      return (await agendas.createBlocks(req.auth.user.id, target.agendaIds, req.valid.body, target))[0];
    },
    createProviderBlock: async (req, res) => {
      const target = await agendas.providerBlockTargets(req.auth.user.id, req.valid.params.providerId);
      res.status(201);
      return agendas.createBlocks(req.auth.user.id, target.agendaIds, req.valid.body, target);
    },
    deleteBlock: async (req, res) => {
      await agendas.deleteBlock(req.auth.user.id, req.valid.params.id, req.valid.params.blockId);
      res.status(204);
    },
  };
}
