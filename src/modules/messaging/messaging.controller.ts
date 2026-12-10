import type { Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendCreated, sendPaginated, sendSuccess } from '../../shared/utils/response.js';
import type {
  CreateConversationBody,
  ListMessagesQuery,
  ReportConversationBody,
  SendMessageBody,
} from './messaging.schema.js';
import { messagingService } from './messaging.service.js';

function requireUserId(req: Request): string {
  if (!req.auth) {
    throw new UnauthorizedError('Authentication required');
  }
  return req.auth.user.id;
}

export const messagingController = {
  createConversation: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const body = req.body as CreateConversationBody;
    const conversation = await messagingService.createOrGetConversation({
      actorUserId: userId,
      bookingId: body.bookingId,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, conversation, 'Conversation ready');
  },

  listConversations: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const conversations = await messagingService.listMyConversations(userId);
    sendSuccess(res, conversations, 'Conversations retrieved');
  },

  listMessages: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const conversationId = getRequiredParam(req, 'conversationId');
    const validated = res.locals['validated'] as { query?: ListMessagesQuery } | undefined;
    const query = validated?.query ?? { page: 1, limit: 20 };
    const { items, total } = await messagingService.listMessages(userId, conversationId, query);
    sendPaginated(
      res,
      items,
      {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
      'Messages retrieved',
    );
  },

  sendMessage: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const conversationId = getRequiredParam(req, 'conversationId');
    const body = req.body as SendMessageBody;
    const { message, idempotentReplay } = await messagingService.sendMessage({
      actorUserId: userId,
      conversationId,
      input: body,
      requestId: req.requestId,
    });
    if (idempotentReplay) {
      sendSuccess(res, message, 'Existing idempotent message returned');
      return;
    }
    sendCreated(res, message, 'Message sent');
  },

  markRead: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const conversationId = getRequiredParam(req, 'conversationId');
    const result = await messagingService.markConversationRead({
      actorUserId: userId,
      conversationId,
      requestId: req.requestId,
    });
    sendSuccess(res, result, 'Conversation read receipts updated');
  },

  reportConversation: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const conversationId = getRequiredParam(req, 'conversationId');
    const body = req.body as ReportConversationBody;
    const conv = await messagingService.reportConversation({
      actorUserId: userId,
      conversationId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, conv, 'Conversation reported for safety moderation');
  },

  deleteMessage: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const conversationId = getRequiredParam(req, 'conversationId');
    const messageId = getRequiredParam(req, 'messageId');
    const result = await messagingService.softDeleteOwnMessage({
      actorUserId: userId,
      conversationId,
      messageId,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, result, 'Message deleted');
  },
};
