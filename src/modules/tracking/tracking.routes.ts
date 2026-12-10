import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { createLocationIngestRateLimiter } from '../../middleware/rate-limit.js';
import { validateRequest } from '../../middleware/validation.js';
import { trackingController } from './tracking.controller.js';
import {
  ingestLocationSchema,
  trackingHistoryQuerySchema,
  trackingJourneyParamSchema,
  trackingLifecycleSchema,
} from './tracking.schema.js';

export interface TrackingRouterDeps {
  authMiddleware?: RequestHandler;
}

export function createTrackingRouter(deps: TrackingRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;

  router.use(authenticate);

  router.post(
    '/location',
    createLocationIngestRateLimiter(),
    validateRequest({ body: ingestLocationSchema }),
    trackingController.ingestLocation,
  );
  router.post(
    '/journeys/:journeyId/lifecycle',
    validateRequest({ params: trackingJourneyParamSchema, body: trackingLifecycleSchema }),
    trackingController.updateLifecycle,
  );
  router.get(
    '/journeys/:journeyId',
    validateRequest({ params: trackingJourneyParamSchema }),
    trackingController.getJourneyTracking,
  );
  router.get(
    '/journeys/:journeyId/history',
    validateRequest({ params: trackingJourneyParamSchema, query: trackingHistoryQuerySchema }),
    trackingController.getJourneyHistory,
  );

  return router;
}
