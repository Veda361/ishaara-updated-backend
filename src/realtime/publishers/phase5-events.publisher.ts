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

let phase5SocketIo: SocketIOServer | null = null;

export function attachPhase5SocketIoEmitter(io: SocketIOServer | null): void {
  phase5SocketIo = io;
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
  if (!phase5SocketIo) {
    return;
  }

  const envelope = buildEnvelope(event, payload, correlationId);
  try {
    for (const room of new Set(rooms)) {
      phase5SocketIo.to(room).emit(event, envelope);
    }
  } catch (error) {
    logger.warn({ err: error, event, rooms }, 'Failed emitting Phase 5 Socket.IO event');
  }
}

export const phase5RealtimePublisher = {
  emitDriverLocationUpdated(input: {
    driverId: string;
    journeyId: string;
    agencyId?: string | null;
    latitude: number;
    longitude: number;
    accuracyMeters?: number;
    heading?: number;
    speedKmh?: number;
    recordedAt: string;
    approximateEta?: {
      remainingDistanceMeters: number;
      estimatedDurationSeconds: number;
      estimatedArrivalAt: string;
      isApproximate: true;
      providerName: string;
    };
    correlationId?: string;
  }): void {
    emitToRooms(
      REALTIME_EVENTS.DRIVER_LOCATION_UPDATED,
      {
        driverId: input.driverId,
        journeyId: input.journeyId,
        latitude: input.latitude,
        longitude: input.longitude,
        ...(input.accuracyMeters !== undefined ? { accuracyMeters: input.accuracyMeters } : {}),
        ...(input.heading !== undefined ? { heading: input.heading } : {}),
        ...(input.speedKmh !== undefined ? { speedKmh: input.speedKmh } : {}),
        recordedAt: input.recordedAt,
        ...(input.approximateEta ? { approximateEta: input.approximateEta } : {}),
      },
      [
        ROOM_BUILDERS.journey(input.journeyId),
        ROOM_BUILDERS.driver(input.driverId),
        ...(input.agencyId ? [ROOM_BUILDERS.agency(input.agencyId)] : []),
      ],
      input.correlationId,
    );
  },

  emitJourneyTrackingLifecycle(input: {
    event:
      | typeof REALTIME_EVENTS.JOURNEY_TRACKING_STARTED
      | typeof REALTIME_EVENTS.JOURNEY_STARTED
      | typeof REALTIME_EVENTS.JOURNEY_ARRIVED
      | typeof REALTIME_EVENTS.JOURNEY_COMPLETED
      | typeof REALTIME_EVENTS.JOURNEY_TRACKING_STOPPED;
    journeyId: string;
    driverId: string;
    agencyId?: string | null;
    timestamp: string;
    correlationId?: string;
  }): void {
    const rooms = [
      ROOM_BUILDERS.journey(input.journeyId),
      ROOM_BUILDERS.driver(input.driverId),
      ...(input.agencyId ? [ROOM_BUILDERS.agency(input.agencyId)] : []),
    ];

    switch (input.event) {
      case REALTIME_EVENTS.JOURNEY_TRACKING_STARTED:
        emitToRooms(
          input.event,
          { journeyId: input.journeyId, driverId: input.driverId, startedAt: input.timestamp },
          rooms,
          input.correlationId,
        );
        break;
      case REALTIME_EVENTS.JOURNEY_STARTED:
        emitToRooms(
          input.event,
          { journeyId: input.journeyId, driverId: input.driverId, startedAt: input.timestamp },
          rooms,
          input.correlationId,
        );
        break;
      case REALTIME_EVENTS.JOURNEY_ARRIVED:
        emitToRooms(
          input.event,
          { journeyId: input.journeyId, driverId: input.driverId, arrivedAt: input.timestamp },
          rooms,
          input.correlationId,
        );
        break;
      case REALTIME_EVENTS.JOURNEY_COMPLETED:
        emitToRooms(
          input.event,
          { journeyId: input.journeyId, driverId: input.driverId, completedAt: input.timestamp },
          rooms,
          input.correlationId,
        );
        break;
      case REALTIME_EVENTS.JOURNEY_TRACKING_STOPPED:
        emitToRooms(
          input.event,
          { journeyId: input.journeyId, driverId: input.driverId, stoppedAt: input.timestamp },
          rooms,
          input.correlationId,
        );
        break;
    }
  },

  emitMessageCreated(input: {
    conversationId: string;
    bookingId: string;
    messageId: string;
    senderUserId: string;
    recipientUserId: string;
    sanitizedBody: string;
    createdAt: string;
    correlationId?: string;
  }): void {
    emitToRooms(
      REALTIME_EVENTS.MESSAGE_CREATED,
      {
        conversationId: input.conversationId,
        messageId: input.messageId,
        senderUserId: input.senderUserId,
        sanitizedBody: input.sanitizedBody,
        createdAt: input.createdAt,
      },
      [ROOM_BUILDERS.conversation(input.conversationId), ROOM_BUILDERS.user(input.recipientUserId)],
      input.correlationId,
    );

    emitToRooms(
      REALTIME_EVENTS.CONVERSATION_UPDATED,
      {
        conversationId: input.conversationId,
        bookingId: input.bookingId,
        lastMessageAt: input.createdAt,
      },
      [
        ROOM_BUILDERS.conversation(input.conversationId),
        ROOM_BUILDERS.user(input.senderUserId),
        ROOM_BUILDERS.user(input.recipientUserId),
      ],
      input.correlationId,
    );
  },

  emitMessageDelivered(input: {
    conversationId: string;
    messageId: string;
    senderUserId: string;
    deliveredAt: string;
    correlationId?: string;
  }): void {
    emitToRooms(
      REALTIME_EVENTS.MESSAGE_DELIVERED,
      {
        conversationId: input.conversationId,
        messageId: input.messageId,
        deliveredAt: input.deliveredAt,
      },
      [ROOM_BUILDERS.conversation(input.conversationId), ROOM_BUILDERS.user(input.senderUserId)],
      input.correlationId,
    );
  },

  emitMessageRead(input: {
    conversationId: string;
    readerUserId: string;
    otherUserId: string;
    readAt: string;
    updatedCount: number;
    correlationId?: string;
  }): void {
    emitToRooms(
      REALTIME_EVENTS.MESSAGE_READ,
      {
        conversationId: input.conversationId,
        readerUserId: input.readerUserId,
        readAt: input.readAt,
        updatedCount: input.updatedCount,
      },
      [ROOM_BUILDERS.conversation(input.conversationId), ROOM_BUILDERS.user(input.otherUserId)],
      input.correlationId,
    );
  },

  emitSosActivated(input: {
    incidentId: string;
    triggeredByUserId: string;
    bookingId?: string | null;
    journeyId?: string | null;
    agencyId?: string | null;
    incidentType: string;
    latitude?: number | null;
    longitude?: number | null;
    correlationId?: string;
  }): void {
    emitToRooms(
      REALTIME_EVENTS.SOS_ACTIVATED,
      {
        incidentId: input.incidentId,
        triggeredByUserId: input.triggeredByUserId,
        ...(input.bookingId ? { bookingId: input.bookingId } : {}),
        ...(input.journeyId ? { journeyId: input.journeyId } : {}),
        ...(input.agencyId ? { agencyId: input.agencyId } : {}),
        incidentType: input.incidentType,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
      },
      [
        ROOM_BUILDERS.sos(input.incidentId),
        ROOM_BUILDERS.user(input.triggeredByUserId),
        ...(input.agencyId ? [ROOM_BUILDERS.agency(input.agencyId)] : []),
      ],
      input.correlationId,
    );
  },

  emitSosStatusUpdated(input: {
    incidentId: string;
    triggeredByUserId: string;
    agencyId?: string | null;
    fromStatus: string;
    toStatus: string;
    updatedAt: string;
    correlationId?: string;
  }): void {
    emitToRooms(
      REALTIME_EVENTS.SOS_STATUS_UPDATED,
      {
        incidentId: input.incidentId,
        fromStatus: input.fromStatus,
        toStatus: input.toStatus,
        updatedAt: input.updatedAt,
      },
      [
        ROOM_BUILDERS.sos(input.incidentId),
        ROOM_BUILDERS.user(input.triggeredByUserId),
        ...(input.agencyId ? [ROOM_BUILDERS.agency(input.agencyId)] : []),
      ],
      input.correlationId,
    );
  },
};
