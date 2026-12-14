import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionVerificationResult } from '../../auth/session.service.js';
import { createApp } from '../../app.js';
import {
  AccountStatus,
  ConversationStatus,
  GlobalRole,
  MessageDeliveryStatus,
  RatingDirection,
  RatingModerationStatus,
  SosIncidentStatus,
  SosIncidentType,
  SupportTicketCategory,
  SupportTicketPriority,
  SupportTicketStatus,
  TrackingSessionStatus,
} from '../../generated/prisma/enums.js';
import { messagingService } from '../../modules/messaging/messaging.service.js';
import { notificationsService } from '../../modules/notifications/notifications.service.js';
import { ratingsService } from '../../modules/ratings/ratings.service.js';
import { sosService } from '../../modules/sos/sos.service.js';
import { supportService } from '../../modules/support/support.service.js';
import { trackingService } from '../../modules/tracking/tracking.service.js';

const PASSENGER_ID = '11111111-1111-4111-8111-111111111111';
const DRIVER_ID = '22222222-2222-4222-8222-222222222222';
const STAFF_ID = '33333333-3333-4333-8333-333333333333';
const JOURNEY_ID = '44444444-4444-4444-8444-444444444444';
const BOOKING_ID = '55555555-5555-4555-8555-555555555555';
const CONV_ID = '66666666-6666-4666-8666-666666666666';
const MSG_ID = '77777777-7777-4777-8777-777777777777';
const SOS_ID = '88888888-8888-4888-8888-888888888888';
const TICKET_ID = '99999999-9999-4999-8999-999999999999';

function makeApp(actorId: string, isPlatformReviewer = false) {
  const session: SessionVerificationResult = {
    user: {
      id: actorId,
      email: 'actor@ishaara.test',
      emailVerified: true,
      name: 'Test User',
      phoneNumber: '+919876543210',
      phoneNumberVerified: true,
      globalRole: GlobalRole.PASSENGER,
      accountStatus: AccountStatus.ACTIVE,
      isActive: true,
      isPlatformReviewer,
      platformRoles: [],
    },
    session: {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      userId: actorId,
      expiresAt: new Date(Date.now() + 3600_000),
      token: 'tok',
    },
  };

  return createApp({
    mountBetterAuth: false,
    checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
    checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
    sessionResolver: () => Promise.resolve(session),
  });
}

