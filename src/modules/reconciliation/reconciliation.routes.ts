import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { requirePlatformPermission } from '../../middleware/platform-permission.js';
import { validateRequest } from '../../middleware/validation.js';
import { reconciliationController } from './reconciliation.controller.js';
import {
  discrepancyIdParamSchema,
  listReconciliationsQuerySchema,
  reconciliationIdParamSchema,
  resolveDiscrepancyBodySchema,
  runReconciliationBodySchema,
} from './reconciliation.schema.js';

export interface ReconciliationRouterDeps {
  authMiddleware?: RequestHandler;
}

export function createReconciliationRouter(deps: ReconciliationRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;

  router.use(authenticate);

  router.post(
    '/run',
    requirePlatformPermission('platform:reconciliation:run'),
    validateRequest({ body: runReconciliationBodySchema }),
    reconciliationController.run,
  );
  router.get(
    '/',
    requirePlatformPermission('platform:finance:read'),
    validateRequest({ query: listReconciliationsQuerySchema }),
    reconciliationController.list,
  );
  router.get(
    '/:reconciliationId',
    requirePlatformPermission('platform:finance:read'),
    validateRequest({ params: reconciliationIdParamSchema }),
    reconciliationController.getById,
  );
  router.post(
    '/discrepancies/:discrepancyId/resolve',
    requirePlatformPermission('platform:reconciliation:resolve'),
    validateRequest({ params: discrepancyIdParamSchema, body: resolveDiscrepancyBodySchema }),
    reconciliationController.resolveDiscrepancy,
  );

  return router;
}
