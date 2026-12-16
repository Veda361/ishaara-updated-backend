import { randomUUID } from 'node:crypto';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { Prisma } from '../../generated/prisma/client.js';
import {
  AccountStatus,
  AgencyOperationalStatus,
  AgencyRole,
  BookingStatus,
  CancelledByRole,
  DriverOnboardingStatus,
  PaymentStatus,
  RefundStatus,
  SeatReservationStatus,
  VerificationStatus,
} from '../../generated/prisma/enums.js';
import {
  enqueueBookingNotificationJob,
  enqueueRefundProcessingJob,
} from '../../jobs/producers/phase4-jobs.js';
import { bookingRealtimePublisher } from '../../realtime/publishers/booking-events.publisher.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import { journeySearchCache } from '../journey-discovery/journey-cache.service.js';
import { assertValidBookingTransition } from './booking-state-machine.js';
import { bookingsRepository, type BookingDetailRecord } from './bookings.repository.js';
import type {
  CancelBookingBody,
  CreateBookingBody,
  ListBookingsQuery,
  RejectBookingBody,
} from './bookings.schema.js';
import type { BookingActorContext, BookingSummaryDto } from './bookings.types.js';
import { calculateCancellationRefund } from './cancellation-policy.js';
import { seatReservationService } from './seat-reservation.service.js';

const CONTACT_ELIGIBLE_BOOKING_STATUSES = new Set<BookingStatus>([
  BookingStatus.ACCEPTED,
  BookingStatus.CONFIRMED,
  BookingStatus.COMPLETED,
]);

function formatPassengerDisplayName(rawName: string | null | undefined): string {
  const trimmed = (rawName ?? '').trim();
  if (!trimmed) {
    return 'Passenger';
  }
  const parts = trimmed.split(/\s+/);
  const first = parts[0] ?? '';
  if (parts.length <= 1) {
    return first || 'Passenger';
  }
  const last = parts[parts.length - 1] ?? '';
  const lastInitial = last.charAt(0).toUpperCase();
  return lastInitial ? `${first} ${lastInitial}.` : first;
}

function maskPhoneNumber(rawPhone: string | null | undefined): string | null {
  if (!rawPhone) {
    return null;
  }
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length < 4) {
    return null;
  }
  const last4 = digits.slice(-4);
  return `${'*'.repeat(Math.max(4, digits.length - 4))}${last4}`;
}

function formatBookingSummary(
  record: BookingDetailRecord,
  options: { includeHistory?: boolean } = {},
): BookingSummaryDto {
  const latestPayment = record.payments[0] ?? null;
  const latestRefund = record.refunds[0] ?? null;
  const passengerUser = 'passenger' in record ? record.passenger : undefined;

  return {
    id: record.id,
    journeyId: record.journeyId,
    passengerUserId: record.passengerUserId,
    agencyId: record.agencyId,
    seatsRequested: record.seatsRequested,
    farePerSeatMinor: record.farePerSeatMinor,
    subtotalMinor: record.subtotalMinor,
    platformFeeMinor: record.platformFeeMinor,
    totalAmountMinor: record.totalAmountMinor,
    currency: record.currency,
    pickupLabel: record.pickupLabel,
    pickupLatitude: record.pickupLatitude,
    pickupLongitude: record.pickupLongitude,
    dropoffLabel: record.dropoffLabel,
    dropoffLatitude: record.dropoffLatitude,
    dropoffLongitude: record.dropoffLongitude,
    status: record.status,
    expiresAt: record.expiresAt.toISOString(),
    acceptedAt: record.acceptedAt ? record.acceptedAt.toISOString() : null,
    confirmedAt: record.confirmedAt ? record.confirmedAt.toISOString() : null,
    rejectedAt: record.rejectedAt ? record.rejectedAt.toISOString() : null,
    rejectionReason: record.rejectionReason,
    cancelledAt: record.cancelledAt ? record.cancelledAt.toISOString() : null,
    cancelledByRole: record.cancelledByRole,
    cancellationReason: record.cancellationReason,
    completedAt: record.completedAt ? record.completedAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    seatReservation: record.seatReservation
      ? {
          id: record.seatReservation.id,
          seatsCount: record.seatReservation.seatsCount,
          status: record.seatReservation.status,
          expiresAt: record.seatReservation.expiresAt.toISOString(),
          confirmedAt: record.seatReservation.confirmedAt
            ? record.seatReservation.confirmedAt.toISOString()
            : null,
          releasedAt: record.seatReservation.releasedAt
            ? record.seatReservation.releasedAt.toISOString()
            : null,
          releaseReason: record.seatReservation.releaseReason,
        }
      : null,
    ...(passengerUser
      ? {
          passenger: {
            displayName: formatPassengerDisplayName(passengerUser.name),
            contactPhoneMasked: CONTACT_ELIGIBLE_BOOKING_STATUSES.has(record.status)
              ? maskPhoneNumber(passengerUser.phoneNumber)
              : null,
          },
        }
      : {}),
    journey: {
      id: record.journey.id,
      originLabel: record.journey.originLabel,
      destinationLabel: record.journey.destinationLabel,
      departureTime: record.journey.departureTime.toISOString(),
      status: record.journey.status,
      driverProfileId: record.journey.driverProfileId,
      agencyId: record.journey.agencyId,
    },
    ...(options.includeHistory
      ? {
          statusHistory: record.statusHistory.map((item) => ({
            id: item.id,
            fromStatus: item.fromStatus,
            toStatus: item.toStatus,
            actorUserId: item.actorUserId,
            reason: item.reason,
            createdAt: item.createdAt.toISOString(),
          })),
        }
      : {}),
    latestPayment: latestPayment
      ? {
          id: latestPayment.id,
          providerName: latestPayment.providerName,
          providerOrderId: latestPayment.providerOrderId,
          amountMinorUnits: latestPayment.amountMinorUnits,
          currency: latestPayment.currency,
          status: latestPayment.status,
          isMock: latestPayment.isMock,
        }
      : null,
    latestRefund: latestRefund
      ? {
          id: latestRefund.id,
          amountMinorUnits: latestRefund.amountMinorUnits,
          currency: latestRefund.currency,
          status: latestRefund.status,
          reason: latestRefund.reason,
        }
      : null,
  };
}

