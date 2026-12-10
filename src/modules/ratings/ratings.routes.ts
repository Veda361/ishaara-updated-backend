import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { validateRequest } from '../../middleware/validation.js';
import { ratingsController } from './ratings.controller.js';
import {
  createRatingSchema,
  listRatingsQuerySchema,
  ratingBookingIdParamSchema,
  ratingIdParamSchema,
  ratingUserIdParamSchema,
  reportRatingSchema,
} from './ratings.schema.js';

export interface RatingsRouterDeps {
  authMiddleware?: RequestHandler;
}

export function createRatingsRouter(deps: RatingsRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;

  router.use(authenticate);

  router.post('/', validateRequest({ body: createRatingSchema }), ratingsController.create);
  router.get(
    '/users/:userId',
    validateRequest({ params: ratingUserIdParamSchema, query: listRatingsQuerySchema }),
    ratingsController.getUserSummary,
  );
  router.get(
    '/bookings/:bookingId',
    validateRequest({ params: ratingBookingIdParamSchema }),
    ratingsController.getBookingRatings,
  );
  router.post(
    '/:ratingId/report',
    validateRequest({ params: ratingIdParamSchema, body: reportRatingSchema }),
    ratingsController.report,
  );

  return router;
}
