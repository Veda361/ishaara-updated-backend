import type { Request, Response } from 'express';
import { ForbiddenError, UnauthorizedError } from '../../shared/errors/app-error.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import type { CreateInvitationInput } from './driver-invitations.schema.js';
import {
  driverInvitationsService,
  type DriverInvitationsService,
} from './driver-invitations.service.js';

export class DriverInvitationsController {
  constructor(private readonly service: DriverInvitationsService = driverInvitationsService) {}

  create = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth || !req.agencyContext) {
      throw new ForbiddenError('Agency context required');
    }
    const input = req.body as CreateInvitationInput;
    const result = await this.service.createInvitation({
      agencyId: req.agencyContext.agencyId,
      invitedByUserId: req.auth.user.id,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, result, 'Driver invitation created');
  };

  list = async (req: Request, res: Response): Promise<void> => {
    if (!req.agencyContext) {
      throw new ForbiddenError('Agency context required');
    }
    const invitations = await this.service.listInvitations(req.agencyContext.agencyId);
    sendSuccess(res, invitations, 'Agency invitations retrieved');
  };

  resend = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth || !req.agencyContext) {
      throw new ForbiddenError('Agency context required');
    }
    const invitationId = getRequiredParam(req, 'invitationId');
    const result = await this.service.resendInvitation({
      agencyId: req.agencyContext.agencyId,
      invitationId,
      actorUserId: req.auth.user.id,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, result, 'Driver invitation resent');
  };

  revoke = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth || !req.agencyContext) {
      throw new ForbiddenError('Agency context required');
    }
    const invitationId = getRequiredParam(req, 'invitationId');
    const revoked = await this.service.revokeInvitation({
      agencyId: req.agencyContext.agencyId,
      invitationId,
      actorUserId: req.auth.user.id,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, revoked, 'Driver invitation revoked');
  };

  validateToken = async (req: Request, res: Response): Promise<void> => {
    const token = getRequiredParam(req, 'token');
    const validation = await this.service.validateInvitationToken(token);
    sendSuccess(res, validation, 'Invitation status retrieved');
  };

  acceptToken = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const token = getRequiredParam(req, 'token');
    const accepted = await this.service.acceptInvitationByToken({
      rawToken: token,
      user: req.auth.user,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, accepted, 'Invitation accepted');
  };

  rejectToken = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const token = getRequiredParam(req, 'token');
    const rejected = await this.service.rejectInvitationByToken({
      rawToken: token,
      user: req.auth.user,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, rejected, 'Invitation rejected');
  };
}
