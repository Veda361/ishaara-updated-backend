import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import { getValidatedQuery } from '../../middleware/validation.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendPaginated, sendSuccess } from '../../shared/utils/response.js';
import type { AdminActor } from '../admin/admin.service.js';
import type {
  createModerationCaseBodySchema,
  listModerationCasesQuerySchema,
  moderateConversationBodySchema,
  moderateRatingBodySchema,
  moderationPaginationSchema,
  reviewModerationCaseBodySchema,
} from './moderation.schema.js';
import { moderationService } from './moderation.service.js';

function actorFromRequest(req: Request): AdminActor {
  if (!req.auth) {
    throw new Error('Authentication required');
  }
  return {
    userId: req.auth.user.id,
    actorRole: req.platformAuth?.primaryRole ?? 'PLATFORM_REVIEWER',
    requestId: req.requestId,
    ...(req.ip ? { ipAddress: req.ip } : {}),
  };
}

function pageMeta(page: number, limit: number, total: number) {
  return { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

export class ModerationController {
  listCases = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof listModerationCasesQuerySchema>>(res);
      const result = await moderationService.listModerationCases(q);
      sendPaginated(
        res,
        result.items,
        pageMeta(q.page, q.limit, result.total),
        'Moderation cases retrieved',
      );
    } catch (error) {
      next(error);
    }
  };

  reportedRatings = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof moderationPaginationSchema>>(res);
      const result = await moderationService.listReportedRatings(q);
      sendPaginated(
        res,
        result.items,
        pageMeta(q.page, q.limit, result.total),
        'Reported ratings queue retrieved',
      );
    } catch (error) {
      next(error);
    }
  };

  reportedConversations = async (
    _req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof moderationPaginationSchema>>(res);
      const result = await moderationService.listReportedConversations(q);
      sendPaginated(
        res,
        result.items,
        pageMeta(q.page, q.limit, result.total),
        'Reported conversations queue retrieved',
      );
    } catch (error) {
      next(error);
    }
  };

  verificationQueue = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof moderationPaginationSchema>>(res);
      const result = await moderationService.listPendingVerificationQueue(q);
      sendPaginated(
        res,
        result.items,
        pageMeta(q.page, q.limit, result.total),
        'Verification review queue retrieved',
      );
    } catch (error) {
      next(error);
    }
  };

  createCase = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = req.body as z.infer<typeof createModerationCaseBodySchema>;
      const created = await moderationService.createModerationCase(actorFromRequest(req), body);
      sendSuccess(res, created, 'Moderation case created', 201);
    } catch (error) {
      next(error);
    }
  };

  reviewCase = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caseId = getRequiredParam(req, 'caseId');
      const body = req.body as z.infer<typeof reviewModerationCaseBodySchema>;
      const updated = await moderationService.reviewModerationCase(
        actorFromRequest(req),
        caseId,
        body,
      );
      sendSuccess(res, updated, 'Moderation case updated');
    } catch (error) {
      next(error);
    }
  };

  moderateRating = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ratingId = getRequiredParam(req, 'ratingId');
      const body = req.body as z.infer<typeof moderateRatingBodySchema>;
      const updated = await moderationService.moderateRating(actorFromRequest(req), ratingId, body);
      sendSuccess(res, updated, 'Rating moderation decision applied');
    } catch (error) {
      next(error);
    }
  };

  moderateConversation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const conversationId = getRequiredParam(req, 'conversationId');
      const body = req.body as z.infer<typeof moderateConversationBodySchema>;
      const updated = await moderationService.moderateConversation(
        actorFromRequest(req),
        conversationId,
        body,
      );
      sendSuccess(res, updated, 'Conversation moderation decision applied');
    } catch (error) {
      next(error);
    }
  };
}

export const moderationController = new ModerationController();
