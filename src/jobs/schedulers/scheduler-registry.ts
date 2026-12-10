import { logger } from '../../config/logger.js';
import type { QueueRegistry } from '../queues/queue-registry.js';

/**
 * Coordinates repeatable/delayed background job schedules
 * (e.g., journey-expiration, booking-expiration, settlement-processing)
 * once domain modules register their handlers in Phase 2+.
 */
export function registerFoundationSchedulers(_registry: QueueRegistry): void {
  logger.info('BullMQ scheduler registry ready (no domain schedules registered in Phase 1)');
}

