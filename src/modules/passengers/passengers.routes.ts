import { Router } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { validateRequest } from '../../middleware/validation.js';
import { PassengersController } from './passengers.controller.js';
import { upsertPassengerProfileSchema } from './passengers.schema.js';
import { type PassengersService } from './passengers.service.js';

export function createPassengersRouter(
  options: {
    authMiddleware?: typeof requireAuth;
    service?: PassengersService;
  } = {},
): Router {
  const router = Router();
  const authenticate = options.authMiddleware ?? requireAuth;
  const controller = new PassengersController(options.service);

  router.use(authenticate);

  router.get('/me', controller.getMe);
  router.put('/me', validateRequest({ body: upsertPassengerProfileSchema }), controller.updateMe);

  return router;
}
