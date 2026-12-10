import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import { getValidatedQuery } from '../../middleware/validation.js';
import { sendPaginated, sendSuccess } from '../../shared/utils/response.js';
import type {
  failedPaymentsQuerySchema,
  financeDateRangeQuerySchema,
  financePaginatedQuerySchema,
  refundMonitorQuerySchema,
  settlementMonitorQuerySchema,
} from './finance-operations.schema.js';
import { financeOperationsService } from './finance-operations.service.js';

function pageMeta(page: number, limit: number, total: number) {
  return { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

export class FinanceOperationsController {
  dashboard = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof financeDateRangeQuerySchema>>(res);
      const data = await financeOperationsService.getDashboardSummary(q);
      sendSuccess(res, data, 'Financial operations summary retrieved');
    } catch (error) {
      next(error);
    }
  };

  failedPayments = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof failedPaymentsQuerySchema>>(res);
      const result = await financeOperationsService.listFailedPayments(q);
      sendPaginated(
        res,
        result.items,
        pageMeta(q.page, q.limit, result.total),
        'Failed payments listed',
      );
    } catch (error) {
      next(error);
    }
  };

  refunds = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof refundMonitorQuerySchema>>(res);
      const result = await financeOperationsService.monitorRefunds(q);
      sendSuccess(res, result, 'Refund status report retrieved');
    } catch (error) {
      next(error);
    }
  };

  settlements = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof settlementMonitorQuerySchema>>(res);
      const result = await financeOperationsService.monitorSettlements(q);
      sendSuccess(res, result, 'Settlement status report retrieved');
    } catch (error) {
      next(error);
    }
  };

  agencyPayables = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof financePaginatedQuerySchema>>(res);
      const result = await financeOperationsService.getAgencyPayablesReport(q);
      sendPaginated(
        res,
        result.items,
        pageMeta(q.page, q.limit, result.total),
        'Agency payables report retrieved',
      );
    } catch (error) {
      next(error);
    }
  };

  driverPayables = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof financePaginatedQuerySchema>>(res);
      const result = await financeOperationsService.getDriverPayablesReport(q);
      sendPaginated(
        res,
        result.items,
        pageMeta(q.page, q.limit, result.total),
        'Driver payables report retrieved',
      );
    } catch (error) {
      next(error);
    }
  };

  commissions = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof financeDateRangeQuerySchema>>(res);
      const result = await financeOperationsService.getCommissionReport(q);
      sendSuccess(res, result, 'Commission report retrieved');
    } catch (error) {
      next(error);
    }
  };
}

export const financeOperationsController = new FinanceOperationsController();
