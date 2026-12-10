import { Router } from 'express';
import { createRequireAgencyContext } from '../../middleware/agency-context.js';
import { requireAuth } from '../../middleware/authentication.js';
import { validateRequest } from '../../middleware/validation.js';
import { AGENCY_ROLES } from '../../shared/constants/roles.js';
import { AgenciesController } from './agencies.controller.js';
import {
  agencyIdParamsSchema,
  createAgencySchema,
  submitAgencyDocumentSchema,
  updateAgencySchema,
} from './agencies.schema.js';
import { type AgenciesService } from './agencies.service.js';

export function createAgenciesRouter(
  options: {
    authMiddleware?: typeof requireAuth;
    agencyContextFactory?: typeof createRequireAgencyContext;
    service?: AgenciesService;
  } = {},
): Router {
  const router = Router();
  const authenticate = options.authMiddleware ?? requireAuth;
  const requireAgency = options.agencyContextFactory ?? createRequireAgencyContext;
  const controller = new AgenciesController(options.service);

  router.use(authenticate);

  router.post('/', validateRequest({ body: createAgencySchema }), controller.register);

  router.get(
    '/:agencyId',
    validateRequest({ params: agencyIdParamsSchema }),
    requireAgency([
      AGENCY_ROLES.AGENCY_OWNER,
      AGENCY_ROLES.AGENCY_MANAGER,
      AGENCY_ROLES.AGENCY_DRIVER,
    ]),
    controller.getById,
  );

  router.patch(
    '/:agencyId',
    validateRequest({ params: agencyIdParamsSchema }),
    requireAgency([AGENCY_ROLES.AGENCY_OWNER]),
    validateRequest({ body: updateAgencySchema }),
    controller.update,
  );

  router.get(
    '/:agencyId/verification',
    validateRequest({ params: agencyIdParamsSchema }),
    requireAgency([AGENCY_ROLES.AGENCY_OWNER, AGENCY_ROLES.AGENCY_MANAGER]),
    controller.getVerification,
  );

  router.post(
    '/:agencyId/verification/documents',
    validateRequest({ params: agencyIdParamsSchema }),
    requireAgency([AGENCY_ROLES.AGENCY_OWNER, AGENCY_ROLES.AGENCY_MANAGER]),
    validateRequest({ body: submitAgencyDocumentSchema }),
    controller.submitDocument,
  );

  return router;
}