describe('Phase 5 HTTP Workflows & Contracts Integration Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ingests location, updates lifecycle, and retrieves tracking state + history over HTTP', async () => {
    const now = new Date().toISOString();
    const stateDto = {
      sessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      journeyId: JOURNEY_ID,
      status: TrackingSessionStatus.LOCATION_UPDATED,
      startedAt: now,
      arrivedAt: null,
      completedAt: null,
      stoppedAt: null,
      expiresAt: now,
      latestLocation: {
        journeyId: JOURNEY_ID,
        driverProfileId: DRIVER_ID,
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 12,
        speedKmh: 45,
        heading: 180,
        recordedAt: now,
        updatedAt: now,
        approximateEta: {
          remainingDistanceMeters: 12000,
          estimatedDurationSeconds: 900,
          estimatedArrivalAt: now,
          isApproximate: true as const,
          providerName: 'mock-dev',
        },
      },
    };

    vi.spyOn(trackingService, 'ingestLocation').mockResolvedValueOnce(stateDto);
    vi.spyOn(trackingService, 'getJourneyTrackingState').mockResolvedValueOnce(stateDto);
    vi.spyOn(trackingService, 'getJourneyLocationHistory').mockResolvedValueOnce([
      {
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 12,
        speedKmh: 45,
        heading: 180,
        recordedAt: now,
      },
    ]);

    const driverApp = makeApp(DRIVER_ID);
    const ingestRes = await request(driverApp)
      .post('/api/v1/tracking/location')
      .set('Authorization', 'Bearer tok')
      .send({
        journeyId: JOURNEY_ID,
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 12,
        speedKmh: 45,
        heading: 180,
      });
    expect(ingestRes.status).toBe(200);
    expect(ingestRes.body.data.latestLocation.approximateEta.isApproximate).toBe(true);

    const passengerApp = makeApp(PASSENGER_ID);
    const liveRes = await request(passengerApp)
      .get(`/api/v1/tracking/journeys/${JOURNEY_ID}`)
      .set('Authorization', 'Bearer tok');
    expect(liveRes.status).toBe(200);
    expect(liveRes.body.data.status).toBe(TrackingSessionStatus.LOCATION_UPDATED);

    const historyRes = await request(passengerApp)
      .get(`/api/v1/tracking/journeys/${JOURNEY_ID}/history`)
      .set('Authorization', 'Bearer tok');
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.data).toHaveLength(1);
  });

  it('handles conversation creation, idempotent messaging, and read receipts', async () => {
    const now = new Date().toISOString();
    vi.spyOn(messagingService, 'createOrGetConversation').mockResolvedValueOnce({
      id: CONV_ID,
      bookingId: BOOKING_ID,
      journeyId: JOURNEY_ID,
      passengerUserId: PASSENGER_ID,
      driverUserId: DRIVER_ID,
      status: ConversationStatus.ACTIVE,
      lastMessageAt: null,
      createdAt: now,
      updatedAt: now,
    });
    vi.spyOn(messagingService, 'sendMessage').mockResolvedValueOnce({
      message: {
        id: MSG_ID,
        conversationId: CONV_ID,
        senderUserId: PASSENGER_ID,
        sanitizedBody: 'Waiting at Main Gate',
        deliveryStatus: MessageDeliveryStatus.SENT,
        deliveredAt: null,
        readAt: null,
        createdAt: now,
      },
      idempotentReplay: false,
    });
    vi.spyOn(messagingService, 'markConversationRead').mockResolvedValueOnce({
      updatedCount: 1,
      readAt: now,
    });

    const app = makeApp(PASSENGER_ID);
    const convRes = await request(app)
      .post('/api/v1/conversations')
      .set('Authorization', 'Bearer tok')
      .send({ bookingId: BOOKING_ID });
    expect(convRes.status).toBe(201);

    const msgRes = await request(app)
      .post(`/api/v1/conversations/${CONV_ID}/messages`)
      .set('Authorization', 'Bearer tok')
      .send({ body: 'Waiting at Main Gate', idempotencyKey: 'msg-http-1234' });
    expect(msgRes.status).toBe(201);
    expect(msgRes.body.data.sanitizedBody).toBe('Waiting at Main Gate');

    const readRes = await request(app)
      .post(`/api/v1/conversations/${CONV_ID}/read`)
      .set('Authorization', 'Bearer tok');
    expect(readRes.status).toBe(200);
    expect(readRes.body.data.updatedCount).toBe(1);
  });

  it('handles SOS triggering without location, safety resolve, rating creation, support tickets & notification preferences', async () => {
    const now = new Date();
    vi.spyOn(sosService, 'triggerSos').mockResolvedValueOnce({
      incident: {
        id: SOS_ID,
        triggeredByUserId: PASSENGER_ID,
        bookingId: BOOKING_ID,
        journeyId: JOURNEY_ID,
        agencyId: null,
        incidentType: SosIncidentType.MEDICAL,
        status: SosIncidentStatus.OPEN,
        latitude: null,
        longitude: null,
        accuracyMeters: null,
        description: 'Need medical help',
        acknowledgedByUserId: null,
        acknowledgedAt: null,
        escalatedAt: null,
        escalationCount: 0,
        assignedToUserId: null,
        resolvedByUserId: null,
        resolvedAt: null,
        closedAt: null,
        resolutionNotes: null,
        emergencyContactsNotified: null,
        idempotencyKey: 'sos-http-1234',
        createdAt: now,
        updatedAt: now,
        history: [],
      },
      idempotentReplay: false,
    });

    vi.spyOn(sosService, 'resolveIncident').mockResolvedValueOnce({
      id: SOS_ID,
      triggeredByUserId: PASSENGER_ID,
      bookingId: BOOKING_ID,
      journeyId: JOURNEY_ID,
      agencyId: null,
      incidentType: SosIncidentType.MEDICAL,
      status: SosIncidentStatus.RESOLVED,
      latitude: null,
      longitude: null,
      accuracyMeters: null,
      description: 'Need medical help',
      acknowledgedByUserId: STAFF_ID,
      acknowledgedAt: now,
      escalatedAt: null,
      escalationCount: 0,
      assignedToUserId: null,
      resolvedByUserId: STAFF_ID,
      resolvedAt: now,
      closedAt: null,
      resolutionNotes: 'Passenger assisted cleanly',
      emergencyContactsNotified: null,
      idempotencyKey: 'sos-http-1234',
      createdAt: now,
      updatedAt: now,
      history: [],
    });

    vi.spyOn(ratingsService, 'createRating').mockResolvedValueOnce({
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      bookingId: BOOKING_ID,
      journeyId: JOURNEY_ID,
      raterUserId: PASSENGER_ID,
      rateeUserId: DRIVER_ID,
      direction: RatingDirection.PASSENGER_TO_DRIVER,
      score: 5,
      reviewText: 'Smooth trip',
      moderationStatus: RatingModerationStatus.PUBLISHED,
      reportedByUserId: null,
      reportedReason: null,
      reportedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    vi.spyOn(supportService, 'createTicket').mockResolvedValueOnce({
      id: TICKET_ID,
      createdByUserId: PASSENGER_ID,
      agencyId: null,
      bookingId: BOOKING_ID,
      paymentTransactionId: null,
      assignedToUserId: null,
      category: SupportTicketCategory.BOOKING_ISSUE,
      priority: SupportTicketPriority.HIGH,
      status: SupportTicketStatus.OPEN,
      subject: 'Invoice clarification',
      description: 'Please confirm GST breakdown',
      resolutionSummary: null,
      resolvedAt: null,
      closedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    vi.spyOn(notificationsService, 'updatePreferences').mockResolvedValueOnce({
      id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      userId: PASSENGER_ID,
      journeyUpdates: true,
      messagesEnabled: true,
      supportUpdates: true,
      ratingReminders: false,
      marketingEnabled: false,
      emailEnabled: true,
      smsEnabled: false,
      pushEnabled: true,
      emergencyContacts: [],
      createdAt: now,
      updatedAt: now,
    });

    const passengerApp = makeApp(PASSENGER_ID);
    const sosRes = await request(passengerApp)
      .post('/api/v1/sos')
      .set('Authorization', 'Bearer tok')
      .send({
        bookingId: BOOKING_ID,
        incidentType: SosIncidentType.MEDICAL,
        description: 'Need medical help',
        idempotencyKey: 'sos-http-1234',
      });
    expect(sosRes.status).toBe(201);
    expect(sosRes.body.data.latitude).toBeNull();

    const staffApp = makeApp(STAFF_ID, true);
    const resolveRes = await request(staffApp)
      .post(`/api/v1/sos/${SOS_ID}/resolve`)
      .set('Authorization', 'Bearer tok')
      .send({ resolutionNotes: 'Passenger assisted cleanly' });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.data.status).toBe(SosIncidentStatus.RESOLVED);

    const ratingRes = await request(passengerApp)
      .post('/api/v1/ratings')
      .set('Authorization', 'Bearer tok')
      .send({ bookingId: BOOKING_ID, score: 5, reviewText: 'Smooth trip' });
    expect(ratingRes.status).toBe(201);

    const ticketRes = await request(passengerApp)
      .post('/api/v1/support/tickets')
      .set('Authorization', 'Bearer tok')
      .send({
        bookingId: BOOKING_ID,
        category: SupportTicketCategory.BOOKING_ISSUE,
        priority: SupportTicketPriority.HIGH,
        subject: 'Invoice clarification',
        description: 'Please confirm GST breakdown',
      });
    expect(ticketRes.status).toBe(201);

    const prefRes = await request(passengerApp)
      .put('/api/v1/notifications/preferences')
      .set('Authorization', 'Bearer tok')
      .send({ ratingReminders: false });
    expect(prefRes.status).toBe(200);
    expect(prefRes.body.data.ratingReminders).toBe(false);
  });
});
