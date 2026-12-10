import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import { getValidatedQuery } from '../../middleware/validation.js';
import { sendSuccess } from '../../shared/utils/response.js';
import type {
  failedJobsQuerySchema,
  snapshotHistoryQuerySchema,
} from './operational-monitoring.schema.js';
import { operationalMonitoringService } from './operational-monitoring.service.js';

export class OperationalMonitoringController {
  metrics = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await operationalMonitoringService.getOperationalMetrics();
      sendSuccess(res, data, 'Operational metrics retrieved');
    } catch (error) {
      next(error);
    }
  };

  failedJobs = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof failedJobsQuerySchema>>(res);
      const jobs = await operationalMonitoringService.listFailedJobs(q);
      sendSuccess(res, jobs, 'Failed jobs retrieved');
    } catch (error) {
      next(error);
    }
  };

  captureSnapshot = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const snapshot = await operationalMonitoringService.recordOperationalSnapshot();
      sendSuccess(res, snapshot, 'Operational snapshot captured', 201);
    } catch (error) {
      next(error);
    }
  };

  listSnapshots = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof snapshotHistoryQuerySchema>>(res);
      const snapshots = await operationalMonitoringService.listSnapshots(q.limit);
      sendSuccess(res, snapshots, 'Operational snapshots retrieved');
    } catch (error) {
      next(error);
    }
  };
}

export const operationalMonitoringController = new OperationalMonitoringController();
