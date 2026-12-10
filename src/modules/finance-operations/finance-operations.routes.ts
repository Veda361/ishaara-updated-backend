import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { requirePlatformPermission } from '../../middleware/platform-permission.js';
import { validateRequest } from '../../middleware/validation.js';
import { financeOperationsController } from './finance-operations.controller.js';
import {
  failedPaymentsQuerySchema,
  financeDateRangeQuerySchema,
  financePaginatedQuerySchema,
  refundMonitorQuerySchema,
  settlementMonitorQuerySchema,
} from './finance-operations.schema.js';

export interface FinanceOperationsRouterDeps {
  authMiddleware?: RequestHandler;
}

export function createFinanceOperationsRouter(deps: FinanceOperationsRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;

  router.use(authenticate, requirePlatformPermission('platform:finance:read'));

  router.get(
    '/dashboard',
    validateRequest({ query: financeDateRangeQuerySchema }),
    financeOperationsController.dashboard,
  );
  router.get(
    '/failed-payments',
    validateRequest({ query: failedPaymentsQuerySchema }),
    financeOperationsController.failedPayments,
  );
  router.get(
    '/refunds',
    validateRequest({ query: refundMonitorQuerySchema }),
    financeOperationsController.refunds,
  );
  router.get(
    '/settlements',
    validateRequest({ query: settlementMonitorQuerySchema }),
    financeOperationsController.settlements,
  );
  router.get(
    '/payables/agencies',
    validateRequest({ query: financePaginatedQuerySchema }),
    financeOperationsController.agencyPayables,
  );
  router.get(
    '/payables/drivers',
    validateRequest({ query: financePaginatedQuerySchema }),
    financeOperationsController.driverPayables,
  );
  router.get(
    '/commissions',
    validateRequest({ query: financeDateRangeQuerySchema }),
    financeOperationsController.commissions,
  );

  return router;
}
