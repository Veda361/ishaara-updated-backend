import type { Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import type {
  OnboardDriverInput,
  SubmitDriverDocumentInput,
  UpdateDriverProfileInput,
} from './drivers.schema.js';
import { driversService, type DriversService } from './drivers.service.js';

export class DriversController {
  constructor(private readonly service: DriversService = driversService) {}

  onboard = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const input = req.body as OnboardDriverInput;
    const profile = await this.service.onboardDriver({
      userId: req.auth.user.id,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, profile, 'Driver onboarding saved');
  };

  getMe = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const profile = await this.service.getMyDriverProfile(req.auth.user.id);
    sendSuccess(res, profile, 'Driver profile retrieved');
  };

  updateMe = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const input = req.body as UpdateDriverProfileInput;
    const updated = await this.service.updateMyDriverProfile({
      userId: req.auth.user.id,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, updated, 'Driver profile updated');
  };

  getVerificationStatus = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const status = await this.service.getMyVerificationStatus(req.auth.user.id);
    sendSuccess(res, status, 'Driver verification status retrieved');
  };

  submitDocument = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const input = req.body as SubmitDriverDocumentInput;
    const result = await this.service.submitDriverDocument({
      userId: req.auth.user.id,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, result, 'Driver verification document submitted');
  };
}
