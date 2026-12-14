import { Router, type RequestHandler } from 'express';
import { createRequireAgencyContext } from '../../middleware/agency-context.js';
import { requireAuth } from '../../middleware/authentication.js';
import { createBookingCreateRateLimiter } from '../../middleware/rate-limit.js';
import { validateRequest } from '../../middleware/validation.js';
import { AGENCY_ROLES } from '../../shared/constants/roles.js';
import { bookingsController } from './bookings.controller.js';
import {
  agencyBookingsParamSchema,
  bookingIdParamSchema,
  cancelBookingSchema,
  createBookingSchema,
  listBookingsQuerySchema,
  rejectBookingSchema,
} from './bookings.schema.js';

export interface BookingsRouterDeps {
  authMiddleware?: RequestHandler;
}

export function createBookingsRouter(deps: BookingsRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;
  const requireAgencyAdmin = createRequireAgencyContext([
    AGENCY_ROLES.AGENCY_OWNER,
    AGENCY_ROLES.AGENCY_MANAGER,
  ]);

  router.use(authenticate);

  router.post(
    '/',
    createBookingCreateRateLimiter(),
    validateRequest({ body: createBookingSchema }),
    bookingsController.create,
  );
  router.get(
    '/me',
    validateRequest({ query: listBookingsQuerySchema }),
    bookingsController.listMine,
  );
  router.get(
    '/driver/requests',
    validateRequest({ query: listBookingsQuerySchema }),
    bookingsController.listDriverRequests,
  );
  router.get(
    '/agencies/:agencyId',
    validateRequest({ params: agencyBookingsParamSchema, query: listBookingsQuerySchema }),
    requireAgencyAdmin,
    bookingsController.listAgencyBookings,
  );
  router.get(
    '/:bookingId',
    validateRequest({ params: bookingIdParamSchema }),
    bookingsController.getById,
  );
  router.post(
    '/:bookingId/accept',
    validateRequest({ params: bookingIdParamSchema }),
    bookingsController.accept,
  );
  router.post(
    '/:bookingId/reject',
    validateRequest({ params: bookingIdParamSchema, body: rejectBookingSchema }),
    bookingsController.reject,
  );
  router.post(
    '/:bookingId/cancel',
    validateRequest({ params: bookingIdParamSchema, body: cancelBookingSchema }),
    bookingsController.cancel,
  );
  router.post(
    '/:bookingId/complete',
    validateRequest({ params: bookingIdParamSchema }),
    bookingsController.complete,
  );

  return router;
}
