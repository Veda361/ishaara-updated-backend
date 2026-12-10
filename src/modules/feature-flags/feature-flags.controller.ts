import type { NextFunction, Request, Response } from 'express';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendSuccess } from '../../shared/utils/response.js';
import type { AdminActor } from '../admin/admin.service.js';
import type { UpsertFeatureFlagBody } from './feature-flags.schema.js';
import { featureFlagsService } from './feature-flags.service.js';

function actorFromRequest(req: Request): AdminActor {
  if (!req.auth) {
    throw new Error('Authentication required');
  }
  return {
    userId: req.auth.user.id,
    actorRole: req.platformAuth?.primaryRole ?? 'PLATFORM_ADMIN',
    requestId: req.requestId,
    ...(req.ip ? { ipAddress: req.ip } : {}),
  };
}

export class FeatureFlagsController {
  list = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const flags = await featureFlagsService.listFlags();
      sendSuccess(res, flags, 'Feature flags retrieved');
    } catch (error) {
      next(error);
    }
  };

  getOne = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const key = getRequiredParam(req, 'key');
      const flag = await featureFlagsService.getFlag(key);
      sendSuccess(res, flag, 'Feature flag retrieved');
    } catch (error) {
      next(error);
    }
  };

  upsert = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const key = getRequiredParam(req, 'key');
      const body = req.body as UpsertFeatureFlagBody;
      const flag = await featureFlagsService.upsertFlag(actorFromRequest(req), key, body);
      sendSuccess(res, flag, 'Feature flag saved');
    } catch (error) {
      next(error);
    }
  };
}

export const featureFlagsController = new FeatureFlagsController();
