import { Router } from 'express';
import { createRequireAgencyContext } from '../../middleware/agency-context.js';
import { requireAuth } from '../../middleware/authentication.js';
import { validateRequest } from '../../middleware/validation.js';
import { AGENCY_ROLES } from '../../shared/constants/roles.js';
import { agencyIdParamsSchema } from '../agencies/agencies.schema.js';
import { JourneyOffersController } from './journey-offers.controller.js';
import {
  cancelJourneySchema,
  createJourneySchema,
  journeyIdParamsSchema,
  listAgencyJourneysQuerySchema,
  listMyJourneysQuerySchema,
  updateJourneySchema,
} from './journey-offers.schema.js';
import type { JourneyOffersService } from './journey-offers.service.js';

export function createJourneyOffersRouter(
  options: {
    authMiddleware?: typeof requireAuth;
    agencyContextFactory?: typeof createRequireAgencyContext;
    service?: JourneyOffersService;
  } = {},
): Router {
  const router = Router();
  const authenticate = options.authMiddleware ?? requireAuth;
  const requireAgency = options.agencyContextFactory ?? createRequireAgencyContext;
  const controller = new JourneyOffersController(options.service);

  router.post('/', authenticate, validateRequest({ body: createJourneySchema }), controller.create);
  router.get(
    '/me',
    authenticate,
    validateRequest({ query: listMyJourneysQuerySchema }),
    controller.listMine,
  );
  router.get(
    '/agencies/:agencyId',
    authenticate,
    validateRequest({ params: agencyIdParamsSchema, query: listAgencyJourneysQuerySchema }),
    requireAgency([AGENCY_ROLES.AGENCY_OWNER, AGENCY_ROLES.AGENCY_MANAGER]),
    controller.listAgencyJourneys,
  );

  router.get(
    '/:journeyId',
    authenticate,
    validateRequest({ params: journeyIdParamsSchema }),
    controller.getById,
  );
  router.post(
    '/:journeyId/publish',
    authenticate,
    validateRequest({ params: journeyIdParamsSchema }),
    controller.publish,
  );
  router.patch(
    '/:journeyId',
    authenticate,
    validateRequest({ params: journeyIdParamsSchema, body: updateJourneySchema }),
    controller.update,
  );
  router.post(
    '/:journeyId/cancel',
    authenticate,
    validateRequest({ params: journeyIdParamsSchema, body: cancelJourneySchema }),
    controller.cancel,
  );

  return router;
}
