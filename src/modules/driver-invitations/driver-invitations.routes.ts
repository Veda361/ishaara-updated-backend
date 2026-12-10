import { Router } from 'express';
import { createRequireAgencyContext } from '../../middleware/agency-context.js';
import { requireAuth } from '../../middleware/authentication.js';
import { validateRequest } from '../../middleware/validation.js';
import { AGENCY_ROLES } from '../../shared/constants/roles.js';
import { agencyIdParamsSchema } from '../agencies/agencies.schema.js';
import { DriverInvitationsController } from './driver-invitations.controller.js';
import {
  createInvitationSchema,
  invitationIdParamsSchema,
  invitationTokenParamsSchema,
} from './driver-invitations.schema.js';
import { type DriverInvitationsService } from './driver-invitations.service.js';

export function createAgencyInvitationsRouter(
  options: {
    authMiddleware?: typeof requireAuth;
    agencyContextFactory?: typeof createRequireAgencyContext;
    service?: DriverInvitationsService;
  } = {},
): Router {
  const router = Router({ mergeParams: true });
  const authenticate = options.authMiddleware ?? requireAuth;
  const requireAgency = options.agencyContextFactory ?? createRequireAgencyContext;
  const controller = new DriverInvitationsController(options.service);

  router.use(authenticate);

  router.post(
    '/:agencyId/invitations',
    validateRequest({ params: agencyIdParamsSchema }),
    requireAgency([AGENCY_ROLES.AGENCY_OWNER, AGENCY_ROLES.AGENCY_MANAGER]),
    validateRequest({ body: createInvitationSchema }),
    controller.create,
  );

  router.get(
    '/:agencyId/invitations',
    validateRequest({ params: agencyIdParamsSchema }),
    requireAgency([AGENCY_ROLES.AGENCY_OWNER, AGENCY_ROLES.AGENCY_MANAGER]),
    controller.list,
  );

  router.post(
    '/:agencyId/invitations/:invitationId/resend',
    validateRequest({ params: invitationIdParamsSchema }),
    requireAgency([AGENCY_ROLES.AGENCY_OWNER, AGENCY_ROLES.AGENCY_MANAGER]),
    controller.resend,
  );

  router.post(
    '/:agencyId/invitations/:invitationId/revoke',
    validateRequest({ params: invitationIdParamsSchema }),
    requireAgency([AGENCY_ROLES.AGENCY_OWNER, AGENCY_ROLES.AGENCY_MANAGER]),
    controller.revoke,
  );

  return router;
}

export function createPublicInvitationsRouter(
  options: {
    authMiddleware?: typeof requireAuth;
    service?: DriverInvitationsService;
  } = {},
): Router {
  const router = Router();
  const authenticate = options.authMiddleware ?? requireAuth;
  const controller = new DriverInvitationsController(options.service);

  router.get(
    '/:token',
    validateRequest({ params: invitationTokenParamsSchema }),
    controller.validateToken,
  );

  router.post(
    '/:token/accept',
    authenticate,
    validateRequest({ params: invitationTokenParamsSchema }),
    controller.acceptToken,
  );

  router.post(
    '/:token/reject',
    authenticate,
    validateRequest({ params: invitationTokenParamsSchema }),
    controller.rejectToken,
  );

  return router;
}
