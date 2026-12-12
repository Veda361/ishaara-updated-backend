import type { Request, Response } from 'express';
import { ForbiddenError, UnauthorizedError } from '../../shared/errors/app-error.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendCreated, sendPaginated, sendSuccess } from '../../shared/utils/response.js';
import type {
  CancelJourneyInput,
  CreateJourneyInput,
  ListAgencyJourneysQuery,
  ListMyJourneysQuery,
  UpdateJourneyInput,
} from './journey-offers.schema.js';
import { journeyOffersService, type JourneyOffersService } from './journey-offers.service.js';

export class JourneyOffersController {
  constructor(private readonly service: JourneyOffersService = journeyOffersService) {}

  create = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const input = req.body as CreateJourneyInput;
    const journey = await this.service.createDraftJourney({
      actorUserId: req.auth.user.id,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, journey, 'Journey draft created');
  };

  publish = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const journeyId = getRequiredParam(req, 'journeyId');
    const journey = await this.service.publishJourney({
      actorUserId: req.auth.user.id,
      journeyId,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, journey, 'Journey published successfully');
  };

  listMine = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const validated = res.locals['validated'] as { query?: ListMyJourneysQuery } | undefined;
    const query = validated?.query ?? { page: 1, limit: 20 };
    const { items, total } = await this.service.listMyJourneys({
      actorUserId: req.auth.user.id,
      query,
    });
    sendPaginated(
      res,
      items,
      {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
      'Driver journeys retrieved',
    );
  };

  listAgencyJourneys = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth || !req.agencyContext) {
      throw new ForbiddenError('Agency context required');
    }
    const validated = res.locals['validated'] as { query?: ListAgencyJourneysQuery } | undefined;
    const query = validated?.query ?? { page: 1, limit: 20 };
    const { items, total } = await this.service.listAgencyJourneys({
      agencyId: req.agencyContext.agencyId,
      query,
    });
    sendPaginated(
      res,
      items,
      {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
      'Agency journeys retrieved',
    );
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const journeyId = getRequiredParam(req, 'journeyId');
    const journey = await this.service.getMyJourneyById({
      actorUserId: req.auth.user.id,
      journeyId,
    });
    sendSuccess(res, journey, 'Journey details retrieved');
  };

  update = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const journeyId = getRequiredParam(req, 'journeyId');
    const input = req.body as UpdateJourneyInput;
    const updated = await this.service.updateJourney({
      actorUserId: req.auth.user.id,
      journeyId,
      input,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, updated, 'Journey updated successfully');
  };

  cancel = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const journeyId = getRequiredParam(req, 'journeyId');
    const { reason } = (req.body ?? {}) as NonNullable<CancelJourneyInput>;
    const cancelled = await this.service.cancelJourney({
      actorUserId: req.auth.user.id,
      journeyId,
      ...(reason ? { reason } : {}),
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, cancelled, 'Journey cancelled successfully');
  };
}
