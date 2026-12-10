import { logger } from '../../config/logger.js';
import { QUEUE_NAMES } from '../queues/queue-names.js';
import type { QueueRegistry } from '../queues/queue-registry.js';

export async function registerFoundationSchedulers(registry: QueueRegistry): Promise<void> {
  const invitationQueue = registry.getQueue(QUEUE_NAMES.INVITATION_EXPIRY);
  await invitationQueue.upsertJobScheduler(
    'invitation-expiry-sweep',
    { every: 15 * 60 * 1000 },
    { name: 'sweep-expired-invitations', data: {} },
  );

  const cleanupQueue = registry.getQueue(QUEUE_NAMES.DOCUMENT_CLEANUP);
  await cleanupQueue.upsertJobScheduler(
    'orphaned-document-cleanup',
    { every: 60 * 60 * 1000 },
    { name: 'sweep-orphaned-uploads', data: {} },
  );

  const journeyExpiryQueue = registry.getQueue(QUEUE_NAMES.JOURNEY_EXPIRATION);
  await journeyExpiryQueue.upsertJobScheduler(
    'journey-expiration-sweep',
    { every: 5 * 60 * 1000 },
    { name: 'sweep-expired-journeys', data: {} },
  );

  const bookingExpiryQueue = registry.getQueue(QUEUE_NAMES.BOOKING_EXPIRATION);
  await bookingExpiryQueue.upsertJobScheduler(
    'booking-expiration-sweep',
    { every: 60 * 1000 },
    { name: 'sweep-expired-bookings', data: {} },
  );

  const retentionQueue = registry.getQueue(QUEUE_NAMES.DATA_RETENTION);
  await retentionQueue.upsertJobScheduler(
    'tracking-retention-cleanup',
    { every: 60 * 60 * 1000 },
    { name: 'sweep-expired-tracking', data: {} },
  );

  logger.info(
    'BullMQ schedulers registered (invitation-expiry, document-cleanup, journey-expiration, booking-expiration, tracking-retention)',
  );
}