export class BookingsService {
  private async hasActiveAgencyAdminAccess(
    tx: Prisma.TransactionClient,
    userId: string,
    agencyId: string,
  ): Promise<boolean> {
    const membership = await tx.agencyMembership.findFirst({
      where: {
        agencyId,
        userId,
        isActive: true,
        role: { in: [AgencyRole.AGENCY_OWNER, AgencyRole.AGENCY_MANAGER] },
        agency: { isActive: true },
      },
      select: { id: true },
    });
    return membership !== null;
  }

  private async assertDriverOrAgencyCanManageBooking(
    tx: Prisma.TransactionClient,
    actorUserId: string,
    booking: BookingDetailRecord,
  ): Promise<'DRIVER' | 'AGENCY'> {
    const isDriverOwner = booking.journey.driverProfile.userId === actorUserId;

    if (isDriverOwner) {
      if (booking.journey.driverProfile.user.accountStatus !== AccountStatus.ACTIVE) {
        throw new ForbiddenError('Driver user account is not active', 'ACCOUNT_NOT_ACTIVE');
      }
      if (
        booking.journey.driverProfile.verificationStatus !== VerificationStatus.VERIFIED ||
        booking.journey.driverProfile.onboardingStatus !== DriverOnboardingStatus.APPROVED
      ) {
        throw new ForbiddenError(
          'Driver is not approved for operational actions',
          'DRIVER_NOT_APPROVED',
        );
      }
      if (
        booking.journey.agency &&
        (!booking.journey.agency.isActive ||
          booking.journey.agency.operationalStatus !== AgencyOperationalStatus.ACTIVE ||
          booking.journey.agency.verificationStatus !== VerificationStatus.VERIFIED)
      ) {
        throw new ForbiddenError('Associated agency is not operational', 'AGENCY_NOT_OPERATIONAL');
      }
      return 'DRIVER';
    }

    if (booking.agencyId) {
      const hasAgencyAdmin = await this.hasActiveAgencyAdminAccess(
        tx,
        actorUserId,
        booking.agencyId,
      );
      if (hasAgencyAdmin) {
        if (
          !booking.journey.agency ||
          !booking.journey.agency.isActive ||
          booking.journey.agency.operationalStatus !== AgencyOperationalStatus.ACTIVE ||
          booking.journey.agency.verificationStatus !== VerificationStatus.VERIFIED
        ) {
          throw new ForbiddenError('Agency is not operational', 'AGENCY_NOT_OPERATIONAL');
        }
        return 'AGENCY';
      }
    }

    throw new ForbiddenError(
      'You are not authorized to manage this booking',
      'BOOKING_ACCESS_DENIED',
    );
  }

