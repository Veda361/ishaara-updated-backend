import type { Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendSuccess } from '../../shared/utils/response.js';
import type {
  IngestLocationBody,
  TrackingHistoryQuery,
  TrackingLifecycleBody,
} from './tracking.schema.js';
import { trackingService } from './tracking.service.js';

function requireUserId(req: Request): string {
  if (!req.auth) {
    throw new UnauthorizedError('Authentication required');
  }
  return req.auth.user.id;
}

export const trackingController = {
  ingestLocation: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const body = req.body as IngestLocationBody;
    const state = await trackingService.ingestLocation({
      actorUserId: userId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, state, 'Location updated');
  },

  updateLifecycle: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const journeyId = getRequiredParam(req, 'journeyId');
    const body = req.body as TrackingLifecycleBody;
    const state = await trackingService.updateTrackingLifecycle({
      actorUserId: userId,
      journeyId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, state, 'Journey tracking lifecycle updated');
  },

  getJourneyTracking: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const journeyId = getRequiredParam(req, 'journeyId');
    const state = await trackingService.getJourneyTrackingState(userId, journeyId);
    sendSuccess(res, state, 'Journey tracking state retrieved');
  },

  getJourneyHistory: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const journeyId = getRequiredParam(req, 'journeyId');
    const validated = res.locals['validated'] as { query?: TrackingHistoryQuery } | undefined;
    const query = validated?.query ?? { limit: 50 };
    const points = await trackingService.getJourneyLocationHistory(userId, journeyId, query);
    sendSuccess(res, points, 'Journey location history retrieved');
  },
};
