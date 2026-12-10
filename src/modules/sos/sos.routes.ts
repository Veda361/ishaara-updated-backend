import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { requirePlatformReviewer } from '../../middleware/platform-reviewer.js';
import { validateRequest } from '../../middleware/validation.js';
import { sosController } from './sos.controller.js';
import {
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
  const reviewerOnly = deps.reviewerMiddleware ?? requirePlatformReviewer;

  router.use(authenticate);

  router.post('/', validateRequest({ body: createSosSchema }), sosController.trigger);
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
    validateRequest({ params: sosIncidentIdParamSchema, body: sosActionNotesSchema }),
    sosController.escalate,
  );
  router.post(
    '/:incidentId/resolve',
    reviewerOnly,
    validateRequest({ params: sosIncidentIdParamSchema, body: resolveSosSchema }),
    sosController.resolve,
  );
  router.post(
    '/:incidentId/close',
    reviewerOnly,
    validateRequest({ params: sosIncidentIdParamSchema, body: sosActionNotesSchema }),
    sosController.close,
  );

  return router;
}
