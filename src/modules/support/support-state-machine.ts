import { SupportTicketStatus } from '../../generated/prisma/enums.js';
import { ConflictError } from '../../shared/errors/app-error.js';

export const ALLOWED_SUPPORT_TICKET_TRANSITIONS: Record<
  SupportTicketStatus,
  readonly SupportTicketStatus[]
> = {
  [SupportTicketStatus.OPEN]: [
    SupportTicketStatus.IN_PROGRESS,
    SupportTicketStatus.WAITING_FOR_USER,
    SupportTicketStatus.RESOLVED,
    SupportTicketStatus.CLOSED,
  ],
  [SupportTicketStatus.IN_PROGRESS]: [
    SupportTicketStatus.WAITING_FOR_USER,
    SupportTicketStatus.RESOLVED,
    SupportTicketStatus.CLOSED,
  ],
  [SupportTicketStatus.WAITING_FOR_USER]: [
    SupportTicketStatus.IN_PROGRESS,
    SupportTicketStatus.RESOLVED,
    SupportTicketStatus.CLOSED,
  ],
  [SupportTicketStatus.RESOLVED]: [SupportTicketStatus.IN_PROGRESS, SupportTicketStatus.CLOSED],
  [SupportTicketStatus.CLOSED]: [],
};

export function assertValidSupportTicketTransition(
  fromStatus: SupportTicketStatus,
  toStatus: SupportTicketStatus,
): void {
  if (!ALLOWED_SUPPORT_TICKET_TRANSITIONS[fromStatus].includes(toStatus)) {
    throw new ConflictError(
      `Invalid support ticket transition from ${fromStatus} to ${toStatus}`,
      'INVALID_SUPPORT_TICKET_TRANSITION',
    );
  }
}
