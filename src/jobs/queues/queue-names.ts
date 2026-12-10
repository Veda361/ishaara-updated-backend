import type { JobsOptions } from 'bullmq';

export const QUEUE_NAMES = {
  NOTIFICATIONS: 'notifications',
  SMS_DELIVERY: 'sms-delivery',
  EMAIL_DELIVERY: 'email-delivery',
  DOCUMENT_VERIFICATION: 'document-verification',
  DOCUMENT_CLEANUP: 'document-cleanup',
  INVITATION_EXPIRY: 'invitation-expiry',
  JOURNEY_EXPIRATION: 'journey-expiration',
  BOOKING_EXPIRATION: 'booking-expiration',
  PAYMENT_RECONCILIATION: 'payment-reconciliation',
  REFUND_PROCESSING: 'refund-processing',
  SETTLEMENT_PROCESSING: 'settlement-processing',
  SOS_ESCALATION: 'sos-escalation',
  DATA_RETENTION: 'data-retention',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const ALL_QUEUE_NAMES: readonly QueueName[] = Object.values(QUEUE_NAMES);

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: {
    type: 'exponential',
    delay: 2_000,
  },
  removeOnComplete: {
    age: 3_600,
    count: 1_000,
  },
  removeOnFail: {
    age: 86_400 * 7,
    count: 5_000,
  },
};

export const QUEUE_SPECIFIC_OPTIONS: Partial<Record<QueueName, JobsOptions>> = {
  [QUEUE_NAMES.SOS_ESCALATION]: {
    attempts: 8,
    backoff: {
      type: 'exponential',
      delay: 1_000,
    },
    priority: 1,
  },
  [QUEUE_NAMES.SMS_DELIVERY]: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 1_500,
    },
  },
};
