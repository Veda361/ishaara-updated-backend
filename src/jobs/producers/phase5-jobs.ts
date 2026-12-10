import { logger } from '../../config/logger.js';
import { QUEUE_NAMES } from '../queues/queue-names.js';
import { queueRegistry } from '../queues/queue-registry.js';

export type Phase5NotificationEventType =
  | 'JOURNEY_STARTED'
  | 'TRACKING_AVAILABLE'
  | 'JOURNEY_ARRIVED'
  | 'JOURNEY_COMPLETED'
  | 'NEW_MESSAGE'
  | 'SOS_INCIDENT'
  | 'SOS_ACKNOWLEDGED'
  | 'SOS_ESCALATED'
  | 'SOS_RESOLVED'
  | 'SUPPORT_TICKET_UPDATED'
  | 'RATING_REMINDER';

export interface UserNotificationDispatchPayload {
  userId: string;
  eventType: Phase5NotificationEventType;
  title: string;
  body: string;
  idempotencyKey: string;
  metadata?: Record<string, string | number | boolean>;
  sendEmailIfEnabled?: boolean;
  sendSmsIfEnabled?: boolean;
}

export interface SosEscalationJobPayload {
  incidentId: string;
}

export async function enqueueUserNotificationDispatch(
  payload: UserNotificationDispatchPayload,
): Promise<void> {
  try {
    const queue = queueRegistry.getQueue(QUEUE_NAMES.NOTIFICATIONS);
    await queue.add(payload.eventType, payload, {
      jobId: `p5-notify-${payload.idempotencyKey}`,
    });
  } catch (error) {
    logger.warn(
      { err: error, userId: payload.userId, eventType: payload.eventType },
      'Phase 5 user notification not enqueued (queue unavailable)',
    );
  }
}

export async function enqueueSosEscalationJob(
  payload: SosEscalationJobPayload,
  delayMs: number,
): Promise<void> {
  try {
    const queue = queueRegistry.getQueue(QUEUE_NAMES.SOS_ESCALATION);
    await queue.add('escalate-unacknowledged-sos', payload, {
      jobId: `sos-escalate-${payload.incidentId}`,
      delay: delayMs,
    });
  } catch (error) {
    logger.warn(
      { err: error, incidentId: payload.incidentId },
      'SOS escalation job not enqueued (queue unavailable)',
    );
  }
}