  async createBooking(
    actor: BookingActorContext,
    input: CreateBookingBody,
  ): Promise<{ booking: BookingSummaryDto; idempotentReplay: boolean }> {
    const user = await prisma.user.findUnique({
      where: { id: actor.userId },
      select: { id: true, accountStatus: true },
    });

    if (!user || user.accountStatus !== AccountStatus.ACTIVE) {
      throw new ForbiddenError(
        'User account must be active to book a journey',
        'ACCOUNT_NOT_ACTIVE',
      );
    }

    const existingIdempotent = await bookingsRepository.findByIdempotencyKey(input.idempotencyKey);
    if (existingIdempotent) {
      if (existingIdempotent.passengerUserId !== actor.userId) {
        throw new ConflictError(
          'Idempotency key belongs to another user',
          'IDEMPOTENCY_KEY_CONFLICT',
        );
      }
      return {
        booking: formatBookingSummary(existingIdempotent, { includeHistory: true }),
        idempotentReplay: true,
      };
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + env.SEAT_RESERVATION_TTL_MINUTES * 60_000);
    const bookingId = randomUUID();

    try {
      const txResult = await prisma.$transaction(async (tx) => {
        const { lockedJourney, newAvailableSeats, newJourneyStatus } =
          await seatReservationService.lockAndDeductJourneyCapacity(tx, {
            journeyId: input.journeyId,
            seatsRequested: input.seatsRequested,
          });

        const driverProfile = await tx.driverProfile.findUnique({
          where: { id: lockedJourney.driverProfileId },
          select: {
            userId: true,
            verificationStatus: true,
            onboardingStatus: true,
            user: { select: { accountStatus: true } },
          },
        });

        if (
          !driverProfile ||
          driverProfile.user.accountStatus !== AccountStatus.ACTIVE ||
          driverProfile.verificationStatus !== VerificationStatus.VERIFIED ||
          driverProfile.onboardingStatus !== DriverOnboardingStatus.APPROVED
        ) {
          throw new ConflictError(
            'Journey driver is no longer eligible to accept bookings',
            'DRIVER_NOT_ELIGIBLE',
          );
        }

        if (driverProfile.userId === actor.userId) {
          throw new ConflictError(
            'Driver cannot request a booking on their own journey',
            'SELF_BOOKING_NOT_ALLOWED',
          );
        }

        if (lockedJourney.agencyId) {
          const agency = await tx.agency.findUnique({
            where: { id: lockedJourney.agencyId },
            select: {
              isActive: true,
              operationalStatus: true,
              verificationStatus: true,
            },
          });
          if (
            !agency ||
            !agency.isActive ||
            agency.operationalStatus !== AgencyOperationalStatus.ACTIVE ||
            agency.verificationStatus !== VerificationStatus.VERIFIED
          ) {
            throw new ConflictError(
              'Journey agency is not currently operational',
              'AGENCY_NOT_OPERATIONAL',
            );
          }
        }

        const subtotalMinor = lockedJourney.farePerSeatMinor * input.seatsRequested;
        const platformFeeMinor = Math.round((subtotalMinor * env.PLATFORM_COMMISSION_BPS) / 10_000);
        const totalAmountMinor = subtotalMinor + platformFeeMinor;

        await tx.booking.create({
          data: {
            id: bookingId,
            journeyId: lockedJourney.id,
            passengerUserId: actor.userId,
            agencyId: lockedJourney.agencyId,
            seatsRequested: input.seatsRequested,
            farePerSeatMinor: lockedJourney.farePerSeatMinor,
            subtotalMinor,
            platformFeeMinor,
            totalAmountMinor,
            currency: lockedJourney.currency,
            pickupLabel: input.pickupLabel,
            pickupLatitude: input.pickupCoordinates.latitude,
            pickupLongitude: input.pickupCoordinates.longitude,
            dropoffLabel: input.dropoffLabel,
            dropoffLatitude: input.dropoffCoordinates.latitude,
            dropoffLongitude: input.dropoffCoordinates.longitude,
            status: BookingStatus.PENDING,
            idempotencyKey: input.idempotencyKey,
            expiresAt,
          },
        });

        await seatReservationService.createHeldReservation(tx, {
          journeyId: lockedJourney.id,
          bookingId,
          passengerUserId: actor.userId,
          seatsRequested: input.seatsRequested,
          expiresAt,
        });

        await tx.bookingStatusHistory.create({
          data: {
            bookingId,
            fromStatus: null,
            toStatus: BookingStatus.PENDING,
            actorUserId: actor.userId,
            reason: 'Booking requested by passenger with atomic seat hold',
          },
        });

        await recordAuditLog(
          {
            actorId: actor.userId,
            agencyId: lockedJourney.agencyId,
            action: 'booking.requested',
            entityType: 'Booking',
            entityId: bookingId,
            metadata: {
              journeyId: lockedJourney.id,
              seatsRequested: input.seatsRequested,
              totalAmountMinor,
            },
            ipAddress: actor.metadata?.ipAddress ?? null,
            requestId: actor.metadata?.requestId ?? null,
          },
          tx,
        );

        const created = await bookingsRepository.findById(bookingId, tx);
        if (!created) {
          throw new Error('Created booking disappeared before commit');
        }

        return {
          booking: created,
          lockedJourney,
          newAvailableSeats,
          newJourneyStatus,
          driverUserId: driverProfile.userId,
        };
      });

      await journeySearchCache.invalidateSearchCache();

      bookingRealtimePublisher.emitBookingRequested({
        bookingId: txResult.booking.id,
        journeyId: txResult.lockedJourney.id,
        passengerId: actor.userId,
        driverId: txResult.lockedJourney.driverProfileId,
        agencyId: txResult.lockedJourney.agencyId,
        correlationId: actor.metadata?.requestId ?? undefined,
      });

      await enqueueBookingNotificationJob({
        bookingId: txResult.booking.id,
        eventType: 'BOOKING_REQUESTED',
        recipientUserId: txResult.driverUserId,
        idempotencyKey: `booking-requested:${txResult.booking.id}`,
      });

      return {
        booking: formatBookingSummary(txResult.booking, { includeHistory: true }),
        idempotentReplay: false,
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const replay = await bookingsRepository.findByIdempotencyKey(input.idempotencyKey);
        if (replay && replay.passengerUserId === actor.userId) {
          return {
            booking: formatBookingSummary(replay, { includeHistory: true }),
            idempotentReplay: true,
          };
        }

        throw new ConflictError(
          'An active booking already exists for this passenger on this journey',
          'DUPLICATE_ACTIVE_BOOKING',
        );
      }
      throw error;
    }
  }

