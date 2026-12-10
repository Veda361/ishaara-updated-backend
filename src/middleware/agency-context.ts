import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../config/database.js';
import type { AgencyRole } from '../shared/constants/roles.js';
import {
  BadRequestError,
  ForbiddenError,
  UnauthorizedError,
} from '../shared/errors/app-error.js';
import type { AgencyRequestContext } from '../shared/types/auth-context.js';
import { uuidSchema } from '../shared/validators/common.schemas.js';

export interface AgencyMembershipLookup {
  findActiveMembership(userId: string, agencyId: string): Promise<AgencyRequestContext | null>;
}

const defaultAgencyMembershipLookup: AgencyMembershipLookup = {
  async findActiveMembership(
    userId: string,
    agencyId: string,
  ): Promise<AgencyRequestContext | null> {
    const membership = await prisma.agencyMembership.findFirst({
      where: {
        agencyId,
        userId,
        isActive: true,
        agency: { isActive: true },
      },
      select: {
        id: true,
        agencyId: true,
        role: true,
      },
    });

    if (!membership) {
      return null;
    }

    return {
      membershipId: membership.id,
      agencyId: membership.agencyId,
      role: membership.role,
    };
  },
};

export function createRequireAgencyContext(
  allowedRoles: readonly AgencyRole[],
  lookup: AgencyMembershipLookup = defaultAgencyMembershipLookup,
) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) {
        next(new UnauthorizedError('Authentication required'));
        return;
      }

      const rawAgencyId = req.params['agencyId'] ?? req.header('x-agency-id');
      const parsedAgencyId = uuidSchema.safeParse(rawAgencyId);
      if (!parsedAgencyId.success) {
        next(new BadRequestError('Valid agencyId is required'));
        return;
      }

      const membership = await lookup.findActiveMembership(req.auth.user.id, parsedAgencyId.data);
      if (!membership) {
        next(new ForbiddenError('You do not belong to this agency'));
        return;
      }

      if (allowedRoles.length > 0 && !allowedRoles.includes(membership.role)) {
        next(new ForbiddenError('Insufficient agency permissions'));
        return;
      }

      req.agencyContext = membership;
      next();
    } catch (error) {
      next(error);
    }
  };
}
