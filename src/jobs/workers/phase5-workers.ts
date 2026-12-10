import { prisma } from '../../config/database.js';
import { logger } from '../../config/logger.js';
import { SosIncidentStatus } from '../../generated/prisma/enums.js';
import { securityOperationsService } from '../../modules/security-operations/security-operations.service.js';
import { sosService } from '../../modules/sos/sos.service.js';
import type { SosEscalationJobPayload } from '../producers/phase5-jobs.js';
import { QUEUE_NAMES } from '../queues/queue-names.js';
import type { WorkerRegistry } from './worker-factory.js';

export async function processSosEscalationJob(incidentId: string): Promise<{ escalated: boolean }> {
  const incident = await prisma.sosIncident.findUnique({
    where: { id: incidentId },
    select: { id: true, status: true },
  });

  if (!incident || incident.status !== SosIncidentStatus.OPEN) {
    return { escalated: false };
  }

  await sosService.escalateIncident({
    actor: { userId: null, isPlatformReviewer: true, isSystemWorker: true },
    incidentId: incident.id,
    input: { notes: 'Automatically escalated after unacknowledged safety timeout' },
  });

  logger.warn({ incidentId }, 'SOS incident auto-escalated due to unacknowledged timeout');
  return { escalated: true };
}

export async function processTrackingRetentionCleanup(): Promise<{
  deletedHistoryCount: number;
  deletedSessionsCount: number;
}> {
  const now = new Date();
  const historyDeleted = await prisma.driverLocationHistory.deleteMany({
    where: { expiresAt: { lte: now } },
  });
  const sessionsDeleted = await prisma.journeyTrackingSession.deleteMany({
    where: { expiresAt: { lte: now } },
  });

  if (historyDeleted.count > 0 || sessionsDeleted.count > 0) {
    logger.info(
      {
        deletedHistoryCount: historyDeleted.count,
        deletedSessionsCount: sessionsDeleted.count,
      },
      'Cleaned up expired tracking location data per retention policy',
    );
  }

  return {
    deletedHistoryCount: historyDeleted.count,
    deletedSessionsCount: sessionsDeleted.count,
  };
}

export async function registerPhase5Workers(registry: WorkerRegistry): Promise<void> {
  await registry.registerWorker<SosEscalationJobPayload>({
    queueName: QUEUE_NAMES.SOS_ESCALATION,
    processor: async (job) => {
      await processSosEscalationJob(job.data.incidentId);
    },
    concurrency: 2,
  });

  await registry.registerWorker({
    queueName: QUEUE_NAMES.DATA_RETENTION,
    processor: async () => {
      await processTrackingRetentionCleanup();
      await securityOperationsService.runRetentionSweep({ dryRun: false });
    },
    concurrency: 1,
  });
}
