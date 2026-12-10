import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import { SecurityAlertStatus } from '../../generated/prisma/enums.js';
import { getValidatedQuery } from '../../middleware/validation.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendPaginated, sendSuccess } from '../../shared/utils/response.js';
import type {
  adminActionSearchQuerySchema,
  alertActionBodySchema,
  auditLogSearchQuerySchema,
  createSecurityAlertBodySchema,
  listSecurityAlertsQuerySchema,
  retentionSweepBodySchema,
  securitySummaryQuerySchema,
} from './security-operations.schema.js';
import { securityOperationsService } from './security-operations.service.js';

function pageMeta(page: number, limit: number, total: number) {
  return { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

function actorIdFromReq(req: Request): string {
  if (!req.auth) {
    throw new Error('Authentication required');
  }
  return req.auth.user.id;
}

export class SecurityOperationsController {
  searchAuditLogs = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof auditLogSearchQuerySchema>>(res);
      const result = await securityOperationsService.searchAuditLogs(q);
      sendPaginated(
        res,
        result.items,
        pageMeta(q.page, q.limit, result.total),
        'Audit logs retrieved',
      );
    } catch (error) {
      next(error);
    }
  };

  searchAdminActions = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof adminActionSearchQuerySchema>>(res);
      const result = await securityOperationsService.searchAdminActionLogs(q);
      sendPaginated(
        res,
        result.items,
        pageMeta(q.page, q.limit, result.total),
        'Administrative action history retrieved',
      );
    } catch (error) {
      next(error);
    }
  };

  summary = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof securitySummaryQuerySchema>>(res);
      const result = await securityOperationsService.getSecuritySummary(q.hours);
      sendSuccess(res, result, 'Security summary retrieved');
    } catch (error) {
      next(error);
    }
  };

  listAlerts = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof listSecurityAlertsQuerySchema>>(res);
      const result = await securityOperationsService.listSecurityAlerts(q);
      sendPaginated(
        res,
        result.items,
        pageMeta(q.page, q.limit, result.total),
        'Security alerts retrieved',
      );
    } catch (error) {
      next(error);
    }
  };

  createAlert = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = req.body as z.infer<typeof createSecurityAlertBodySchema>;
      const alert = await securityOperationsService.createSecurityAlert({
        actorUserId: actorIdFromReq(req),
        actorRole: req.platformAuth?.primaryRole ?? 'SECURITY_OPERATOR',
        input: body,
        requestId: req.requestId,
        ...(req.ip ? { ipAddress: req.ip } : {}),
      });
      sendSuccess(res, alert, 'Security alert recorded', 201);
    } catch (error) {
      next(error);
    }
  };

  acknowledgeAlert = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const alertId = getRequiredParam(req, 'alertId');
      const body = req.body as z.infer<typeof alertActionBodySchema>;
      const alert = await securityOperationsService.transitionSecurityAlert({
        alertId,
        nextStatus: SecurityAlertStatus.ACKNOWLEDGED,
        actorUserId: actorIdFromReq(req),
        actorRole: req.platformAuth?.primaryRole ?? 'SECURITY_OPERATOR',
        notes: body.notes,
        requestId: req.requestId,
        ...(req.ip ? { ipAddress: req.ip } : {}),
      });
      sendSuccess(res, alert, 'Security alert acknowledged');
    } catch (error) {
      next(error);
    }
  };

  resolveAlert = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const alertId = getRequiredParam(req, 'alertId');
      const body = req.body as z.infer<typeof alertActionBodySchema>;
      const alert = await securityOperationsService.transitionSecurityAlert({
        alertId,
        nextStatus: SecurityAlertStatus.RESOLVED,
        actorUserId: actorIdFromReq(req),
        actorRole: req.platformAuth?.primaryRole ?? 'SECURITY_OPERATOR',
        notes: body.notes,
        requestId: req.requestId,
        ...(req.ip ? { ipAddress: req.ip } : {}),
      });
      sendSuccess(res, alert, 'Security alert resolved');
    } catch (error) {
      next(error);
    }
  };

  retentionSweep = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = req.body as z.infer<typeof retentionSweepBodySchema>;
      const result = await securityOperationsService.runRetentionSweep({
        dryRun: body.dryRun,
        actorUserId: actorIdFromReq(req),
        actorRole: req.platformAuth?.primaryRole ?? 'SECURITY_OPERATOR',
        requestId: req.requestId,
        ...(req.ip ? { ipAddress: req.ip } : {}),
      });
      sendSuccess(res, result, 'Security retention sweep completed');
    } catch (error) {
      next(error);
    }
  };
}

export const securityOperationsController = new SecurityOperationsController();
