import type {
  BookingStatus,
  CancelledByRole,
  PaymentStatus,
  RefundStatus,
  SeatReservationStatus,
} from '../../generated/prisma/enums.js';
import type { CancellationRefundCalculation } from './cancellation-policy.js';

export interface SeatReservationSummary {
  id: string;
  seatsCount: number;
  status: SeatReservationStatus;
  expiresAt: string;
  confirmedAt: string | null;
  releasedAt: string | null;
  releaseReason: string | null;
}

export interface BookingHistoryItem {
  id: string;
  fromStatus: BookingStatus | null;
  toStatus: BookingStatus;
  actorUserId: string | null;
  reason: string | null;
  createdAt: string;
}

export interface BookingSummaryDto {
  id: string;
  journeyId: string;
  passengerUserId: string;
  agencyId: string | null;
  seatsRequested: number;
  farePerSeatMinor: number;
  subtotalMinor: number;
  platformFeeMinor: number;
  totalAmountMinor: number;
  currency: string;
  pickupLabel: string;
  pickupLatitude: number;
  pickupLongitude: number;
  dropoffLabel: string;
  dropoffLatitude: number;
  dropoffLongitude: number;
  status: BookingStatus;
  expiresAt: string;
  acceptedAt: string | null;
  confirmedAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  cancelledAt: string | null;
  cancelledByRole: CancelledByRole | null;
  cancellationReason: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  seatReservation: SeatReservationSummary | null;
  passenger?: {
    displayName: string;
    contactPhoneMasked: string | null;
  };
  journey?: {
    id: string;
    originLabel: string;
    destinationLabel: string;
    departureTime: string;
    status: string;
    driverProfileId: string;
    agencyId: string | null;
  };
  statusHistory?: BookingHistoryItem[];
  latestPayment?: {
    id: string;
    providerName: string;
    providerOrderId: string;
    amountMinorUnits: number;
    currency: string;
    status: PaymentStatus;
    isMock: boolean;
  } | null;
  latestRefund?: {
    id: string;
    amountMinorUnits: number;
    currency: string;
    status: RefundStatus;
    reason: string;
  } | null;
  cancellationRefundSummary?: CancellationRefundCalculation;
}

export interface BookingActorContext {
  userId: string;
  metadata?: {
    ipAddress?: string | null;
    requestId?: string | null;
  };
}
