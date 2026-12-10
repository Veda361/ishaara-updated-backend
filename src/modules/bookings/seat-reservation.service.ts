import type { Prisma } from '../../generated/prisma/client.js';
import { JourneyStatus, SeatReservationStatus } from '../../generated/prisma/enums.js';
import { ConflictError, NotFoundError } from '../../shared/errors/app-error.js';

export interface LockedJourneyOfferRow {
  id: string;
  driverProfileId: string;
  agencyId: string | null;
  status: JourneyStatus;
  departureTime: Date;
  totalVehicleCapacity: number;
  publishedSeats: number;
  reservedSeats: number;
  availableSeats: number;
  farePerSeatMinor: number;
  currency: string;
}

interface LockedSeatReservationRow {
  id: string;
  journeyId: string;
  bookingId: string;
  seatsCount: number;
  status: SeatReservationStatus;
}

export interface ReserveSeatsInput {
  journeyId: string;
  bookingId: string;
  passengerUserId: string;
  seatsRequested: number;
  expiresAt: Date;
}

export interface ReserveSeatsResult {
  lockedJourney: LockedJourneyOfferRow;
  reservationId: string;
  newAvailableSeats: number;
  newJourneyStatus: JourneyStatus;
}

export interface ReleaseSeatReservationResult {
  released: boolean;
  seatsReleased: number;
  journeyId: string;
  driverProfileId?: string;
  agencyId?: string | null;
  newAvailableSeats?: number;
  newJourneyStatus?: JourneyStatus;
  departureTime?: Date;
}

export class SeatReservationService {
  async lockJourneyOffer(
    tx: Prisma.TransactionClient,
    journeyId: string,
  ): Promise<LockedJourneyOfferRow> {
    const rows = await tx.$queryRaw<LockedJourneyOfferRow[]>`
      SELECT
        "id",
        "driverProfileId",
        "agencyId",
        "status",
        "departureTime",
        "totalVehicleCapacity",
        "publishedSeats",
        "reservedSeats",
        "availableSeats",
        "farePerSeatMinor",
        "currency"
      FROM "journey_offers"
      WHERE "id" = ${journeyId}::uuid
      FOR UPDATE
    `;

    const locked = rows[0];
    if (!locked) {
      throw new NotFoundError('Journey offer not found', 'JOURNEY_NOT_FOUND');
    }

    return locked;
  }

  async lockAndDeductJourneyCapacity(
    tx: Prisma.TransactionClient,
    input: {
      journeyId: string;
      seatsRequested: number;
    },
  ): Promise<{
    lockedJourney: LockedJourneyOfferRow;
    newAvailableSeats: number;
    newJourneyStatus: JourneyStatus;
  }> {
    const locked = await this.lockJourneyOffer(tx, input.journeyId);

    if (locked.status !== JourneyStatus.PUBLISHED && locked.status !== JourneyStatus.FULL) {
      throw new ConflictError(
        `Journey is not accepting bookings (status: ${locked.status})`,
        'JOURNEY_NOT_BOOKABLE',
      );
    }

    if (locked.departureTime.getTime() <= Date.now()) {
      throw new ConflictError(
        'Cannot book a journey whose departure time has passed',
        'JOURNEY_ALREADY_DEPARTED',
      );
    }

    if (
      locked.status === JourneyStatus.FULL ||
      locked.availableSeats < input.seatsRequested ||
      locked.reservedSeats + input.seatsRequested > locked.publishedSeats
    ) {
      throw new ConflictError(
        `Insufficient seats available (requested ${input.seatsRequested}, available ${locked.availableSeats})`,
        'INSUFFICIENT_SEATS',
      );
    }

    const newAvailableSeats = locked.availableSeats - input.seatsRequested;
    const newReservedSeats = locked.reservedSeats + input.seatsRequested;
    const newJourneyStatus = newAvailableSeats === 0 ? JourneyStatus.FULL : JourneyStatus.PUBLISHED;

    await tx.journeyOffer.update({
      where: { id: locked.id },
      data: {
        availableSeats: newAvailableSeats,
        reservedSeats: newReservedSeats,
        status: newJourneyStatus,
      },
    });

    return {
      lockedJourney: locked,
      newAvailableSeats,
      newJourneyStatus,
    };
  }

