/**
 * Lista de módulos de rotas. Cada módulo é `(ctx) => rota[]` (veja src/utils/routes.js).
 * Para adicionar um módulo: crie routes/<nome>Routes.js e inclua-o aqui.
 * Rotas são montadas em /api; caminhos '/v1/...' formam a API versionada e os demais são
 * endpoints legados mantidos por compatibilidade.
 */
import adminRoutes from './adminRoutes.js';
import authRoutes from './authRoutes.js';
import catalogRoutes from './catalogRoutes.js';
import fileRoutes from './fileRoutes.js';
import searchRoutes from './searchRoutes.js';
import privacyRoutes from './privacyRoutes.js';
import legacyRoutes from './legacyRoutes.js';
import systemRoutes from './systemRoutes.js';
import marketplaceRoutes from './marketplaceRoutes.js';
import messagingRoutes from './messagingRoutes.js';
import financeRoutes from './financeRoutes.js';

import bookingRoutes from './bookingRoutes.js';

export const modules = [systemRoutes, authRoutes, legacyRoutes, bookingRoutes,catalogRoutes, searchRoutes, fileRoutes, adminRoutes, privacyRoutes, marketplaceRoutes, messagingRoutes, financeRoutes];