  async getBookingDetail(actorUserId: string, bookingId: string): Promise<BookingSummaryDto> {
    const record = await bookingsRepository.findById(bookingId);
    if (!record) {
      throw new NotFoundError('Booking not found', 'BOOKING_NOT_FOUND');
    }

    const isPassenger = record.passengerUserId === actorUserId;
    const isDriverOwner = record.journey.driverProfile.userId === actorUserId;
    const isAgencyAdmin = record.agencyId
      ? await this.hasActiveAgencyAdminAccess(prisma, actorUserId, record.agencyId)
      : false;

    if (!isPassenger && !isDriverOwner && !isAgencyAdmin) {
      throw new ForbiddenError('You do not have access to this booking', 'BOOKING_ACCESS_DENIED');
    }

    return formatBookingSummary(record, { includeHistory: true });
  }

  async listPassengerBookings(
    passengerUserId: string,
    query: ListBookingsQuery,
  ): Promise<{ items: BookingSummaryDto[]; total: number }> {
    const { items, total } = await bookingsRepository.listByPassenger({
      passengerUserId,
      status: query.status,
      page: query.page,
      limit: query.limit,
    });

    return {
      items: items.map((item) => formatBookingSummary(item)),
      total,
    };
  }

  async listDriverBookingRequests(
    driverUserId: string,
    query: ListBookingsQuery,
  ): Promise<{ items: BookingSummaryDto[]; total: number }> {
    const { items, total } = await bookingsRepository.listByDriverUser({
      driverUserId,
      status: query.status,
      page: query.page,
      limit: query.limit,
    });

    return {
      items: items.map((item) => formatBookingSummary(item)),
      total,
    };
  }

