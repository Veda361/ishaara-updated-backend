import { BookingStatus } from '../../generated/prisma/enums.js';
import { ConflictError } from '../../shared/errors/app-error.js';

export const ALLOWED_BOOKING_TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  [BookingStatus.PENDING]: [
    BookingStatus.ACCEPTED,
    BookingStatus.REJECTED,
    BookingStatus.CANCELLED,
    BookingStatus.EXPIRED,
  ],
  [BookingStatus.ACCEPTED]: [
    BookingStatus.CONFIRMED,
    BookingStatus.CANCELLED,
    BookingStatus.EXPIRED,
  ],
  [BookingStatus.REJECTED]: [],
  [BookingStatus.CONFIRMED]: [BookingStatus.COMPLETED, BookingStatus.CANCELLED],
  [BookingStatus.CANCELLED]: [],
  [BookingStatus.EXPIRED]: [],
  [BookingStatus.COMPLETED]: [],
};

export const TERMINAL_BOOKING_STATUSES: readonly BookingStatus[] = [
  BookingStatus.REJECTED,
  BookingStatus.CANCELLED,
  BookingStatus.EXPIRED,
  BookingStatus.COMPLETED,
];

export function canTransitionBookingStatus(
  fromStatus: BookingStatus,
  toStatus: BookingStatus,
): boolean {
  return ALLOWED_BOOKING_TRANSITIONS[fromStatus].includes(toStatus);
}

export function assertValidBookingTransition(
  fromStatus: BookingStatus,
  toStatus: BookingStatus,
): void {
  if (!canTransitionBookingStatus(fromStatus, toStatus)) {
    throw new ConflictError(
      `Invalid booking state transition from ${fromStatus} to ${toStatus}`,
      'INVALID_BOOKING_TRANSITION',
    );
  }
}
