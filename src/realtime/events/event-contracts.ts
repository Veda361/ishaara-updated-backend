export const REALTIME_EVENTS = {
  JOURNEY_PUBLISHED: 'journey.published.v1',
  JOURNEY_UPDATED: 'journey.updated.v1',
  JOURNEY_CANCELLED: 'journey.cancelled.v1',
  JOURNEY_EXPIRED: 'journey.expired.v1',
  BOOKING_REQUESTED: 'booking.requested.v1',
  BOOKING_ACCEPTED: 'booking.accepted.v1',
  BOOKING_CONFIRMED: 'booking.confirmed.v1',
  BOOKING_CANCELLED: 'booking.cancelled.v1',
  DRIVER_LOCATION_UPDATED: 'driver.location.updated.v1',
  JOURNEY_STARTED: 'journey.started.v1',
  JOURNEY_COMPLETED: 'journey.completed.v1',
  PAYMENT_SUCCEEDED: 'payment.succeeded.v1',
  SOS_ACTIVATED: 'sos.activated.v1',
} as const;

export type RealtimeEventName = (typeof REALTIME_EVENTS)[keyof typeof REALTIME_EVENTS];

export interface RealtimeEventEnvelope<TPayload> {
  eventId: string;
  event: RealtimeEventName;
  occurredAt: string;
  correlationId?: string;
  payload: TPayload;
}

export interface RealtimeEventPayloadMap {
  [REALTIME_EVENTS.JOURNEY_PUBLISHED]: {
    journeyId: string;
    driverId: string;
    providerType: 'INDIVIDUAL' | 'AGENCY';
    departureTime: string;
    availableSeats: number;
  };
  [REALTIME_EVENTS.JOURNEY_UPDATED]: {
    journeyId: string;
    availableSeats: number;
    status: string;
    departureTime: string;
  };
  [REALTIME_EVENTS.JOURNEY_CANCELLED]: {
    journeyId: string;
    cancelledAt: string;
  };
  [REALTIME_EVENTS.JOURNEY_EXPIRED]: {
    journeyId: string;
    expiredAt: string;
  };
  [REALTIME_EVENTS.BOOKING_REQUESTED]: {
    bookingId: string;
    journeyId: string;
    passengerId: string;
  };
  [REALTIME_EVENTS.BOOKING_ACCEPTED]: { bookingId: string; journeyId: string; driverId: string };
  [REALTIME_EVENTS.BOOKING_CONFIRMED]: {
    bookingId: string;
    journeyId: string;
    seatsReserved: number;
  };
  [REALTIME_EVENTS.BOOKING_CANCELLED]: { bookingId: string; cancelledBy: string; reason?: string };
  [REALTIME_EVENTS.DRIVER_LOCATION_UPDATED]: {
    driverId: string;
    journeyId: string;
    latitude: number;
    longitude: number;
    heading?: number;
    speedKmh?: number;
  };
  [REALTIME_EVENTS.JOURNEY_STARTED]: { journeyId: string; startedAt: string };
  [REALTIME_EVENTS.JOURNEY_COMPLETED]: { journeyId: string; completedAt: string };
  [REALTIME_EVENTS.PAYMENT_SUCCEEDED]: {
    paymentId: string;
    bookingId: string;
    amountMinorUnits: number;
  };
  [REALTIME_EVENTS.SOS_ACTIVATED]: {
    incidentId: string;
    triggeredByUserId: string;
    journeyId?: string;
    agencyId?: string;
    latitude: number;
    longitude: number;
  };
}
