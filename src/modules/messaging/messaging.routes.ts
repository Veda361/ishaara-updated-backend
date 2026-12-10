import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { createMessageRateLimiter } from '../../middleware/rate-limit.js';
import { validateRequest } from '../../middleware/validation.js';
import { messagingController } from './messaging.controller.js';
import {
  conversationIdParamSchema,
  conversationMessageParamSchema,
  createConversationSchema,
  listMessagesQuerySchema,
  reportConversationSchema,
  sendMessageSchema,
} from './messaging.schema.js';

export interface MessagingRouterDeps {
  authMiddleware?: RequestHandler;
}

export function createMessagingRouter(deps: MessagingRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;

  router.use(authenticate);

  router.post(
    '/',
    validateRequest({ body: createConversationSchema }),
    messagingController.createConversation,
  );
  router.get('/', messagingController.listConversations);
  router.get(
    '/:conversationId/messages',
    validateRequest({ params: conversationIdParamSchema, query: listMessagesQuerySchema }),
    messagingController.listMessages,
  );
  router.post(
    '/:conversationId/messages',
    createMessageRateLimiter(),
    validateRequest({ params: conversationIdParamSchema, body: sendMessageSchema }),
    messagingController.sendMessage,
  );
  router.post(
    '/:conversationId/read',
    validateRequest({ params: conversationIdParamSchema }),
    messagingController.markRead,
  );
  router.post(
    '/:conversationId/report',
    validateRequest({ params: conversationIdParamSchema, body: reportConversationSchema }),
    messagingController.reportConversation,
  );
  router.delete(
    '/:conversationId/messages/:messageId',
    validateRequest({ params: conversationMessageParamSchema }),
    messagingController.deleteMessage,
  );

  return router;
}
