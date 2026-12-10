import type { Request, Response } from 'express';
import { ForbiddenError, UnauthorizedError } from '../../shared/errors/app-error.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import type {
  CreateAgencyInput,
  SubmitAgencyDocumentInput,
  UpdateAgencyInput,
} from './agencies.schema.js';
import { agenciesService, type AgenciesService } from './agencies.service.js';

export class AgenciesController {
  constructor(private readonly service: AgenciesService = agenciesService) {}

  register = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const input = req.body as CreateAgencyInput;
    const agency = await this.service.registerAgency({
      ownerUserId: req.auth.user.id,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, agency, 'Agency registered successfully');
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    if (!req.agencyContext) {
      throw new ForbiddenError('Agency context required');
    }
    const agency = await this.service.getAgencyDetails(req.agencyContext.agencyId);
    sendSuccess(res, agency, 'Agency details retrieved');
  };

  update = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth || !req.agencyContext) {
      throw new ForbiddenError('Agency context required');
    }
    const input = req.body as UpdateAgencyInput;
    const updated = await this.service.updateAgencyDetails({
      agencyId: req.agencyContext.agencyId,
      actorUserId: req.auth.user.id,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, updated, 'Agency profile updated');
  };

  getVerification = async (req: Request, res: Response): Promise<void> => {
    if (!req.agencyContext) {
      throw new ForbiddenError('Agency context required');
    }
    const status = await this.service.getAgencyVerification(req.agencyContext.agencyId);
    sendSuccess(res, status, 'Agency verification status retrieved');
  };

  submitDocument = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth || !req.agencyContext) {
      throw new ForbiddenError('Agency context required');
    }
    const input = req.body as SubmitAgencyDocumentInput;
    const result = await this.service.submitAgencyDocument({
      agencyId: req.agencyContext.agencyId,
      actorUserId: req.auth.user.id,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, result, 'Agency verification document submitted');
  };
}
