import type { Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendCreated, sendPaginated, sendSuccess } from '../../shared/utils/response.js';
import type { CreateRatingBody, ListRatingsQuery, ReportRatingBody } from './ratings.schema.js';
import { ratingsService } from './ratings.service.js';

function requireUserId(req: Request): string {
  if (!req.auth) {
    throw new UnauthorizedError('Authentication required');
  }
  return req.auth.user.id;
}

export const ratingsController = {
  create: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const body = req.body as CreateRatingBody;
    const rating = await ratingsService.createRating({
      actorUserId: userId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, rating, 'Rating submitted');
  },

  getUserSummary: async (req: Request, res: Response): Promise<void> => {
    requireUserId(req);
    const userId = getRequiredParam(req, 'userId');
    const validated = res.locals['validated'] as { query?: ListRatingsQuery } | undefined;
    const query = validated?.query ?? { page: 1, limit: 20 };
    const { total, ...summary } = await ratingsService.getUserRatingsSummary(userId, query);
    sendPaginated(
      res,
      [summary],
      {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
      'User rating summary retrieved',
    );
  },

  getBookingRatings: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const bookingId = getRequiredParam(req, 'bookingId');
    const ratings = await ratingsService.getBookingRatings(userId, bookingId);
    sendSuccess(res, ratings, 'Booking ratings retrieved');
  },

  report: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const ratingId = getRequiredParam(req, 'ratingId');
    const body = req.body as ReportRatingBody;
    const rating = await ratingsService.reportRating({
      actorUserId: userId,
      ratingId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, rating, 'Rating flagged for moderation');
  },
};
