import type { NextFunction, Request, Response } from 'express';
import { ACCOUNT_STATUSES } from '../shared/constants/roles.js';
import { ForbiddenError, UnauthorizedError } from '../shared/errors/app-error.js';
import { resolveSessionFromHeaders, type SessionResolver } from './session.service.js';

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

      if (
        !authContext.user.isActive ||
        authContext.user.accountStatus !== ACCOUNT_STATUSES.ACTIVE
      ) {
        next(new ForbiddenError('User account is inactive or suspended', 'ACCOUNT_INACTIVE'));
        return;
      }

      req.auth = authContext;
      next();
    } catch (error) {
      next(error);
    }
  };
}
