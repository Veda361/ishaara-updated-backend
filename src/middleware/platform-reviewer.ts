import type { NextFunction, Request, Response } from 'express';
import { ForbiddenError, UnauthorizedError } from '../shared/errors/app-error.js';
import { resolvePlatformAuthForUser } from './platform-permission.js';

/**
 * Authorizes platform-level verification reviewers.
 * Controlled solely via server-managed database state (User.isPlatformReviewer or active AdminRoleAssignment),
 * never via client-supplied headers or profile fields.
 */
export async function requirePlatformReviewer(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.auth) {
      next(new UnauthorizedError('Authentication required'));
      return;
    }

    if (req.auth.user.isPlatformReviewer) {
      next();
      return;
    }

    const platformAuth =
      req.platformAuth ??
      (await resolvePlatformAuthForUser({
        userId: req.auth.user.id,
        isPlatformReviewer: req.auth.user.isPlatformReviewer,
        ...(req.auth.user.platformRoles ? { preloadedRoles: req.auth.user.platformRoles } : {}),
        ...(req.auth.user.platformPermissions
          ? { preloadedPermissions: req.auth.user.platformPermissions }
          : {}),
      }));

    if (platformAuth.permissions.has('platform:verification:review')) {
      req.platformAuth = platformAuth;
      next();
      return;
    }

    next(
      new ForbiddenError(
        'Platform reviewer authorization is required for this action',
        'REVIEWER_REQUIRED',
      ),
    );
  } catch (error) {
    next(error);
  }
}