  async listAgencyBookings(
    agencyId: string,
    query: ListBookingsQuery,
  ): Promise<{ items: BookingSummaryDto[]; total: number }> {
    const { items, total } = await bookingsRepository.listByAgency({
      agencyId,
      status: query.status,
      page: query.page,
      limit: query.limit,
    });

    return {
      items: items.map((item) => formatBookingSummary(item)),
      total,
    };
  }

  async acceptBooking(actor: BookingActorContext, bookingId: string): Promise<BookingSummaryDto> {
    const now = new Date();
    const extendedPaymentExpiry = new Date(
      now.getTime() + env.SEAT_RESERVATION_TTL_MINUTES * 60_000,
    );

    const updated = await prisma.$transaction(async (tx) => {
      await bookingsRepository.lockBookingRow(tx, bookingId);
      const existing = await bookingsRepository.findById(bookingId, tx);
      if (!existing) {
        throw new NotFoundError('Booking not found', 'BOOKING_NOT_FOUND');
      }

      await this.assertDriverOrAgencyCanManageBooking(tx, actor.userId, existing);
      assertValidBookingTransition(existing.status, BookingStatus.ACCEPTED);

      if (existing.expiresAt.getTime() <= now.getTime()) {
        throw new ConflictError(
          'Booking request reservation has expired and cannot be accepted',
          'BOOKING_EXPIRED',
        );
      }

      if (
        !existing.seatReservation ||
        existing.seatReservation.status !== SeatReservationStatus.HELD
      ) {
        throw new ConflictError(
          'Seat reservation hold is no longer active',
          'RESERVATION_NOT_ACTIVE',
        );
      }

      const nextExpiresAt =
        extendedPaymentExpiry.getTime() > existing.expiresAt.getTime()
          ? extendedPaymentExpiry
          : existing.expiresAt;

      await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: BookingStatus.ACCEPTED,
          acceptedAt: now,
          expiresAt: nextExpiresAt,
        },
      });

