import type { Request, Response } from 'express';
import { ForbiddenError, UnauthorizedError } from '../../shared/errors/app-error.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendSuccess } from '../../shared/utils/response.js';
import type {
  ReviewAgencyDriverInput,
  RevokeMembershipInput,
  UpdateAgencyMembershipInput,
} from './agency-members.schema.js';
import { agencyMembersService, type AgencyMembersService } from './agency-members.service.js';

export class AgencyMembersController {
  constructor(private readonly service: AgencyMembersService = agencyMembersService) {}

  list = async (req: Request, res: Response): Promise<void> => {
    if (!req.agencyContext) {
      throw new ForbiddenError('Agency context required');
    }
    const members = await this.service.listMembers(req.agencyContext.agencyId);
    sendSuccess(res, members, 'Agency members retrieved');
  };

  listDrivers = async (req: Request, res: Response): Promise<void> => {
    if (!req.agencyContext) {
      throw new ForbiddenError('Agency context required');
    }
    const drivers = await this.service.listDrivers(req.agencyContext.agencyId);
    sendSuccess(res, drivers, 'Agency drivers retrieved');
  };

  update = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth || !req.agencyContext) {
      throw new UnauthorizedError();
    }
    const membershipId = getRequiredParam(req, 'membershipId');
    const input = req.body as UpdateAgencyMembershipInput;
    const updated = await this.service.updateMember({
      agencyId: req.agencyContext.agencyId,
      membershipId,
      actorUserId: req.auth.user.id,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, updated, 'Agency membership updated');
  };

  revoke = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth || !req.agencyContext) {
      throw new UnauthorizedError();
    }
    const membershipId = getRequiredParam(req, 'membershipId');
    const { reason } = (req.body ?? {}) as NonNullable<RevokeMembershipInput>;
    const revoked = await this.service.revokeMember({
      agencyId: req.agencyContext.agencyId,
      membershipId,
      actorUserId: req.auth.user.id,
      ...(reason ? { reason } : {}),
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, revoked, 'Agency membership revoked');
  };

  reviewDriver = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth || !req.agencyContext) {
      throw new UnauthorizedError();
    }
    const driverProfileId = getRequiredParam(req, 'driverProfileId');
    const input = req.body as ReviewAgencyDriverInput;
    const updated = await this.service.reviewDriver({
      agencyId: req.agencyContext.agencyId,
      driverProfileId,
      actorUserId: req.auth.user.id,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, updated, 'Agency driver status updated');
  };
}
