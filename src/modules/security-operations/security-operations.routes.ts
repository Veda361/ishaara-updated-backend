import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { requirePlatformPermission } from '../../middleware/platform-permission.js';
import { validateRequest } from '../../middleware/validation.js';
import { securityOperationsController } from './security-operations.controller.js';
import {
  adminActionSearchQuerySchema,
  alertActionBodySchema,
  auditLogSearchQuerySchema,
  createSecurityAlertBodySchema,
  listSecurityAlertsQuerySchema,
  retentionSweepBodySchema,
  securityAlertIdParamSchema,
  securitySummaryQuerySchema,
} from './security-operations.schema.js';

export interface SecurityOperationsRouterDeps {
  authMiddleware?: RequestHandler;
}

export function createSecurityOperationsRouter(deps: SecurityOperationsRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;

  router.use(authenticate);

  router.get(
    '/audit-logs',
    requirePlatformPermission('platform:audit:read'),
    validateRequest({ query: auditLogSearchQuerySchema }),
    securityOperationsController.searchAuditLogs,
  );
  router.get(
    '/admin-actions',
    requirePlatformPermission('platform:audit:read'),
    validateRequest({ query: adminActionSearchQuerySchema }),
    securityOperationsController.searchAdminActions,
  );
  router.get(
    '/summary',
    requirePlatformPermission('platform:security:read'),
    validateRequest({ query: securitySummaryQuerySchema }),
    securityOperationsController.summary,
  );
  router.get(
    '/alerts',
    requirePlatformPermission('platform:security:read'),
    validateRequest({ query: listSecurityAlertsQuerySchema }),
    securityOperationsController.listAlerts,
  );
  router.post(
    '/alerts',
    requirePlatformPermission('platform:security:manage'),
    validateRequest({ body: createSecurityAlertBodySchema }),
    securityOperationsController.createAlert,
  );
  router.post(
    '/alerts/:alertId/acknowledge',
    requirePlatformPermission('platform:security:manage'),
    validateRequest({ params: securityAlertIdParamSchema, body: alertActionBodySchema }),
    securityOperationsController.acknowledgeAlert,
  );
  router.post(
    '/alerts/:alertId/resolve',
    requirePlatformPermission('platform:security:manage'),
    validateRequest({ params: securityAlertIdParamSchema, body: alertActionBodySchema }),
    securityOperationsController.resolveAlert,
  );
  router.post(
    '/retention/sweep',
    requirePlatformPermission('platform:security:manage'),
    validateRequest({ body: retentionSweepBodySchema }),
    securityOperationsController.retentionSweep,
  );

  return router;
}
