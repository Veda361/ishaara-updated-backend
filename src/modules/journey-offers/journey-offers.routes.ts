import { Router } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { validateRequest } from '../../middleware/validation.js';
import { JourneyOffersController } from './journey-offers.controller.js';
import {
  cancelJourneySchema,
  createJourneySchema,
  journeyIdParamsSchema,
  listMyJourneysQuerySchema,
  updateJourneySchema,
} from './journey-offers.schema.js';
import type { JourneyOffersService } from './journey-offers.service.js';

export function createJourneyOffersRouter(
  options: {
    authMiddleware?: typeof requireAuth;
    service?: JourneyOffersService;
  } = {},
): Router {
  const router = Router();
  const authenticate = options.authMiddleware ?? requireAuth;
  const controller = new JourneyOffersController(options.service);

  router.post('/', authenticate, validateRequest({ body: createJourneySchema }), controller.create);
  router.get(
    '/me',
    authenticate,
    validateRequest({ query: listMyJourneysQuerySchema }),
    controller.listMine,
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
