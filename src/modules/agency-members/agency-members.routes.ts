import { Router } from 'express';
import { createRequireAgencyContext } from '../../middleware/agency-context.js';
import { requireAuth } from '../../middleware/authentication.js';
import { validateRequest } from '../../middleware/validation.js';
import { AGENCY_ROLES } from '../../shared/constants/roles.js';
import { agencyIdParamsSchema } from '../agencies/agencies.schema.js';
import { AgencyMembersController } from './agency-members.controller.js';
import {
  agencyDriverParamsSchema,
  membershipIdParamsSchema,
  reviewAgencyDriverSchema,
  revokeMembershipSchema,
  updateAgencyMembershipSchema,
} from './agency-members.schema.js';
import { type AgencyMembersService } from './agency-members.service.js';

export function createAgencyMembersRouter(
  options: {
    authMiddleware?: typeof requireAuth;
    agencyContextFactory?: typeof createRequireAgencyContext;
    service?: AgencyMembersService;
  } = {},
): Router {
  const router = Router({ mergeParams: true });
  const authenticate = options.authMiddleware ?? requireAuth;
  const requireAgency = options.agencyContextFactory ?? createRequireAgencyContext;
  const controller = new AgencyMembersController(options.service);

  router.use(authenticate);

  router.get(
    '/:agencyId/members',
    validateRequest({ params: agencyIdParamsSchema }),
    requireAgency([AGENCY_ROLES.AGENCY_OWNER, AGENCY_ROLES.AGENCY_MANAGER]),
    controller.list,
  );

  router.get(
    '/:agencyId/drivers',
    validateRequest({ params: agencyIdParamsSchema }),
    requireAgency([AGENCY_ROLES.AGENCY_OWNER, AGENCY_ROLES.AGENCY_MANAGER]),
    controller.listDrivers,
  );

  router.patch(
    '/:agencyId/members/:membershipId',
    validateRequest({ params: membershipIdParamsSchema }),
    requireAgency([AGENCY_ROLES.AGENCY_OWNER]),
    validateRequest({ body: updateAgencyMembershipSchema }),
    controller.update,
  );

  router.delete(
    '/:agencyId/members/:membershipId',
    validateRequest({ params: membershipIdParamsSchema }),
    requireAgency([AGENCY_ROLES.AGENCY_OWNER]),
    validateRequest({ body: revokeMembershipSchema }),
    controller.revoke,
  );

  router.patch(
    '/:agencyId/drivers/:driverProfileId/approval',
    validateRequest({ params: agencyDriverParamsSchema }),
    requireAgency([AGENCY_ROLES.AGENCY_OWNER, AGENCY_ROLES.AGENCY_MANAGER]),
    validateRequest({ body: reviewAgencyDriverSchema }),
    controller.reviewDriver,
  );

  return router;
}
