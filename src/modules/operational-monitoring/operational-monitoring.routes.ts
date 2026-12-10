import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { requirePlatformPermission } from '../../middleware/platform-permission.js';
import { validateRequest } from '../../middleware/validation.js';
import { operationalMonitoringController } from './operational-monitoring.controller.js';
import {
  failedJobsQuerySchema,
  snapshotHistoryQuerySchema,
} from './operational-monitoring.schema.js';

export interface OperationalMonitoringRouterDeps {
  authMiddleware?: RequestHandler;
}

export function createOperationalMonitoringRouter(
  deps: OperationalMonitoringRouterDeps = {},
): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;

  router.use(authenticate, requirePlatformPermission('platform:observability:read'));

  router.get('/metrics', operationalMonitoringController.metrics);
  router.get(
    '/jobs/failed',
    validateRequest({ query: failedJobsQuerySchema }),
    operationalMonitoringController.failedJobs,
  );
  router.get(
    '/snapshots',
    validateRequest({ query: snapshotHistoryQuerySchema }),
    operationalMonitoringController.listSnapshots,
  );
  router.post('/snapshots', operationalMonitoringController.captureSnapshot);

  return router;
}
