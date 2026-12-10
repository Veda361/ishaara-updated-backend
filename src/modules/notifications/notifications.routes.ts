import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { validateRequest } from '../../middleware/validation.js';
import { notificationsController } from './notifications.controller.js';
import {
  listNotificationsQuerySchema,
  notificationIdParamSchema,
  updateNotificationPreferencesSchema,
} from './notifications.schema.js';

export interface NotificationsRouterDeps {
  authMiddleware?: RequestHandler;
}

export function createNotificationsRouter(deps: NotificationsRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;

  router.use(authenticate);

  router.get(
    '/',
    validateRequest({ query: listNotificationsQuerySchema }),
    notificationsController.listMine,
  );
  router.post(
    '/:notificationId/read',
    validateRequest({ params: notificationIdParamSchema }),
    notificationsController.markRead,
  );
  router.get('/preferences', notificationsController.getPreferences);
  router.put(
    '/preferences',
    validateRequest({ body: updateNotificationPreferencesSchema }),
    notificationsController.updatePreferences,
  );

  return router;
}
