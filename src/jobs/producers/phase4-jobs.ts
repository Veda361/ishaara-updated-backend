import { logger } from '../../config/logger.js';
import { QUEUE_NAMES } from '../queues/queue-names.js';
import { queueRegistry } from '../queues/queue-registry.js';

export interface RefundProcessingJobPayload {
  refundId: string;
  bookingId: string;
  paymentTransactionId: string;
}

export interface PaymentReconciliationJobPayload {
  paymentTransactionId: string;
}

export interface BookingNotificationJobPayload {
  bookingId: string;
  eventType:
    | 'BOOKING_REQUESTED'
    | 'BOOKING_ACCEPTED'
    | 'BOOKING_REJECTED'
    | 'BOOKING_CONFIRMED'
    | 'BOOKING_CANCELLED'
    | 'BOOKING_EXPIRED'
    | 'REFUND_PROCESSED';
  recipientUserId: string;
  idempotencyKey: string;
}

export interface SettlementProcessingJobPayload {
  settlementId: string;
  agencyId?: string | null;
}

export async function enqueueRefundProcessingJob(
  payload: RefundProcessingJobPayload,
): Promise<void> {
  try {
    const queue = queueRegistry.getQueue(QUEUE_NAMES.REFUND_PROCESSING);
    await queue.add('process-refund', payload, {
      jobId: `refund-${payload.refundId}`,
    });
  } catch (error) {
    logger.warn(
      { err: error, refundId: payload.refundId },
      'Refund processing job not enqueued (queue unavailable)',
    );
  }
}

export async function enqueuePaymentReconciliationJob(
  payload: PaymentReconciliationJobPayload,
): Promise<void> {
  try {
    const queue = queueRegistry.getQueue(QUEUE_NAMES.PAYMENT_RECONCILIATION);
    await queue.add('reconcile-payment', payload, {
      jobId: `reconcile-${payload.paymentTransactionId}`,
      delay: 60_000,
    });
  } catch (error) {
    logger.warn(
      { err: error, paymentTransactionId: payload.paymentTransactionId },
      'Payment reconciliation job not enqueued (queue unavailable)',
    );
  }
}

export async function enqueueBookingNotificationJob(
  payload: BookingNotificationJobPayload,
): Promise<void> {
  try {
    const queue = queueRegistry.getQueue(QUEUE_NAMES.NOTIFICATIONS);
    await queue.add(payload.eventType, payload, {
      jobId: `notify-${payload.idempotencyKey}`,
    });
  } catch (error) {
    logger.warn(
      { err: error, bookingId: payload.bookingId, eventType: payload.eventType },
      'Booking notification job not enqueued (queue unavailable)',
    );
  }
}

export async function enqueueSettlementProcessingJob(
  payload: SettlementProcessingJobPayload,
): Promise<void> {
  try {
    const queue = queueRegistry.getQueue(QUEUE_NAMES.SETTLEMENT_PROCESSING);
    await queue.add('process-settlement', payload, {
      jobId: `settlement-${payload.settlementId}`,
    });
  } catch (error) {
    logger.warn(
      { err: error, settlementId: payload.settlementId },
      'Settlement processing job not enqueued (queue unavailable)',
    );
  }
}
