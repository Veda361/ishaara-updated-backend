import { JourneyStatus } from '../../generated/prisma/enums.js';
import { ConflictError } from '../../shared/errors/app-error.js';

const JOURNEY_TRANSITIONS: Record<JourneyStatus, readonly JourneyStatus[]> = {
  [JourneyStatus.DRAFT]: [JourneyStatus.PUBLISHED, JourneyStatus.CANCELLED],
  [JourneyStatus.PUBLISHED]: [
    JourneyStatus.FULL,
    JourneyStatus.IN_PROGRESS,
    JourneyStatus.CANCELLED,
    JourneyStatus.EXPIRED,
  ],
  [JourneyStatus.FULL]: [
    JourneyStatus.PUBLISHED,
    JourneyStatus.IN_PROGRESS,
    JourneyStatus.CANCELLED,
    JourneyStatus.EXPIRED,
  ],
  [JourneyStatus.IN_PROGRESS]: [JourneyStatus.COMPLETED, JourneyStatus.CANCELLED],
  [JourneyStatus.COMPLETED]: [],
  [JourneyStatus.CANCELLED]: [],
  [JourneyStatus.EXPIRED]: [],
};

export function isValidJourneyTransition(from: JourneyStatus, to: JourneyStatus): boolean {
  return JOURNEY_TRANSITIONS[from].includes(to);
}

export function assertJourneyTransition(from: JourneyStatus, to: JourneyStatus): void {
  if (!isValidJourneyTransition(from, to)) {
    throw new ConflictError(
      `Invalid journey status transition from ${from} to ${to}`,
      'INVALID_JOURNEY_TRANSITION',
    );
  }
}
