import type { NextFunction, Request, Response } from 'express';
import { ForbiddenError, UnauthorizedError } from '../shared/errors/app-error.js';

/**
 * Authorizes platform-level verification reviewers.
 * Controlled solely via server-managed database state (User.isPlatformReviewer),
 * never via client-supplied headers or profile fields.
 */
export function requirePlatformReviewer(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) {
    next(new UnauthorizedError('Authentication required'));
    return;
  }

  if (!req.auth.user.isPlatformReviewer) {
    next(
      new ForbiddenError(
        'Platform reviewer authorization is required for this action',
        'REVIEWER_REQUIRED',
      ),
    );
    return;
  }

  next();
}
