import { logger } from '../../config/logger.js';
import { QUEUE_NAMES } from '../queues/queue-names.js';
import { queueRegistry } from '../queues/queue-registry.js';

export interface EmailDeliveryJobPayload {
  idempotencyKey: string;
  to: string;
  subject: string;
  text: string;
  category:
    'DRIVER_INVITATION' | 'INVITATION_REMINDER' | 'VERIFICATION_STATUS' | 'ACCOUNT_LIFECYCLE';
}

export interface DocumentCleanupJobPayload {
  storageObjectId: string;
  objectKey: string;
}

export async function enqueueEmailJob(payload: EmailDeliveryJobPayload): Promise<void> {
  try {
    const queue = queueRegistry.getQueue(QUEUE_NAMES.EMAIL_DELIVERY);
    await queue.add(payload.category, payload, {
      jobId: `email-${payload.idempotencyKey}`,
    });
  } catch (error) {
    logger.warn(
      { err: error, category: payload.category, jobId: payload.idempotencyKey },
      'Email job not enqueued (queue unavailable)',
    );
  }
}

export async function enqueueOrphanedDocumentCleanup(
  payload: DocumentCleanupJobPayload,
): Promise<void> {
  try {
    const queue = queueRegistry.getQueue(QUEUE_NAMES.DOCUMENT_CLEANUP);
    await queue.add('cleanup-object', payload, {
      jobId: `cleanup-${payload.storageObjectId}`,
      delay: 24 * 60 * 60 * 1000,
    });
  } catch (error) {
    logger.warn(
      { err: error, storageObjectId: payload.storageObjectId },
      'Document cleanup job not enqueued (queue unavailable)',
    );
  }
}
