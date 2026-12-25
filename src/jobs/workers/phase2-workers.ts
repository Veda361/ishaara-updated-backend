import type { Job } from 'bullmq';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { createEmailProvider } from '../../config/providers.js';
import { createStorageProvider } from '../../config/storage.js';
import { InvitationStatus, StorageUploadStatus } from '../../generated/prisma/enums.js';
import type {
  EmailDeliveryJobPayload,
  DocumentCleanupJobPayload,
} from '../producers/phase2-jobs.js';
import { QUEUE_NAMES } from '../queues/queue-names.js';
import type { WorkerRegistry } from './worker-factory.js';

export async function processEmailDeliveryJob(job: Job<EmailDeliveryJobPayload>): Promise<void> {
  if (env.EMAIL_PROVIDER === 'disabled') {
    logger.info(
      { jobId: job.id, category: job.data.category },
      'Skipping email delivery job because EMAIL_PROVIDER is disabled',
    );
    return;
  }

  const provider = createEmailProvider();
  await provider.sendEmail({
    to: job.data.to,
    subject: job.data.subject,
    text: job.data.text,
  });
}

export async function processInvitationExpirySweep(): Promise<{ expiredCount: number }> {
  const result = await prisma.agencyInvitation.updateMany({
    where: {
      status: InvitationStatus.PENDING,
      expiresAt: { lte: new Date() },
    },
    data: {
      status: InvitationStatus.EXPIRED,
    },
  });

  if (result.count > 0) {
    logger.info({ expiredCount: result.count }, 'Expired stale agency invitations');
  }

  return { expiredCount: result.count };
}

export async function processDocumentCleanupJob(
  job?: Job<DocumentCleanupJobPayload>,
): Promise<{ cleanedCount: number }> {
  if (job?.data.storageObjectId) {
    const record = await prisma.storageObject.findUnique({
      where: { id: job.data.storageObjectId },
      include: { documentRecord: { select: { id: true } } },
    });

    if (!record || record.uploadStatus === StorageUploadStatus.DELETED) {
      return { cleanedCount: 0 };
    }

    if (record.documentRecord) {
      return { cleanedCount: 0 };
    }

    const [referencedDriverPhoto, referencedPassengerPhoto] = await Promise.all([
      prisma.driverProfile.findFirst({
        where: { profilePhotoObjectKey: record.objectKey },
        select: { id: true },
      }),
      prisma.passengerProfile.findFirst({
        where: { profilePhotoObjectKey: record.objectKey },
        select: { id: true },
      }),
    ]);

    if (referencedDriverPhoto || referencedPassengerPhoto) {
      return { cleanedCount: 0 };
    }

    const objectAgeMs = Date.now() - record.createdAt.getTime();
    if (
      record.uploadStatus === StorageUploadStatus.UPLOADED &&
      objectAgeMs < 7 * 24 * 60 * 60 * 1000
    ) {
      return { cleanedCount: 0 };
    }
    if (
      record.uploadStatus === StorageUploadStatus.PENDING_UPLOAD &&
      objectAgeMs < 24 * 60 * 60 * 1000
    ) {
      return { cleanedCount: 0 };
    }

    if (env.STORAGE_PROVIDER !== 'disabled') {
      const storage = createStorageProvider();
      await storage.deleteObject(record.objectKey).catch((err: unknown) => {
        logger.warn({ err, objectKey: record.objectKey }, 'Failed deleting remote orphaned object');
      });
    }

    await prisma.storageObject.update({
      where: { id: record.id },
      data: {
        uploadStatus: StorageUploadStatus.DELETED,
        deletedAt: new Date(),
      },
    });

    return { cleanedCount: 1 };
  }

  // Periodic sweep for unlinked PENDING_UPLOAD objects older than 24 hours
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const staleObjects = await prisma.storageObject.findMany({
    where: {
      uploadStatus: StorageUploadStatus.PENDING_UPLOAD,
      createdAt: { lt: cutoff },
      documentRecord: null,
    },
    take: 100,
    select: { id: true, objectKey: true },
  });

  if (staleObjects.length === 0) {
    return { cleanedCount: 0 };
  }

  if (env.STORAGE_PROVIDER !== 'disabled') {
    const storage = createStorageProvider();
    for (const item of staleObjects) {
      await storage.deleteObject(item.objectKey).catch((err: unknown) => {
        logger.warn({ err, objectKey: item.objectKey }, 'Failed deleting stale storage object');
      });
    }
  }

  const updated = await prisma.storageObject.updateMany({
    where: {
      id: { in: staleObjects.map((o) => o.id) },
      uploadStatus: StorageUploadStatus.PENDING_UPLOAD,
    },
    data: {
      uploadStatus: StorageUploadStatus.DELETED,
      deletedAt: new Date(),
    },
  });

  return { cleanedCount: updated.count };
}

export async function registerPhase2Workers(registry: WorkerRegistry): Promise<void> {
  await registry.registerWorker<EmailDeliveryJobPayload>({
    queueName: QUEUE_NAMES.EMAIL_DELIVERY,
    processor: processEmailDeliveryJob,
    concurrency: 5,
  });

  await registry.registerWorker({
    queueName: QUEUE_NAMES.INVITATION_EXPIRY,
    processor: async () => {
      await processInvitationExpirySweep();
    },
    concurrency: 1,
  });

  await registry.registerWorker<DocumentCleanupJobPayload>({
    queueName: QUEUE_NAMES.DOCUMENT_CLEANUP,
    processor: async (job) => {
      await processDocumentCleanupJob(job);
    },
    concurrency: 2,
  });
}
