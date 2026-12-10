import type { Request, Response } from 'express';
import { ForbiddenError, UnauthorizedError } from '../../shared/errors/app-error.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import type { PrepareAgencySettlementInput, SettlementListQuery } from './settlements.schema.js';
import { settlementsService, type SettlementsService } from './settlements.service.js';

export class SettlementsController {
  constructor(private readonly service: SettlementsService = settlementsService) {}

  getMyDriverSettlements = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const validated = res.locals['validated'] as { query?: SettlementListQuery } | undefined;
    const query = validated?.query ?? { page: 1, limit: 20 };
    const result = await this.service.getDriverSettlements({
      userId: req.auth.user.id,
      page: query.page,
      limit: query.limit,
    });
    sendSuccess(res, result, 'Driver settlements retrieved');
  };

  getAgencySettlements = async (req: Request, res: Response): Promise<void> => {
    if (!req.agencyContext) {
      throw new ForbiddenError('Agency context required');
    }
    const validated = res.locals['validated'] as { query?: SettlementListQuery } | undefined;
    const query = validated?.query ?? { page: 1, limit: 20 };
    const result = await this.service.getAgencySettlements({
      agencyId: req.agencyContext.agencyId,
      page: query.page,
      limit: query.limit,
    });
    sendSuccess(res, result, 'Agency settlements retrieved');
  };

  prepareAgencySettlement = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth || !req.agencyContext) {
      throw new ForbiddenError('Agency context required');
    }
    const input = req.body as PrepareAgencySettlementInput;
    const result = await this.service.prepareAgencySettlement({
      agencyId: req.agencyContext.agencyId,
      actorUserId: req.auth.user.id,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, result, 'Agency settlement prepared');
  };
}
