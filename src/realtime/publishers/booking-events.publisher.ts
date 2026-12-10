import { randomUUID } from 'node:crypto';
import type { Server as SocketIOServer } from 'socket.io';
import { logger } from '../../config/logger.js';
import {
  REALTIME_EVENTS,
  type RealtimeEventEnvelope,
  type RealtimeEventName,
  type RealtimeEventPayloadMap,
} from '../events/event-contracts.js';
import { ROOM_BUILDERS } from '../rooms/room-names.js';

let bookingSocketIo: SocketIOServer | null = null;

export function attachBookingSocketIoEmitter(io: SocketIOServer | null): void {
  bookingSocketIo = io;
}

function buildEnvelope<TEvent extends RealtimeEventName>(
  event: TEvent,
  payload: RealtimeEventPayloadMap[TEvent],
  correlationId?: string,
): RealtimeEventEnvelope<RealtimeEventPayloadMap[TEvent]> {
  return {
    eventId: randomUUID(),
    event,
    occurredAt: new Date().toISOString(),
    ...(correlationId ? { correlationId } : {}),
    payload,
  };
}

function emitToRooms<TEvent extends keyof RealtimeEventPayloadMap>(
  event: TEvent,
  payload: RealtimeEventPayloadMap[TEvent],
  rooms: readonly string[],
  correlationId?: string,
): void {
  if (!bookingSocketIo) {
    return;
  }

  const envelope = buildEnvelope(event, payload, correlationId);
  try {
    for (const room of new Set(rooms)) {
      bookingSocketIo.to(room).emit(event, envelope);
    }
  } catch (error) {
    logger.warn({ err: error, event, rooms }, 'Failed emitting Socket.IO booking/payment event');
  }
}

export interface BookingRealtimePublisher {
  emitBookingRequested(input: {
    bookingId: string;
    journeyId: string;
    passengerId: string;
    driverId: string;
    agencyId?: string | null;
    correlationId?: string;
  }): void;
  emitBookingAccepted(input: {
    bookingId: string;
    journeyId: string;
    passengerId: string;
    driverId: string;
    agencyId?: string | null;
    correlationId?: string;
  }): void;
  emitBookingConfirmed(input: {
    bookingId: string;
    journeyId: string;
    passengerId: string;
    driverId: string;
    agencyId?: string | null;
    seatsReserved: number;
    correlationId?: string;
  }): void;
  emitBookingCancelled(input: {
    bookingId: string;
    journeyId: string;
    passengerId: string;
    driverId: string;
    agencyId?: string | null;
    cancelledBy: string;
    reason?: string;
    correlationId?: string;
  }): void;
  emitPaymentSucceeded(input: {
    paymentId: string;
    bookingId: string;
    passengerId: string;
    driverId: string;
    agencyId?: string | null;
    amountMinorUnits: number;
    correlationId?: string;
  }): void;
}

export const bookingRealtimePublisher: BookingRealtimePublisher = {
  emitBookingRequested(input) {
    emitToRooms(
      REALTIME_EVENTS.BOOKING_REQUESTED,
      {
        bookingId: input.bookingId,
        journeyId: input.journeyId,
        passengerId: input.passengerId,
      },
      [
        ROOM_BUILDERS.user(input.passengerId),
        ROOM_BUILDERS.driver(input.driverId),
        ROOM_BUILDERS.journey(input.journeyId),
        ROOM_BUILDERS.booking(input.bookingId),
        ...(input.agencyId ? [ROOM_BUILDERS.agency(input.agencyId)] : []),
      ],
      input.correlationId,
    );
  },

  emitBookingAccepted(input) {
    emitToRooms(
      REALTIME_EVENTS.BOOKING_ACCEPTED,
      {
        bookingId: input.bookingId,
        journeyId: input.journeyId,
        driverId: input.driverId,
      },
      [
        ROOM_BUILDERS.user(input.passengerId),
        ROOM_BUILDERS.driver(input.driverId),
        ROOM_BUILDERS.booking(input.bookingId),
        ...(input.agencyId ? [ROOM_BUILDERS.agency(input.agencyId)] : []),
      ],
      input.correlationId,
    );
  },

  emitBookingConfirmed(input) {
    emitToRooms(
      REALTIME_EVENTS.BOOKING_CONFIRMED,
      {
        bookingId: input.bookingId,
        journeyId: input.journeyId,
        seatsReserved: input.seatsReserved,
      },
      [
        ROOM_BUILDERS.user(input.passengerId),
        ROOM_BUILDERS.driver(input.driverId),
        ROOM_BUILDERS.journey(input.journeyId),
        ROOM_BUILDERS.booking(input.bookingId),
        ...(input.agencyId ? [ROOM_BUILDERS.agency(input.agencyId)] : []),
      ],
      input.correlationId,
    );
  },

  emitBookingCancelled(input) {
    emitToRooms(
      REALTIME_EVENTS.BOOKING_CANCELLED,
      {
        bookingId: input.bookingId,
        cancelledBy: input.cancelledBy,
        ...(input.reason ? { reason: input.reason } : {}),
      },
      [
        ROOM_BUILDERS.user(input.passengerId),
        ROOM_BUILDERS.driver(input.driverId),
        ROOM_BUILDERS.journey(input.journeyId),
        ROOM_BUILDERS.booking(input.bookingId),
        ...(input.agencyId ? [ROOM_BUILDERS.agency(input.agencyId)] : []),
      ],
      input.correlationId,
    );
  },

  emitPaymentSucceeded(input) {
    emitToRooms(
      REALTIME_EVENTS.PAYMENT_SUCCEEDED,
      {
        paymentId: input.paymentId,
        bookingId: input.bookingId,
        amountMinorUnits: input.amountMinorUnits,
      },
      [
        ROOM_BUILDERS.user(input.passengerId),
        ROOM_BUILDERS.driver(input.driverId),
        ROOM_BUILDERS.booking(input.bookingId),
        ...(input.agencyId ? [ROOM_BUILDERS.agency(input.agencyId)] : []),
      ],
      input.correlationId,
    );
  },
};