  async createHeldReservation(
    tx: Prisma.TransactionClient,
    input: ReserveSeatsInput,
  ): Promise<{ reservationId: string }> {
    const reservation = await tx.seatReservation.create({
      data: {
        journeyId: input.journeyId,
        bookingId: input.bookingId,
        passengerUserId: input.passengerUserId,
        seatsCount: input.seatsRequested,
        status: SeatReservationStatus.HELD,
        expiresAt: input.expiresAt,
      },
      select: { id: true },
    });

    return { reservationId: reservation.id };
  }

  async confirmSeatReservation(tx: Prisma.TransactionClient, bookingId: string): Promise<void> {
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        status: SeatReservationStatus;
        expiresAt: Date;
      }>
    >`
      SELECT "id", "status", "expiresAt"
      FROM "seat_reservations"
      WHERE "bookingId" = ${bookingId}::uuid
      FOR UPDATE
    `;

    const reservation = rows[0];
    if (!reservation) {
      throw new NotFoundError('Seat reservation not found for booking', 'RESERVATION_NOT_FOUND');
    }

    if (reservation.status === SeatReservationStatus.CONFIRMED) {
      return;
    }

    if (reservation.status !== SeatReservationStatus.HELD) {
      throw new ConflictError(
        `Cannot confirm reservation in status ${reservation.status}`,
        'RESERVATION_NOT_ACTIVE',
      );
    }

    if (reservation.expiresAt.getTime() <= Date.now()) {
      throw new ConflictError('Seat reservation hold has expired', 'RESERVATION_EXPIRED');
    }

    await tx.seatReservation.update({
      where: { id: reservation.id },
      data: {
        status: SeatReservationStatus.CONFIRMED,
        confirmedAt: new Date(),
      },
    });
  }

  async releaseSeatReservation(
    tx: Prisma.TransactionClient,
    input: {
      bookingId: string;
      nextStatus: typeof SeatReservationStatus.RELEASED | typeof SeatReservationStatus.EXPIRED;
      reason: string;
    },
  ): Promise<ReleaseSeatReservationResult> {
    const rows = await tx.$queryRaw<LockedSeatReservationRow[]>`
      SELECT "id", "journeyId", "bookingId", "seatsCount", "status"
      FROM "seat_reservations"
      WHERE "bookingId" = ${input.bookingId}::uuid
      FOR UPDATE
    `;

    const reservation = rows[0];
    if (!reservation) {
      return {
        released: false,
        seatsReleased: 0,
        journeyId: '',
      };
    }

    if (
      reservation.status === SeatReservationStatus.RELEASED ||
      reservation.status === SeatReservationStatus.EXPIRED
    ) {
      return {
        released: false,
        seatsReleased: 0,
        journeyId: reservation.journeyId,
      };
    }

    const lockedJourney = await this.lockJourneyOffer(tx, reservation.journeyId);

    const newReservedSeats = Math.max(0, lockedJourney.reservedSeats - reservation.seatsCount);
    const newAvailableSeats = Math.min(
      lockedJourney.publishedSeats,
      lockedJourney.availableSeats + reservation.seatsCount,
    );

    const shouldReopenPublished =
      lockedJourney.status === JourneyStatus.FULL &&
      newAvailableSeats > 0 &&
      lockedJourney.departureTime.getTime() > Date.now();

    const newJourneyStatus = shouldReopenPublished ? JourneyStatus.PUBLISHED : lockedJourney.status;

    await tx.journeyOffer.update({
      where: { id: lockedJourney.id },
      data: {
        reservedSeats: newReservedSeats,
        availableSeats: newAvailableSeats,
        status: newJourneyStatus,
      },
    });

    await tx.seatReservation.update({
      where: { id: reservation.id },
      data: {
        status: input.nextStatus,
        releasedAt: new Date(),
        releaseReason: input.reason,
      },
    });

    return {
      released: true,
      seatsReleased: reservation.seatsCount,
      journeyId: lockedJourney.id,
      driverProfileId: lockedJourney.driverProfileId,
      agencyId: lockedJourney.agencyId,
      newAvailableSeats,
      newJourneyStatus,
      departureTime: lockedJourney.departureTime,
    };
  }
}

export const seatReservationService = new SeatReservationService();
