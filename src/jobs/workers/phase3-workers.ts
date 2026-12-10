import { prisma } from '../../config/database.js';
import { logger } from '../../config/logger.js';
import { JourneyStatus } from '../../generated/prisma/enums.js';
import { journeySearchCache } from '../../modules/journey-discovery/journey-cache.service.js';
import { journeyRealtimePublisher } from '../../realtime/publishers/journey-events.publisher.js';
import { QUEUE_NAMES } from '../queues/queue-names.js';
import type { WorkerRegistry } from './worker-factory.js';

export async function processJourneyExpirationSweep(): Promise<{ expiredCount: number }> {
  const now = new Date();
  const expiredCandidates = await prisma.journeyOffer.findMany({
    where: {
      status: { in: [JourneyStatus.PUBLISHED, JourneyStatus.FULL] },
      departureTime: { lte: now },
    },
    take: 200,
    select: {
      id: true,
      driverProfileId: true,
      agencyId: true,
    },
  });

  if (expiredCandidates.length === 0) {
    return { expiredCount: 0 };
  }

  const ids = expiredCandidates.map((j) => j.id);
  const updated = await prisma.journeyOffer.updateMany({
    where: {
      id: { in: ids },
      status: { in: [JourneyStatus.PUBLISHED, JourneyStatus.FULL] },
    },
    data: {
      status: JourneyStatus.EXPIRED,
      expiredAt: now,
    },
  });

  if (updated.count > 0) {
    await journeySearchCache.invalidateSearchCache();

    for (const candidate of expiredCandidates) {
      journeyRealtimePublisher.emitJourneyExpired({
        journeyId: candidate.id,
        driverId: candidate.driverProfileId,
        agencyId: candidate.agencyId,
        expiredAt: now.toISOString(),
      });
    }

    logger.info({ expiredCount: updated.count }, 'Expired past journeys');
  }

  return { expiredCount: updated.count };
}

export async function registerPhase3Workers(registry: WorkerRegistry): Promise<void> {
  await registry.registerWorker({
    queueName: QUEUE_NAMES.JOURNEY_EXPIRATION,
    processor: async () => {
      await processJourneyExpirationSweep();
    },
    concurrency: 1,
  });
}
