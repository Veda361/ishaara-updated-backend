import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { requirePlatformPermission } from '../../middleware/platform-permission.js';
import { validateRequest } from '../../middleware/validation.js';
import { moderationController } from './moderation.controller.js';
import {
  createModerationCaseBodySchema,
  listModerationCasesQuerySchema,
  moderateConversationBodySchema,
  moderateRatingBodySchema,
  moderationCaseIdParamSchema,
  moderationConversationIdParamSchema,
  moderationPaginationSchema,
  moderationRatingIdParamSchema,
  reviewModerationCaseBodySchema,
} from './moderation.schema.js';

export interface ModerationRouterDeps {
  authMiddleware?: RequestHandler;
}

export function createModerationRouter(deps: ModerationRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;

  router.use(authenticate);

  router.get(
    '/cases',
    requirePlatformPermission('platform:moderation:read'),
    validateRequest({ query: listModerationCasesQuerySchema }),
    moderationController.listCases,
  );
  router.get(
    '/queues/ratings',
    requirePlatformPermission('platform:moderation:read'),
    validateRequest({ query: moderationPaginationSchema }),
    moderationController.reportedRatings,
  );
  router.get(
    '/queues/conversations',
    requirePlatformPermission('platform:moderation:read'),
    validateRequest({ query: moderationPaginationSchema }),
    moderationController.reportedConversations,
  );
  router.get(
    '/queues/verifications',
    requirePlatformPermission('platform:verification:review'),
    validateRequest({ query: moderationPaginationSchema }),
    moderationController.verificationQueue,
  );
  router.post(
    '/cases',
    requirePlatformPermission('platform:moderation:manage'),
    validateRequest({ body: createModerationCaseBodySchema }),
    moderationController.createCase,
  );
  router.post(
    '/cases/:caseId/review',
    requirePlatformPermission('platform:moderation:manage'),
    validateRequest({ params: moderationCaseIdParamSchema, body: reviewModerationCaseBodySchema }),
    moderationController.reviewCase,
  );
  router.post(
    '/ratings/:ratingId/review',
    requirePlatformPermission('platform:moderation:manage'),
    validateRequest({ params: moderationRatingIdParamSchema, body: moderateRatingBodySchema }),
    moderationController.moderateRating,
  );
  router.post(
    '/conversations/:conversationId/review',
    requirePlatformPermission('platform:moderation:manage'),
    validateRequest({
      params: moderationConversationIdParamSchema,
      body: moderateConversationBodySchema,
    }),
    moderationController.moderateConversation,
  );

  return router;
}
