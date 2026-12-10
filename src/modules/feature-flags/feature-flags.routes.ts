import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { requirePlatformPermission } from '../../middleware/platform-permission.js';
import { validateRequest } from '../../middleware/validation.js';
import { featureFlagsController } from './feature-flags.controller.js';
import { featureFlagKeyParamSchema, upsertFeatureFlagBodySchema } from './feature-flags.schema.js';

export interface FeatureFlagsRouterDeps {
  authMiddleware?: RequestHandler;
}

export function createFeatureFlagsRouter(deps: FeatureFlagsRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;

  router.use(authenticate);

  router.get('/', requirePlatformPermission('platform:flags:read'), featureFlagsController.list);
  router.get(
    '/:key',
    requirePlatformPermission('platform:flags:read'),
    validateRequest({ params: featureFlagKeyParamSchema }),
    featureFlagsController.getOne,
  );
  router.put(
    '/:key',
    requirePlatformPermission('platform:flags:manage'),
    validateRequest({ params: featureFlagKeyParamSchema, body: upsertFeatureFlagBodySchema }),
    featureFlagsController.upsert,
  );

  return router;
}
