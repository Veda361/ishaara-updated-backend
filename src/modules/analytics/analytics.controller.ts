import type { NextFunction, Request, Response } from 'express';
import { getValidatedQuery } from '../../middleware/validation.js';
import { ForbiddenError } from '../../shared/errors/app-error.js';
import { sendPaginated, sendSuccess } from '../../shared/utils/response.js';
import type { AnalyticsOverviewQuery, AnalyticsPaginatedReportQuery } from './analytics.schema.js';
import { analyticsService } from './analytics.service.js';

export class AnalyticsController {
  platformOverview = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<AnalyticsOverviewQuery>(res);
      const result = await analyticsService.getPlatformAnalyticsOverview(q);
      sendSuccess(res, result, 'Platform analytics overview retrieved');
    } catch (error) {
      next(error);
    }
  };

  driverUtilization = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<AnalyticsPaginatedReportQuery>(res);
      const result = await analyticsService.getDriverUtilizationReport(q);
      sendPaginated(
        res,
        result.items,
        {
          page: q.page,
          limit: q.limit,
          total: result.total,
          totalPages: Math.max(1, Math.ceil(result.total / q.limit)),
        },
        'Driver utilization report retrieved',
      );
    } catch (error) {
      next(error);
    }
  };

  agencyPerformance = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<AnalyticsPaginatedReportQuery>(res);
      const result = await analyticsService.getAgencyPerformanceReport(q);
      sendPaginated(
        res,
        result.items,
        {
          page: q.page,
          limit: q.limit,
          total: result.total,
          totalPages: Math.max(1, Math.ceil(result.total / q.limit)),
        },
        'Agency performance report retrieved',
      );
    } catch (error) {
      next(error);
    }
  };

  agencyOverview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.agencyContext) {
        throw new ForbiddenError('Agency context is required', 'AGENCY_CONTEXT_REQUIRED');
      }
      const q = getValidatedQuery<AnalyticsOverviewQuery>(res);
      const result = await analyticsService.getTenantSafeAgencyAnalytics(
        req.agencyContext.agencyId,
        q,
      );
      sendSuccess(res, result, 'Agency analytics overview retrieved');
    } catch (error) {
      next(error);
    }
  };
}

export const analyticsController = new AnalyticsController();
