import { Router, type RequestHandler } from 'express';
import { createRequireAgencyContext } from '../../middleware/agency-context.js';
import { requireAuth } from '../../middleware/authentication.js';
import { requirePlatformPermission } from '../../middleware/platform-permission.js';
import { validateRequest } from '../../middleware/validation.js';
import { AGENCY_ROLES } from '../../shared/constants/roles.js';
import { analyticsController } from './analytics.controller.js';
import {
  analyticsOverviewQuerySchema,
  analyticsPaginatedReportQuerySchema,
} from './analytics.schema.js';

export interface AnalyticsRouterDeps {
  authMiddleware?: RequestHandler;
}

export function createAnalyticsRouter(deps: AnalyticsRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;

  router.use(authenticate);

  router.get(
    '/platform/overview',
    requirePlatformPermission('platform:analytics:read'),
    validateRequest({ query: analyticsOverviewQuerySchema }),
    analyticsController.platformOverview,
  );
  router.get(
    '/platform/drivers/utilization',
    requirePlatformPermission('platform:analytics:read'),
    validateRequest({ query: analyticsPaginatedReportQuerySchema }),
    analyticsController.driverUtilization,
  );
  router.get(
    '/platform/agencies/performance',
    requirePlatformPermission('platform:analytics:read'),
    validateRequest({ query: analyticsPaginatedReportQuerySchema }),
    analyticsController.agencyPerformance,
  );

  // Tenant-isolated agency analytics
  router.get(
    '/agency/overview',
    createRequireAgencyContext([AGENCY_ROLES.AGENCY_OWNER, AGENCY_ROLES.AGENCY_MANAGER]),
    validateRequest({ query: analyticsOverviewQuerySchema }),
    analyticsController.agencyOverview,
  );

  return router;
}
