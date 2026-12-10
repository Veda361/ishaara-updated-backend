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

let attachedSocketIo: SocketIOServer | null = null;

export function attachSocketIoEmitter(io: SocketIOServer | null): void {
  attachedSocketIo = io;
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

export interface JourneyRealtimePublisher {
  emitJourneyPublished(
    input: RealtimeEventPayloadMap[typeof REALTIME_EVENTS.JOURNEY_PUBLISHED] & {
      agencyId?: string | null;
      correlationId?: string;
    },
  ): void;
  emitJourneyUpdated(
    input: RealtimeEventPayloadMap[typeof REALTIME_EVENTS.JOURNEY_UPDATED] & {
      driverId: string;
      agencyId?: string | null;
      correlationId?: string;
    },
  ): void;
  emitJourneyCancelled(
    input: RealtimeEventPayloadMap[typeof REALTIME_EVENTS.JOURNEY_CANCELLED] & {
      driverId: string;
      agencyId?: string | null;
      correlationId?: string;
    },
  ): void;
  emitJourneyExpired(
    input: RealtimeEventPayloadMap[typeof REALTIME_EVENTS.JOURNEY_EXPIRED] & {
      driverId: string;
      agencyId?: string | null;
      correlationId?: string;
    },
  ): void;
}

function emitToAuthorizedJourneyRooms<TEvent extends keyof RealtimeEventPayloadMap>(
  event: TEvent,
  payload: RealtimeEventPayloadMap[TEvent],
  targets: { journeyId: string; driverId: string; agencyId?: string | null },
  correlationId?: string,
): void {
  if (!attachedSocketIo) {
    return;
  }

  const envelope = buildEnvelope(event, payload, correlationId);
  const rooms = [
    ROOM_BUILDERS.journey(targets.journeyId),
    ROOM_BUILDERS.driver(targets.driverId),
    ...(targets.agencyId ? [ROOM_BUILDERS.agency(targets.agencyId)] : []),
  ];

  try {
    for (const room of rooms) {
      attachedSocketIo.to(room).emit(event, envelope);
    }
  } catch (error) {
    logger.warn(
      { err: error, event, journeyId: targets.journeyId },
      'Failed emitting Socket.IO journey event',
    );
  }
}

export const journeyRealtimePublisher: JourneyRealtimePublisher = {
  emitJourneyPublished(input) {
    emitToAuthorizedJourneyRooms(
      REALTIME_EVENTS.JOURNEY_PUBLISHED,
      {
        journeyId: input.journeyId,
        driverId: input.driverId,
        providerType: input.providerType,
        departureTime: input.departureTime,
        availableSeats: input.availableSeats,
      },
      { journeyId: input.journeyId, driverId: input.driverId, agencyId: input.agencyId },
      input.correlationId,
    );
  },

  emitJourneyUpdated(input) {
    emitToAuthorizedJourneyRooms(
      REALTIME_EVENTS.JOURNEY_UPDATED,
      {
        journeyId: input.journeyId,
        availableSeats: input.availableSeats,
        status: input.status,
        departureTime: input.departureTime,
      },
      { journeyId: input.journeyId, driverId: input.driverId, agencyId: input.agencyId },
      input.correlationId,
    );
  },

  emitJourneyCancelled(input) {
    emitToAuthorizedJourneyRooms(
      REALTIME_EVENTS.JOURNEY_CANCELLED,
      {
        journeyId: input.journeyId,
        cancelledAt: input.cancelledAt,
      },
      { journeyId: input.journeyId, driverId: input.driverId, agencyId: input.agencyId },
      input.correlationId,
    );
  },

  emitJourneyExpired(input) {
    emitToAuthorizedJourneyRooms(
      REALTIME_EVENTS.JOURNEY_EXPIRED,
      {
        journeyId: input.journeyId,
        expiredAt: input.expiredAt,
      },
      { journeyId: input.journeyId, driverId: input.driverId, agencyId: input.agencyId },
      input.correlationId,
    );
  },
};
