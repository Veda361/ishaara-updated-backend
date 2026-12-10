import type { NextFunction, Request, Response } from 'express';
import { ForbiddenError, UnauthorizedError } from '../shared/errors/app-error.js';
import {
  resolveSessionFromHeaders,
  type SessionResolver,
} from './session.service.js';

export function createAuthenticateSessionMiddleware(
  resolver: SessionResolver = resolveSessionFromHeaders,
) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const authContext = await resolver(req.headers);
      if (!authContext) {
        next(new UnauthorizedError('Valid authentication session required'));
        return;
      }

      if (!authContext.user.isActive) {
        next(new ForbiddenError('User account is suspended or inactive', 'ACCOUNT_INACTIVE'));
        return;
      }

      req.auth = authContext;
      next();
    } catch (error) {
      next(error);
    }
  };
}

