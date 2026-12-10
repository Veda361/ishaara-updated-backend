import { Router } from 'express';
import { createSearchRateLimiter } from '../../middleware/rate-limit.js';
import { validateRequest } from '../../middleware/validation.js';
import { journeyIdParamsSchema } from '../journey-offers/journey-offers.schema.js';
import { JourneyDiscoveryController } from './journey-discovery.controller.js';
import { searchJourneysSchema } from './journey-discovery.schema.js';
import type { JourneyDiscoveryService } from './journey-discovery.service.js';

export function createJourneyDiscoveryRouter(
  options: {
    service?: JourneyDiscoveryService;
  } = {},
): Router {
  const router = Router();
  const controller = new JourneyDiscoveryController(options.service);

  router.post(
    '/search',
    createSearchRateLimiter(),
    validateRequest({ body: searchJourneysSchema }),
    controller.search,
  );

  router.get(
    '/:journeyId/route',
    validateRequest({ params: journeyIdParamsSchema }),
    controller.getRoute,
  );

  return router;
}
