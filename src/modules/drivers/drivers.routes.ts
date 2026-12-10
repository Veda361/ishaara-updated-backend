import { Router } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { validateRequest } from '../../middleware/validation.js';
import { DriversController } from './drivers.controller.js';
import {
  onboardDriverSchema,
  submitDriverDocumentSchema,
  updateDriverProfileSchema,
} from './drivers.schema.js';
import { type DriversService } from './drivers.service.js';

export function createDriversRouter(
  options: {
    authMiddleware?: typeof requireAuth;
    service?: DriversService;
  } = {},
): Router {
  const router = Router();
  const authenticate = options.authMiddleware ?? requireAuth;
  const controller = new DriversController(options.service);

  router.use(authenticate);

  router.post('/onboard', validateRequest({ body: onboardDriverSchema }), controller.onboard);
  router.get('/me', controller.getMe);
  router.patch('/me', validateRequest({ body: updateDriverProfileSchema }), controller.updateMe);
  router.get('/me/verification', controller.getVerificationStatus);
  router.post(
    '/me/documents',
    validateRequest({ body: submitDriverDocumentSchema }),
    controller.submitDocument,
  );

  return router;
}
