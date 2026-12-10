import type { Job } from 'bullmq';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { createEmailProvider } from '../../config/providers.js';
import {
  BookingStatus,
  SeatReservationStatus,
  SettlementStatus,
} from '../../generated/prisma/enums.js';
import { seatReservationService } from '../../modules/bookings/seat-reservation.service.js';
import { journeySearchCache } from '../../modules/journey-discovery/journey-cache.service.js';
import { notificationsService } from '../../modules/notifications/notifications.service.js';
import { paymentsService } from '../../modules/payments/payments.service.js';
import { bookingRealtimePublisher } from '../../realtime/publishers/booking-events.publisher.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import {
  enqueueBookingNotificationJob,
  type BookingNotificationJobPayload,
  type PaymentReconciliationJobPayload,
  type RefundProcessingJobPayload,
  type SettlementProcessingJobPayload,
} from '../producers/phase4-jobs.js';
import type { UserNotificationDispatchPayload } from '../producers/phase5-jobs.js';
import { QUEUE_NAMES } from '../queues/queue-names.js';
import type { WorkerRegistry } from './worker-factory.js';

export async function processBookingExpirationSweep(): Promise<{ expiredCount: number }> {
  const now = new Date();
  const candidates = await prisma.booking.findMany({
    where: {
      status: { in: [BookingStatus.PENDING, BookingStatus.ACCEPTED] },
      expiresAt: { lte: now },
    },
    take: 200,
    select: {
      id: true,
      journeyId: true,
      passengerUserId: true,
      agencyId: true,
      journey: {
        select: {
          driverProfileId: true,
        },
      },
    },
  });

  if (candidates.length === 0) {
    return { expiredCount: 0 };
  }

  let expiredCount = 0;
  let releasedAnySeats = false;
  const expiredEvents: Array<{
    bookingId: string;
    journeyId: string;
    passengerId: string;
    driverId: string;
    agencyId: string | null;
  }> = [];

  for (const candidate of candidates) {
    const outcome = await prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<
        Array<{ id: string; status: BookingStatus; expiresAt: Date }>
      >`
        SELECT "id", "status", "expiresAt"
        FROM "bookings"
        WHERE "id" = ${candidate.id}::uuid
        FOR UPDATE
      `;

      const locked = lockedRows[0];
      if (
        !locked ||
        (locked.status !== BookingStatus.PENDING && locked.status !== BookingStatus.ACCEPTED) ||
        locked.expiresAt.getTime() > now.getTime()
      ) {
        return { expired: false, released: false };
      }

      const releaseResult = await seatReservationService.releaseSeatReservation(tx, {
        bookingId: locked.id,
        nextStatus: SeatReservationStatus.EXPIRED,
        reason: 'RESERVATION_HOLD_EXPIRED',
      });

      await tx.booking.update({
        where: { id: locked.id },
        data: {
          status: BookingStatus.EXPIRED,
        },
      });

      await tx.bookingStatusHistory.create({
        data: {
          bookingId: locked.id,
          fromStatus: locked.status,
          toStatus: BookingStatus.EXPIRED,
          actorUserId: null,
          reason: 'Booking reservation hold expired prior to payment confirmation',
        },
      });

      await recordAuditLog(
        {
          actorId: null,
          agencyId: candidate.agencyId,
          action: 'booking.expired',
          entityType: 'Booking',
          entityId: locked.id,
          metadata: {
            journeyId: candidate.journeyId,
            seatsReleased: releaseResult.seatsReleased,
          },
        },
        tx,
      );

      return { expired: true, released: releaseResult.released };
    });

    if (outcome.expired) {
      expiredCount += 1;
      if (outcome.released) {
        releasedAnySeats = true;
      }
      expiredEvents.push({
        bookingId: candidate.id,
        journeyId: candidate.journeyId,
        passengerId: candidate.passengerUserId,
        driverId: candidate.journey.driverProfileId,
        agencyId: candidate.agencyId,
      });
    }
  }

  if (releasedAnySeats) {
    await journeySearchCache.invalidateSearchCache();
  }

  for (const evt of expiredEvents) {
    bookingRealtimePublisher.emitBookingCancelled({
      bookingId: evt.bookingId,
      journeyId: evt.journeyId,
      passengerId: evt.passengerId,
      driverId: evt.driverId,
      agencyId: evt.agencyId,
      cancelledBy: 'SYSTEM',
      reason: 'Reservation hold expired',
    });

    await enqueueBookingNotificationJob({
      bookingId: evt.bookingId,
      eventType: 'BOOKING_EXPIRED',
      recipientUserId: evt.passengerId,
      idempotencyKey: `booking-expired:${evt.bookingId}`,
    });
  }

  if (expiredCount > 0) {
    logger.info({ expiredCount }, 'Expired unpaid bookings and released held seats');
  }

  return { expiredCount };
}

export async function processBookingNotificationJob(
  job: Job<BookingNotificationJobPayload>,
): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { id: job.data.recipientUserId },
    select: { id: true, email: true, name: true },
  });

  if (!user) {
    return;
  }

  if (env.EMAIL_PROVIDER === 'disabled') {
    logger.info(
      {
        jobId: job.id,
        bookingId: job.data.bookingId,
        eventType: job.data.eventType,
        recipientUserId: user.id,
      },
      'Booking notification recorded (EMAIL_PROVIDER disabled)',
    );
    return;
  }

  const emailProvider = createEmailProvider();
  await emailProvider.sendEmail({
    to: user.email,
    subject: `ISHAARA booking update: ${job.data.eventType}`,
    text: `Hello ${user.name}, your booking ${job.data.bookingId} had event: ${job.data.eventType}.`,
  });
}

export async function registerPhase4Workers(registry: WorkerRegistry): Promise<void> {
  await registry.registerWorker({
    queueName: QUEUE_NAMES.BOOKING_EXPIRATION,
    processor: async () => {
      await processBookingExpirationSweep();
    },
    concurrency: 1,
  });

  await registry.registerWorker<RefundProcessingJobPayload>({
    queueName: QUEUE_NAMES.REFUND_PROCESSING,
    processor: async (job) => {
      await paymentsService.processPendingRefund(job.data.refundId);
    },
    concurrency: 2,
  });

  await registry.registerWorker<PaymentReconciliationJobPayload>({
    queueName: QUEUE_NAMES.PAYMENT_RECONCILIATION,
    processor: async (job) => {
      await paymentsService.reconcilePaymentTransaction(job.data.paymentTransactionId);
    },
    concurrency: 2,
  });

  await registry.registerWorker<BookingNotificationJobPayload | UserNotificationDispatchPayload>({
    queueName: QUEUE_NAMES.NOTIFICATIONS,
    processor: async (job) => {
      if ('userId' in job.data) {
        await notificationsService.dispatchUserNotification(job.data);
        return;
      }
      await processBookingNotificationJob(job as Job<BookingNotificationJobPayload>);
    },
    concurrency: 4,
  });

  await registry.registerWorker<SettlementProcessingJobPayload>({
    queueName: QUEUE_NAMES.SETTLEMENT_PROCESSING,
    processor: async (job) => {
      const settlement = await prisma.settlementRecord.findUnique({
        where: { id: job.data.settlementId },
        select: { id: true, status: true, netPayoutMinor: true, currency: true },
      });
      if (!settlement || settlement.status !== SettlementStatus.PENDING) {
        return;
      }
      logger.info(
        {
          settlementId: settlement.id,
          netPayoutMinor: settlement.netPayoutMinor.toString(),
          currency: settlement.currency,
        },
        'Settlement record queued for external payout reconciliation',
      );
    },
    concurrency: 1,
  });
}
