import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { requirePlatformPermission } from '../../middleware/platform-permission.js';
import { validateRequest } from '../../middleware/validation.js';
import { notificationsController } from './notifications.controller.js';
import {
  deliveryAnalyticsQuerySchema,
  deviceTokenIdParamSchema,
  listNotificationsQuerySchema,
  notificationIdParamSchema,
  registerDeviceTokenSchema,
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

  // Push Device Tokens (Phase 6)
  router.get('/device-tokens', notificationsController.listDeviceTokens);
  router.post(
    '/device-tokens',
    validateRequest({ body: registerDeviceTokenSchema }),
    notificationsController.registerDeviceToken,
  );
  router.delete(
    '/device-tokens/:tokenId',
    validateRequest({ params: deviceTokenIdParamSchema }),
    notificationsController.revokeDeviceToken,
  );

  // Public Web Push SDK Config for authenticated clients (returns non-secret Web SDK keys + VAPID key only)
  router.get('/push-config', notificationsController.pushConfig);

  // Delivery Analytics (Platform Observability / Analytics only)
  router.get(
    '/analytics',
    requirePlatformPermission('platform:analytics:read', 'platform:observability:read'),
    validateRequest({ query: deliveryAnalyticsQuerySchema }),
    notificationsController.deliveryAnalytics,
  );

  return router;
}
