import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { validateRequest } from '../../middleware/validation.js';
import { paymentsController } from './payments.controller.js';
import {
  createPaymentOrderSchema,
  listMyPaymentsQuerySchema,
  paymentIdParamSchema,
  requestRefundSchema,
  verifyPaymentSchema,
  webhookProviderParamSchema,
} from './payments.schema.js';

export interface PaymentsRouterDeps {
  authMiddleware?: RequestHandler;
}

export function createPaymentsRouter(deps: PaymentsRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;

  // Signed webhook ingestion must be publicly reachable by gateways (verified via HMAC signature, not session cookie).
  router.post(
    '/webhooks/:provider',
    validateRequest({ params: webhookProviderParamSchema }),
    paymentsController.webhook,
  );

  router.use(authenticate);

  router.post(
    '/orders',
    validateRequest({ body: createPaymentOrderSchema }),
    paymentsController.createOrder,
  );
  router.post('/verify', validateRequest({ body: verifyPaymentSchema }), paymentsController.verify);
  router.post(
    '/refunds',
    validateRequest({ body: requestRefundSchema }),
    paymentsController.requestRefund,
  );
  router.get(
    '/me',
    validateRequest({ query: listMyPaymentsQuerySchema }),
    paymentsController.listMine,
  );
  router.get(
    '/:paymentId',
    validateRequest({ params: paymentIdParamSchema }),
    paymentsController.getById,
  );

  return router;
}
