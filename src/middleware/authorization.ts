import type { NextFunction, Request, Response } from 'express';
import type { GlobalRole } from '../shared/constants/roles.js';
import { ForbiddenError, UnauthorizedError } from '../shared/errors/app-error.js';

export function requireGlobalRole(...allowedRoles: GlobalRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError('Authentication required'));
      return;
    }

    if (!allowedRoles.includes(req.auth.user.globalRole)) {
      next(new ForbiddenError('You do not have permission to perform this action'));
      return;
    }

    next();
  };
}

