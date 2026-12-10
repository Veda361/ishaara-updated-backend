import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import { getValidatedQuery } from '../../middleware/validation.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendPaginated, sendSuccess } from '../../shared/utils/response.js';
import type { AdminActor } from '../admin/admin.service.js';
import type {
  listReconciliationsQuerySchema,
  ResolveDiscrepancyBody,
  RunReconciliationBody,
} from './reconciliation.schema.js';
import { reconciliationService } from './reconciliation.service.js';

function actorFromRequest(req: Request): AdminActor {
  if (!req.auth) {
    throw new Error('Authentication required');
  }
  return {
    userId: req.auth.user.id,
    actorRole: req.platformAuth?.primaryRole ?? 'FINANCE_OPERATOR',
    requestId: req.requestId,
    ...(req.ip ? { ipAddress: req.ip } : {}),
  };
}

export class ReconciliationController {
  run = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = req.body as RunReconciliationBody;
      const result = await reconciliationService.runReconciliation(actorFromRequest(req), body);
      sendSuccess(res, result, 'Financial reconciliation run completed', 201);
    } catch (error) {
      next(error);
    }
  };

  list = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof listReconciliationsQuerySchema>>(res);
      const result = await reconciliationService.listReconciliations(q);
      sendPaginated(
        res,
        result.items,
        {
          page: q.page,
          limit: q.limit,
          total: result.total,
          totalPages: Math.max(1, Math.ceil(result.total / q.limit)),
        },
        'Financial reconciliations listed',
      );
    } catch (error) {
      next(error);
    }
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const reconciliationId = getRequiredParam(req, 'reconciliationId');
      const result = await reconciliationService.getReconciliationById(reconciliationId);
      sendSuccess(res, result, 'Financial reconciliation details retrieved');
    } catch (error) {
      next(error);
    }
  };

  resolveDiscrepancy = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const discrepancyId = getRequiredParam(req, 'discrepancyId');
      const body = req.body as ResolveDiscrepancyBody;
      const result = await reconciliationService.resolveDiscrepancy(
        actorFromRequest(req),
        discrepancyId,
        body,
      );
      sendSuccess(res, result, 'Reconciliation discrepancy updated');
    } catch (error) {
      next(error);
    }
  };
}

export const reconciliationController = new ReconciliationController();
