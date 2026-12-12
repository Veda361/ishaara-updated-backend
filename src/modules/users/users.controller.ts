import type { Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendSuccess } from '../../shared/utils/response.js';
import type { AccountLifecycleReasonInput, UpdateMyProfileInput } from './users.schema.js';
import { usersService, type UsersService } from './users.service.js';

export class UsersController {
  constructor(private readonly service: UsersService = usersService) {}

  getMe = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const profile = await this.service.getMyProfile(req.auth.user.id, req.auth.user);
    sendSuccess(res, profile, 'User profile retrieved');
  };

  updateMe = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const input = req.body as UpdateMyProfileInput;
    const updated = await this.service.updateMyProfile(req.auth.user.id, input, req.auth.user);
    sendSuccess(res, updated, 'User profile updated');
  };

  getAccountStatus = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const status = await this.service.getMyAccountStatus(req.auth.user.id);
    sendSuccess(res, status, 'Account status retrieved');
  };

  deactivateAccount = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const { reason } = req.body as AccountLifecycleReasonInput;
    const updated = await this.service.deactivateMyAccount({
      userId: req.auth.user.id,
      email: req.auth.user.email,
      ...(reason ? { reason } : {}),
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, updated, 'Account deactivated and active sessions revoked');
  };

  requestDeletion = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const { reason } = req.body as AccountLifecycleReasonInput;
    const updated = await this.service.requestAccountDeletion({
      userId: req.auth.user.id,
      email: req.auth.user.email,
      ...(reason ? { reason } : {}),
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, updated, 'Account deletion request recorded');
  };

  listSessions = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const sessions = await this.service.listMySessions(req.auth.user.id, req.auth.session.id);
    sendSuccess(res, sessions, 'Active sessions retrieved');
  };

  revokeSession = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const sessionId = getRequiredParam(req, 'sessionId');
    const result = await this.service.revokeMySession({
      userId: req.auth.user.id,
      sessionId,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, result, 'Session revoked');
  };
}
