import type { NextFunction, Request, RequestHandler, Response } from 'express';
import {
  resolveEffectivePlatformPermissions,
  hasAnyPlatformPermission,
  type PlatformPermission,
} from '../auth/permissions/platform-permissions.js';
import { prisma } from '../config/database.js';
import { PlatformRole } from '../generated/prisma/enums.js';
import { ForbiddenError, UnauthorizedError } from '../shared/errors/app-error.js';

export interface PlatformAuthContext {
  roles: PlatformRole[];
  permissions: Set<PlatformPermission>;
  primaryRole: string;
}

export async function resolvePlatformAuthForUser(params: {
  userId: string;
  isPlatformReviewer: boolean;
  preloadedRoles?: readonly PlatformRole[];
  preloadedPermissions?: readonly PlatformPermission[];
}): Promise<PlatformAuthContext> {
  if (
    params.preloadedRoles ||
    params.preloadedPermissions ||
    (process.env['NODE_ENV'] === 'test' && process.env['RUN_POSTGIS_TESTS'] !== 'true')
  ) {
    const roles = [...(params.preloadedRoles ?? [])];
    if (params.isPlatformReviewer && !roles.includes(PlatformRole.PLATFORM_REVIEWER)) {
      roles.push(PlatformRole.PLATFORM_REVIEWER);
    }
    const permissions = resolveEffectivePlatformPermissions(
      roles.map((role) => ({ role, permissions: params.preloadedPermissions ?? [] })),
      params.isPlatformReviewer,
    );
    return {
      roles,
      permissions,
      primaryRole: roles[0] ?? (params.isPlatformReviewer ? 'PLATFORM_REVIEWER' : 'NONE'),
    };
  }

  const now = new Date();
  const assignments = await prisma.adminRoleAssignment.findMany({
    where: {
      userId: params.userId,
      isActive: true,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    select: {
      role: true,
      permissions: true,
    },
  });

  const roles = assignments.map((a) => a.role);
  if (params.isPlatformReviewer && !roles.includes(PlatformRole.PLATFORM_REVIEWER)) {
    roles.push(PlatformRole.PLATFORM_REVIEWER);
  }

  const permissions = resolveEffectivePlatformPermissions(assignments, params.isPlatformReviewer);
  return {
    roles,
    permissions,
    primaryRole: roles[0] ?? (params.isPlatformReviewer ? 'PLATFORM_REVIEWER' : 'NONE'),
  };
}

export function requirePlatformPermissionWithError(
  errorCode: string,
  errorMessage: string,
  ...requiredPermissions: PlatformPermission[]
): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) {
        next(new UnauthorizedError('Authentication required'));
        return;
      }

      if (!req.platformAuth) {
        req.platformAuth = await resolvePlatformAuthForUser({
          userId: req.auth.user.id,
          isPlatformReviewer: req.auth.user.isPlatformReviewer,
          ...(req.auth.user.platformRoles ? { preloadedRoles: req.auth.user.platformRoles } : {}),
          ...(req.auth.user.platformPermissions
            ? { preloadedPermissions: req.auth.user.platformPermissions }
            : {}),
        });
      }

      if (req.platformAuth.roles.length === 0 && !req.auth.user.isPlatformReviewer) {
        next(new ForbiddenError(errorMessage, errorCode));
        return;
      }

      if (!hasAnyPlatformPermission(req.platformAuth.permissions, requiredPermissions)) {
        next(
          new ForbiddenError(
            `Missing required platform permission: ${requiredPermissions.join(' or ')}`,
            'PLATFORM_PERMISSION_DENIED',
          ),
        );
        return;
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requirePlatformPermission(
  ...requiredPermissions: PlatformPermission[]
): RequestHandler {
  return requirePlatformPermissionWithError(
    'PLATFORM_ADMIN_REQUIRED',
    'Platform administrative authorization is required',
    ...requiredPermissions,
  );
}
