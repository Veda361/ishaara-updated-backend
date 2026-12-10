import { SosIncidentStatus } from '../../generated/prisma/enums.js';
import { ConflictError } from '../../shared/errors/app-error.js';

export const ALLOWED_SOS_TRANSITIONS: Record<SosIncidentStatus, readonly SosIncidentStatus[]> = {
  [SosIncidentStatus.OPEN]: [
    SosIncidentStatus.ACKNOWLEDGED,
    SosIncidentStatus.ESCALATED,
    SosIncidentStatus.RESOLVED,
    SosIncidentStatus.CLOSED,
    SosIncidentStatus.FALSE_ALARM,
  ],
  [SosIncidentStatus.ACKNOWLEDGED]: [
    SosIncidentStatus.ESCALATED,
    SosIncidentStatus.RESOLVED,
    SosIncidentStatus.CLOSED,
    SosIncidentStatus.FALSE_ALARM,
  ],
  [SosIncidentStatus.ESCALATED]: [
    SosIncidentStatus.ACKNOWLEDGED,
    SosIncidentStatus.RESOLVED,
    SosIncidentStatus.CLOSED,
    SosIncidentStatus.FALSE_ALARM,
  ],
  [SosIncidentStatus.RESOLVED]: [SosIncidentStatus.CLOSED],
  [SosIncidentStatus.CLOSED]: [],
  [SosIncidentStatus.FALSE_ALARM]: [],
};

export function assertValidSosTransition(
  fromStatus: SosIncidentStatus,
  toStatus: SosIncidentStatus,
): void {
  if (!ALLOWED_SOS_TRANSITIONS[fromStatus].includes(toStatus)) {
    throw new ConflictError(
      `Invalid SOS status transition from ${fromStatus} to ${toStatus}`,
      'INVALID_SOS_TRANSITION',
    );
  }
}
