import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { requirePlatformPermissionWithError } from '../../middleware/platform-permission.js';
import { createSosTriggerRateLimiter } from '../../middleware/rate-limit.js';
import { validateRequest } from '../../middleware/validation.js';
import { sosController } from './sos.controller.js';
import {
  assignSosSchema,
  createSosSchema,
  resolveSosSchema,
  sosActionNotesSchema,
  sosIncidentIdParamSchema,
} from './sos.schema.js';

export interface SosRouterDeps {
  authMiddleware?: RequestHandler;
  reviewerMiddleware?: RequestHandler;
}

export function createSosRouter(deps: SosRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;
  const staffSosManage =
    deps.reviewerMiddleware ??
    requirePlatformPermissionWithError(
      'REVIEWER_REQUIRED',
      'Platform safety or reviewer authorization is required for this action',
      'platform:sos:manage',
    );

  router.use(authenticate);
  const sosLimiter = createSosTriggerRateLimiter();

  router.post('/', sosLimiter, validateRequest({ body: createSosSchema }), sosController.trigger);
  router.get('/me', sosController.listMine);
  router.get(
    '/:incidentId',
    validateRequest({ params: sosIncidentIdParamSchema }),
    sosController.getById,
  );
  router.post(
    '/:incidentId/acknowledge',
    validateRequest({ params: sosIncidentIdParamSchema, body: sosActionNotesSchema }),
    sosController.acknowledge,
  );
  router.post(
    '/:incidentId/escalate',
    sosLimiter,
    validateRequest({ params: sosIncidentIdParamSchema, body: sosActionNotesSchema }),
    sosController.escalate,
  );
  router.post(
    '/:incidentId/assign',
    staffSosManage,
    validateRequest({ params: sosIncidentIdParamSchema, body: assignSosSchema }),
    sosController.assign,
  );
  router.post(
    '/:incidentId/resolve',
    staffSosManage,
    validateRequest({ params: sosIncidentIdParamSchema, body: resolveSosSchema }),
    sosController.resolve,
  );
  router.post(
    '/:incidentId/close',
    staffSosManage,
    validateRequest({ params: sosIncidentIdParamSchema, body: sosActionNotesSchema }),
    sosController.close,
  );

  return router;
}
