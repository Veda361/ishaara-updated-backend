import { Router } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { validateRequest } from '../../middleware/validation.js';
import { UsersController } from './users.controller.js';
import {
  accountLifecycleReasonSchema,
  sessionIdParamsSchema,
  updateMyProfileSchema,
} from './users.schema.js';
import { type UsersService } from './users.service.js';

export function createUsersRouter(
  options: {
    authMiddleware?: typeof requireAuth;
    service?: UsersService;
  } = {},
): Router {
  const router = Router();
  const authenticate = options.authMiddleware ?? requireAuth;
  const controller = new UsersController(options.service);

  router.use(authenticate);

  router.get('/me', controller.getMe);
  router.patch('/me', validateRequest({ body: updateMyProfileSchema }), controller.updateMe);
  router.get('/me/account-status', controller.getAccountStatus);
  router.post(
    '/me/deactivate',
    validateRequest({ body: accountLifecycleReasonSchema }),
    controller.deactivateAccount,
  );
  router.post(
    '/me/request-deletion',
    validateRequest({ body: accountLifecycleReasonSchema }),
    controller.requestDeletion,
  );
  router.get('/me/sessions', controller.listSessions);
  router.post(
    '/me/sessions/:sessionId/revoke',
    validateRequest({ params: sessionIdParamsSchema }),
    controller.revokeSession,
  );

  return router;
}
