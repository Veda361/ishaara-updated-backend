import type { Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { sendSuccess } from '../../shared/utils/response.js';
import type { UpsertPassengerProfileInput } from './passengers.schema.js';
import { passengersService, type PassengersService } from './passengers.service.js';

export class PassengersController {
  constructor(private readonly service: PassengersService = passengersService) {}

  getMe = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const profile = await this.service.getOrInitializeProfile(req.auth.user.id);
    sendSuccess(res, profile, 'Passenger profile retrieved');
  };

  updateMe = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const input = req.body as UpsertPassengerProfileInput;
    const profile = await this.service.updateMyProfile({
      userId: req.auth.user.id,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, profile, 'Passenger profile updated');
  };
}