      await tx.seatReservation.update({
        where: { bookingId },
        data: { expiresAt: nextExpiresAt },
      });

      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          fromStatus: existing.status,
          toStatus: BookingStatus.ACCEPTED,
          actorUserId: actor.userId,
          reason: 'Booking accepted; awaiting passenger payment confirmation',
        },
      });

      await recordAuditLog(
        {
          actorId: actor.userId,
          agencyId: existing.agencyId,
          action: 'booking.accepted',
          entityType: 'Booking',
          entityId: bookingId,
          ipAddress: actor.metadata?.ipAddress ?? null,
          requestId: actor.metadata?.requestId ?? null,
        },
        tx,
      );

      const refreshed = await bookingsRepository.findById(bookingId, tx);
      if (!refreshed) {
        throw new Error('Accepted booking disappeared before commit');
      }
      return refreshed;
    });

    bookingRealtimePublisher.emitBookingAccepted({
      bookingId: updated.id,
      journeyId: updated.journeyId,
      passengerId: updated.passengerUserId,
      driverId: updated.journey.driverProfileId,
      agencyId: updated.agencyId,
      correlationId: actor.metadata?.requestId ?? undefined,
    });

    await enqueueBookingNotificationJob({
      bookingId: updated.id,
      eventType: 'BOOKING_ACCEPTED',
      recipientUserId: updated.passengerUserId,
      idempotencyKey: `booking-accepted:${updated.id}`,
    });

    return formatBookingSummary(updated, { includeHistory: true });
  }

  async rejectBooking(
    actor: BookingActorContext,
    bookingId: string,
    input: RejectBookingBody,
  ): Promise<BookingSummaryDto> {
    const now = new Date();

    const result = await prisma.$transaction(async (tx) => {
      await bookingsRepository.lockBookingRow(tx, bookingId);
      const existing = await bookingsRepository.findById(bookingId, tx);
      if (!existing) {
        throw new NotFoundError('Booking not found', 'BOOKING_NOT_FOUND');
      }

      await this.assertDriverOrAgencyCanManageBooking(tx, actor.userId, existing);
      assertValidBookingTransition(existing.status, BookingStatus.REJECTED);

      await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: BookingStatus.REJECTED,
          rejectedAt: now,
          rejectionReason: input.reason,
        },
      });

      const releaseResult = await seatReservationService.releaseSeatReservation(tx, {
        bookingId,
        nextStatus: SeatReservationStatus.RELEASED,
        reason: `BOOKING_REJECTED: ${input.reason}`,
      });

      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          fromStatus: existing.status,
          toStatus: BookingStatus.REJECTED,
          actorUserId: actor.userId,
          reason: input.reason,
        },
      });

      await recordAuditLog(
        {
          actorId: actor.userId,
          agencyId: existing.agencyId,
          action: 'booking.rejected',
          entityType: 'Booking',
          entityId: bookingId,
          metadata: { reason: input.reason },
          ipAddress: actor.metadata?.ipAddress ?? null,
          requestId: actor.metadata?.requestId ?? null,
        },
        tx,
      );

      const refreshed = await bookingsRepository.findById(bookingId, tx);
      if (!refreshed) {
        throw new Error('Rejected booking disappeared before commit');
      }
      return { booking: refreshed, releaseResult };
    });

    if (result.releaseResult.released) {
      await journeySearchCache.invalidateSearchCache();
    }

    bookingRealtimePublisher.emitBookingCancelled({
      bookingId: result.booking.id,
      journeyId: result.booking.journeyId,
      passengerId: result.booking.passengerUserId,
      driverId: result.booking.journey.driverProfileId,
      agencyId: result.booking.agencyId,
      cancelledBy: 'PROVIDER',
      reason: input.reason,
      correlationId: actor.metadata?.requestId ?? undefined,
    });

    await enqueueBookingNotificationJob({
      bookingId: result.booking.id,
      eventType: 'BOOKING_REJECTED',
      recipientUserId: result.booking.passengerUserId,
      idempotencyKey: `booking-rejected:${result.booking.id}`,
    });

    return formatBookingSummary(result.booking, { includeHistory: true });
  }

  async cancelBooking(
    actor: BookingActorContext,
    bookingId: string,
    input: CancelBookingBody,
  ): Promise<BookingSummaryDto> {
    const now = new Date();

    const txResult = await prisma.$transaction(async (tx) => {
      await bookingsRepository.lockBookingRow(tx, bookingId);
      const existing = await bookingsRepository.findById(bookingId, tx);
      if (!existing) {
        throw new NotFoundError('Booking not found', 'BOOKING_NOT_FOUND');
      }

      let cancelledByRole: CancelledByRole;
      if (existing.passengerUserId === actor.userId) {
        cancelledByRole = CancelledByRole.PASSENGER;
      } else if (existing.journey.driverProfile.userId === actor.userId) {
        cancelledByRole = CancelledByRole.DRIVER;
      } else if (
        existing.agencyId &&
        (await this.hasActiveAgencyAdminAccess(tx, actor.userId, existing.agencyId))
      ) {
        cancelledByRole = CancelledByRole.AGENCY;
      } else {
        throw new ForbiddenError(
          'You are not authorized to cancel this booking',
          'BOOKING_ACCESS_DENIED',
        );
      }

      assertValidBookingTransition(existing.status, BookingStatus.CANCELLED);

      const capturedPayment = existing.payments.find((p) => p.status === PaymentStatus.CAPTURED);
      const totalPaidMinor = capturedPayment ? capturedPayment.amountMinorUnits : 0;

      const refundCalc = calculateCancellationRefund({
        cancelledBy: cancelledByRole,
        totalPaidMinor,
        departureTime: existing.journey.departureTime,
        cancelledAt: now,
      });

      await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: BookingStatus.CANCELLED,
          cancelledAt: now,
          cancelledByRole,
          cancelledByUserId: actor.userId,
          cancellationReason: input.reason,
        },
      });

      const releaseResult = await seatReservationService.releaseSeatReservation(tx, {
        bookingId,
        nextStatus: SeatReservationStatus.RELEASED,
        reason: `BOOKING_CANCELLED_BY_${cancelledByRole}: ${input.reason}`,
      });

      let queuedRefund: {
        refundId: string;
        paymentTransactionId: string;
      } | null = null;

      if (capturedPayment && refundCalc.eligibleForRefund && refundCalc.refundAmountMinor > 0) {
        const existingActiveRefund = await tx.refundTransaction.findFirst({
          where: {
            bookingId,
            status: {
              in: [RefundStatus.REQUESTED, RefundStatus.PROCESSING, RefundStatus.SUCCEEDED],
            },
          },
          select: { id: true },
        });

        if (!existingActiveRefund) {
          const createdRefund = await tx.refundTransaction.create({
            data: {
              bookingId,
              paymentTransactionId: capturedPayment.id,
              requestedByUserId: actor.userId,
              amountMinorUnits: refundCalc.refundAmountMinor,
              currency: capturedPayment.currency,
              status: RefundStatus.REQUESTED,
              reason: `${refundCalc.policyCode}: ${input.reason}`,
              idempotencyKey: `cancel-refund:${bookingId}`,
            },
            select: { id: true, paymentTransactionId: true },
          });
          queuedRefund = {
            refundId: createdRefund.id,
            paymentTransactionId: createdRefund.paymentTransactionId,
          };
        }
      }

      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          fromStatus: existing.status,
          toStatus: BookingStatus.CANCELLED,
          actorUserId: actor.userId,
          reason: `${input.reason} [${refundCalc.policyCode}]`,
        },
      });

      await recordAuditLog(
        {
          actorId: actor.userId,
          agencyId: existing.agencyId,
          action: 'booking.cancelled',
          entityType: 'Booking',
          entityId: bookingId,
          metadata: {
            cancelledByRole,
            reason: input.reason,
            refundPolicyCode: refundCalc.policyCode,
            refundAmountMinor: refundCalc.refundAmountMinor,
          },
          ipAddress: actor.metadata?.ipAddress ?? null,
          requestId: actor.metadata?.requestId ?? null,
        },
        tx,
      );

      const refreshed = await bookingsRepository.findById(bookingId, tx);
      if (!refreshed) {
        throw new Error('Cancelled booking disappeared before commit');
      }

      return {
        booking: refreshed,
        cancelledByRole,
        refundCalc,
        releaseResult,
        queuedRefund,
      };
    });

    if (txResult.releaseResult.released) {
      await journeySearchCache.invalidateSearchCache();
    }

    if (txResult.queuedRefund) {
      await enqueueRefundProcessingJob({
        refundId: txResult.queuedRefund.refundId,
        bookingId: txResult.booking.id,
        paymentTransactionId: txResult.queuedRefund.paymentTransactionId,
      });
    }

    bookingRealtimePublisher.emitBookingCancelled({
      bookingId: txResult.booking.id,
      journeyId: txResult.booking.journeyId,
      passengerId: txResult.booking.passengerUserId,
      driverId: txResult.booking.journey.driverProfileId,
      agencyId: txResult.booking.agencyId,
      cancelledBy: txResult.cancelledByRole,
      reason: input.reason,
      correlationId: actor.metadata?.requestId ?? undefined,
    });

    await enqueueBookingNotificationJob({
      bookingId: txResult.booking.id,
      eventType: 'BOOKING_CANCELLED',
      recipientUserId:
        txResult.cancelledByRole === CancelledByRole.PASSENGER
          ? txResult.booking.journey.driverProfile.userId
          : txResult.booking.passengerUserId,
      idempotencyKey: `booking-cancelled:${txResult.booking.id}`,
    });

    return {
      ...formatBookingSummary(txResult.booking, { includeHistory: true }),
      cancellationRefundSummary: txResult.refundCalc,
    };
  }

  async completeBooking(actor: BookingActorContext, bookingId: string): Promise<BookingSummaryDto> {
    const now = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      await bookingsRepository.lockBookingRow(tx, bookingId);
      const existing = await bookingsRepository.findById(bookingId, tx);
      if (!existing) {
        throw new NotFoundError('Booking not found', 'BOOKING_NOT_FOUND');
      }

      await this.assertDriverOrAgencyCanManageBooking(tx, actor.userId, existing);
      assertValidBookingTransition(existing.status, BookingStatus.COMPLETED);

      await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: BookingStatus.COMPLETED,
          completedAt: now,
        },
      });

      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          fromStatus: existing.status,
          toStatus: BookingStatus.COMPLETED,
          actorUserId: actor.userId,
          reason: 'Booking marked completed',
        },
      });

      await recordAuditLog(
        {
          actorId: actor.userId,
          agencyId: existing.agencyId,
          action: 'booking.completed',
          entityType: 'Booking',
          entityId: bookingId,
          ipAddress: actor.metadata?.ipAddress ?? null,
          requestId: actor.metadata?.requestId ?? null,
        },
        tx,
      );

      const refreshed = await bookingsRepository.findById(bookingId, tx);
      if (!refreshed) {
        throw new Error('Completed booking disappeared before commit');
      }
      return refreshed;
    });

    return formatBookingSummary(updated, { includeHistory: true });
  }
}

export const bookingsService = new BookingsService();
