import { Router } from 'express';
import { createRequireAgencyContext } from '../../middleware/agency-context.js';
import { requireAuth } from '../../middleware/authentication.js';
import { validateRequest } from '../../middleware/validation.js';
import { AGENCY_ROLES } from '../../shared/constants/roles.js';
import { agencyIdParamsSchema } from '../agencies/agencies.schema.js';
import { SettlementsController } from './settlements.controller.js';
import { prepareAgencySettlementSchema, settlementListQuerySchema } from './settlements.schema.js';
import type { SettlementsService } from './settlements.service.js';

export function createSettlementsRouter(
  options: {
    authMiddleware?: typeof requireAuth;
    agencyContextFactory?: typeof createRequireAgencyContext;
    service?: SettlementsService;
  } = {},
): Router {
  const router = Router();
  const authenticate = options.authMiddleware ?? requireAuth;
  const requireAgency = options.agencyContextFactory ?? createRequireAgencyContext;
  const controller = new SettlementsController(options.service);

  router.use(authenticate);

  router.get(
    '/me',
    validateRequest({ query: settlementListQuerySchema }),
    controller.getMyDriverSettlements,
  );

  router.get(
    '/agencies/:agencyId',
    validateRequest({ params: agencyIdParamsSchema, query: settlementListQuerySchema }),
    requireAgency([AGENCY_ROLES.AGENCY_OWNER, AGENCY_ROLES.AGENCY_MANAGER]),
    controller.getAgencySettlements,
  );

  router.post(
    '/agencies/:agencyId/prepare',
    validateRequest({ params: agencyIdParamsSchema }),
    requireAgency([AGENCY_ROLES.AGENCY_OWNER]),
    validateRequest({ body: prepareAgencySettlementSchema }),
    controller.prepareAgencySettlement,
  );

  return router;
}
