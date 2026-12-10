import type { Request, Response } from 'express';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendPaginated, sendSuccess } from '../../shared/utils/response.js';
import type { SearchJourneysInput } from './journey-discovery.schema.js';
import {
  journeyDiscoveryService,
  type JourneyDiscoveryService,
} from './journey-discovery.service.js';

export class JourneyDiscoveryController {
  constructor(private readonly service: JourneyDiscoveryService = journeyDiscoveryService) {}

  search = async (req: Request, res: Response): Promise<void> => {
    const input = req.body as SearchJourneysInput;
    const result = await this.service.searchJourneys(input);
    sendPaginated(
      res,
      result.items,
      {
        page: result.page,
        limit: result.limit,
        total: result.total,
        totalPages: result.totalPages,
      },
      'Compatible journeys retrieved',
    );
  };

  getRoute = async (req: Request, res: Response): Promise<void> => {
    const journeyId = getRequiredParam(req, 'journeyId');
    const route = await this.service.getPublicJourneyRoute(journeyId);
    sendSuccess(res, route, 'Journey route retrieved');
  };
}
