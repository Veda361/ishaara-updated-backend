import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { requirePlatformPermission } from '../../middleware/platform-permission.js';
import { validateRequest } from '../../middleware/validation.js';
import {
  verificationDecisionSchema,
  verificationReasonRequiredSchema,
  verificationResubmissionSchema,
} from '../verification/verification.schema.js';
import { adminController } from './admin.controller.js';
import {
  adminAgenciesQuerySchema,
  adminAgencyIdParamSchema,
  adminBookingIdParamSchema,
  adminBookingsQuerySchema,
  adminDriverProfileIdParamSchema,
  adminDriverVerificationsQuerySchema,
  adminDriversQuerySchema,
  adminJourneysQuerySchema,
  adminPaginationQuerySchema,
  adminPaymentsQuerySchema,
  adminReasonBodySchema,
  adminRefundsQuerySchema,
  adminReviewBookingBodySchema,
  adminRoleAssignmentIdParamSchema,
  adminSettlementsQuerySchema,
  adminSosQuerySchema,
  adminSupportQuerySchema,
  adminUserIdParamSchema,
  adminUsersQuerySchema,
  adminVehiclesQuerySchema,
  assignPlatformRoleBodySchema,
} from './admin.schema.js';

export interface AdminRouterDeps {
  authMiddleware?: RequestHandler;
}

export function createAdminRouter(deps: AdminRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;

  router.use(authenticate);

  router.get(
    '/overview',
    requirePlatformPermission('platform:overview:read'),
    adminController.overview,
  );

  router.get(
    '/users',
    requirePlatformPermission('platform:users:read'),
    validateRequest({ query: adminUsersQuerySchema }),
    adminController.listUsers,
  );
  router.post(
    '/users/:userId/suspend',
    requirePlatformPermission('platform:users:manage'),
    validateRequest({ params: adminUserIdParamSchema, body: adminReasonBodySchema }),
    adminController.suspendUser,
  );
  router.post(
    '/users/:userId/reactivate',
    requirePlatformPermission('platform:users:manage'),
    validateRequest({ params: adminUserIdParamSchema, body: adminReasonBodySchema }),
    adminController.reactivateUser,
  );

  router.get(
    '/drivers',
    requirePlatformPermission('platform:drivers:read'),
    validateRequest({ query: adminDriversQuerySchema }),
    adminController.listDrivers,
  );
  router.get(
    '/verifications/drivers/summary',
    requirePlatformPermission('platform:verification:review', 'platform:drivers:read'),
    adminController.driverVerificationSummary,
  );
  router.get(
    '/verifications/drivers',
    requirePlatformPermission('platform:verification:review', 'platform:drivers:read'),
    validateRequest({ query: adminDriverVerificationsQuerySchema }),
    adminController.listDriverVerifications,
  );
  router.get(
    '/verifications/drivers/:driverProfileId',
    requirePlatformPermission('platform:verification:review', 'platform:drivers:read'),
    validateRequest({ params: adminDriverProfileIdParamSchema }),
    adminController.getDriverVerificationDetail,
  );
  router.post(
    '/verifications/drivers/:driverProfileId/start-review',
    requirePlatformPermission('platform:verification:review'),
    validateRequest({ params: adminDriverProfileIdParamSchema, body: verificationDecisionSchema }),
    adminController.startDriverVerificationReview,
  );
  router.post(
    '/verifications/drivers/:driverProfileId/approve',
    requirePlatformPermission('platform:verification:review'),
    validateRequest({ params: adminDriverProfileIdParamSchema, body: verificationDecisionSchema }),
    adminController.approveDriverVerification,
  );
  router.post(
    '/verifications/drivers/:driverProfileId/reject',
    requirePlatformPermission('platform:verification:review'),
    validateRequest({
      params: adminDriverProfileIdParamSchema,
      body: verificationReasonRequiredSchema,
    }),
    adminController.rejectDriverVerification,
  );
  router.post(
    '/verifications/drivers/:driverProfileId/request-resubmission',
    requirePlatformPermission('platform:verification:review'),
    validateRequest({
      params: adminDriverProfileIdParamSchema,
      body: verificationResubmissionSchema,
    }),
    adminController.requestDriverResubmission,
  );
  router.get(
    '/agencies',
    requirePlatformPermission('platform:agencies:read'),
    validateRequest({ query: adminAgenciesQuerySchema }),
    adminController.listAgencies,
  );
  router.post(
    '/agencies/:agencyId/suspend',
    requirePlatformPermission('platform:agencies:manage'),
    validateRequest({ params: adminAgencyIdParamSchema, body: adminReasonBodySchema }),
    adminController.suspendAgency,
  );
  router.post(
    '/agencies/:agencyId/reactivate',
    requirePlatformPermission('platform:agencies:manage'),
    validateRequest({ params: adminAgencyIdParamSchema, body: adminReasonBodySchema }),
    adminController.reactivateAgency,
  );

  router.get(
    '/vehicles',
    requirePlatformPermission('platform:vehicles:read'),
    validateRequest({ query: adminVehiclesQuerySchema }),
    adminController.listVehicles,
  );
  router.get(
    '/journeys',
    requirePlatformPermission('platform:journeys:read'),
    validateRequest({ query: adminJourneysQuerySchema }),
    adminController.listJourneys,
  );
  router.get(
    '/bookings',
    requirePlatformPermission('platform:bookings:read'),
    validateRequest({ query: adminBookingsQuerySchema }),
    adminController.listBookings,
  );
  router.post(
    '/bookings/:bookingId/review',
    requirePlatformPermission('platform:bookings:review'),
    validateRequest({ params: adminBookingIdParamSchema, body: adminReviewBookingBodySchema }),
    adminController.reviewBooking,
  );

  router.get(
    '/payments',
    requirePlatformPermission('platform:finance:read'),
    validateRequest({ query: adminPaymentsQuerySchema }),
    adminController.listPayments,
  );
  router.get(
    '/refunds',
    requirePlatformPermission('platform:finance:read'),
    validateRequest({ query: adminRefundsQuerySchema }),
    adminController.listRefunds,
  );
  router.get(
    '/settlements',
    requirePlatformPermission('platform:finance:read'),
    validateRequest({ query: adminSettlementsQuerySchema }),
    adminController.listSettlements,
  );
  router.get(
    '/sos',
    requirePlatformPermission('platform:sos:read'),
    validateRequest({ query: adminSosQuerySchema }),
    adminController.listSos,
  );
  router.get(
    '/support/tickets',
    requirePlatformPermission('platform:support:read'),
    validateRequest({ query: adminSupportQuerySchema }),
    adminController.listSupportTickets,
  );

  router.get(
    '/roles',
    requirePlatformPermission('platform:roles:manage'),
    validateRequest({ query: adminPaginationQuerySchema }),
    adminController.listRoles,
  );
  router.post(
    '/roles',
    requirePlatformPermission('platform:roles:manage'),
    validateRequest({ body: assignPlatformRoleBodySchema }),
    adminController.assignRole,
  );
  router.post(
    '/roles/:assignmentId/revoke',
    requirePlatformPermission('platform:roles:manage'),
    validateRequest({ params: adminRoleAssignmentIdParamSchema, body: adminReasonBodySchema }),
    adminController.revokeRole,
  );

  return router;
}
