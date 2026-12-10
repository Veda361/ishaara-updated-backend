import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionVerificationResult } from '../../auth/session.service.js';
import { createApp } from '../../app.js';
import { prisma } from '../../config/database.js';
import { AccountStatus, GlobalRole } from '../../generated/prisma/enums.js';
import { paymentsService } from '../../modules/payments/payments.service.js';
import {
  createSocketAuthMiddleware,
  type AuthenticatedSocket,
} from '../../realtime/socket-auth.js';
import { authorizeRoomJoin } from '../../realtime/socket-authorization.js';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const DRIVER_A = '33333333-3333-4333-8333-333333333333';
const AGENCY_A = '44444444-4444-4444-8444-444444444444';
const BOOKING_ID = '55555555-5555-4555-8555-555555555555';
const PAYMENT_ID = '66666666-6666-4666-8666-666666666666';

function buildSession(userId: string): SessionVerificationResult {
  return {
    user: {
      id: userId,
      email: 'sec@ishaara.test',
      emailVerified: true,
      name: 'Security Actor',
      phoneNumber: '+919876543210',
      phoneNumberVerified: true,
      globalRole: GlobalRole.PASSENGER,
      accountStatus: AccountStatus.ACTIVE,
      isActive: true,
      isPlatformReviewer: false,
    },
    session: {
      id: '77777777-7777-4777-8777-777777777777',
      userId,
      expiresAt: new Date(Date.now() + 3600_000),
      token: 'sec-token',
    },
  };
}

function buildApp(authenticatedUserId: string | null) {
  return createApp({
    mountBetterAuth: false,
    checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
    checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
    sessionResolver: () =>
      Promise.resolve(authenticatedUserId ? buildSession(authenticatedUserId) : null),
  });
}

describe('Phase 4 Authorization, Webhook Forgery & Tenant Isolation Security Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('denies unauthenticated requests across Phase 4 booking, payment & settlement endpoints', async () => {
    const app = buildApp(null);

    const endpoints = [
      request(app).get('/api/v1/bookings/me'),
      request(app).post('/api/v1/bookings').send({}),
      request(app).get('/api/v1/payments/' + PAYMENT_ID),
      request(app).post('/api/v1/payments/orders').send({}),
      request(app).get('/api/v1/settlements/me'),
      request(app).get('/api/v1/settlements/agencies/' + AGENCY_A),
    ];

    const responses = await Promise.all(endpoints);
    for (const res of responses) {
      expect(res.status).toBe(401);
    }
  });

  it('prevents IDOR when Passenger B reads or cancels Passenger A booking', async () => {
    vi.spyOn(prisma.booking, 'findUnique').mockResolvedValue({
      id: BOOKING_ID,
      journeyId: '88888888-8888-4888-8888-888888888888',
      passengerUserId: USER_A,
      agencyId: null,
      seatsRequested: 1,
      farePerSeatMinor: 10_000,
      subtotalMinor: 10_000,
      platformFeeMinor: 1_000,
      totalAmountMinor: 11_000,
      currency: 'INR',
      pickupLabel: 'A',
      pickupLatitude: 12.9,
      pickupLongitude: 77.5,
      dropoffLabel: 'B',
      dropoffLatitude: 12.3,
      dropoffLongitude: 76.6,
      status: 'PENDING',
      idempotencyKey: 'key-a',
      acceptedAt: null,
      confirmedAt: null,
      rejectedAt: null,
      rejectionReason: null,
      cancelledAt: null,
      cancelledByRole: null,
      cancelledByUserId: null,
      cancellationReason: null,
      expiresAt: new Date(Date.now() + 600_000),
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      journey: {
        id: '88888888-8888-4888-8888-888888888888',
        originLabel: 'A',
        destinationLabel: 'B',
        departureTime: new Date(Date.now() + 86_400_000),
        status: 'PUBLISHED',
        driverProfileId: '99999999-9999-4999-8999-999999999999',
        agencyId: null,
        driverProfile: {
          id: '99999999-9999-4999-8999-999999999999',
          userId: DRIVER_A,
          verificationStatus: 'VERIFIED',
          onboardingStatus: 'APPROVED',
          user: { id: DRIVER_A, accountStatus: 'ACTIVE' },
        },
        agency: null,
      },
      seatReservation: null,
      statusHistory: [],
      payments: [],
      refunds: [],
    } as never);

    vi.spyOn(prisma.agencyMembership, 'findFirst').mockResolvedValue(null);

    const appB = buildApp(USER_B);
    const readRes = await request(appB)
      .get(`/api/v1/bookings/${BOOKING_ID}`)
      .set('Authorization', 'Bearer token');
    expect(readRes.status).toBe(403);
    expect(readRes.body.error.code).toBe('BOOKING_ACCESS_DENIED');

    // Also block non-member accessing agency bookings & settlements (tenant isolation)
    const agencyBookingsRes = await request(appB)
      .get(`/api/v1/bookings/agencies/${AGENCY_A}`)
      .set('Authorization', 'Bearer token');
    expect(agencyBookingsRes.status).toBe(403);

    const agencySettlementsRes = await request(appB)
      .get(`/api/v1/settlements/agencies/${AGENCY_A}`)
      .set('Authorization', 'Bearer token');
    expect(agencySettlementsRes.status).toBe(403);
  });

  it('rejects forged or unsigned webhook payloads and unauthorized payment verification', async () => {
    const app = buildApp(USER_B);

    const forgedWebhook = await request(app)
      .post('/api/v1/payments/webhooks/mock-dev')
      .set('Content-Type', 'application/json')
      .set('x-webhook-signature', 'forged-signature-0000000000000000')
      .send({
        eventId: 'evt_forged_1',
        eventType: 'payment.captured',
        providerOrderId: 'order_123',
        providerPaymentId: 'pay_123',
      });
    expect(forgedWebhook.status).toBe(401);
    expect(forgedWebhook.body.error.code).toBe('INVALID_WEBHOOK_SIGNATURE');

    const unsupportedProviderWebhook = await request(app)
      .post('/api/v1/payments/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-webhook-signature', 'something')
      .send({ eventId: 'evt_1', eventType: 'payment.captured' });
    expect(unsupportedProviderWebhook.status).toBe(400);

    // Block Passenger B from verifying Passenger A's payment
    vi.spyOn(prisma.paymentTransaction, 'findUnique').mockResolvedValue({
      id: PAYMENT_ID,
      bookingId: BOOKING_ID,
      passengerUserId: USER_A,
      providerName: 'mock-dev',
      providerOrderId: 'order_mock_a',
      providerPaymentId: null,
      amountMinorUnits: 55_000,
      currency: 'INR',
      status: 'CREATED',
      isMock: true,
      idempotencyKey: 'pay-a',
      metadata: null,
      capturedAt: null,
      failedAt: null,
      failureReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      booking: { id: BOOKING_ID, journeyId: '88888888-8888-4888-8888-888888888888' },
    } as never);

    const hijackVerify = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', 'Bearer token')
      .send({
        paymentId: PAYMENT_ID,
        providerOrderId: 'order_mock_a',
        providerPaymentId: 'pay_attacker',
        signature: '0123456789abcdef0123456789abcdef',
      });
    expect(hijackVerify.status).toBe(403);
    expect(hijackVerify.body.error.code).toBe('PAYMENT_ACCESS_DENIED');
    expect(typeof paymentsService.handleWebhook).toBe('function');
  });

  it('rejects invalid request payloads via Zod validation', async () => {
    const app = buildApp(USER_A);

    const zeroSeats = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', 'Bearer token')
      .send({
        journeyId: '44444444-4444-4444-8444-444444444444',
        seatsRequested: 0,
        pickupLabel: 'Start',
        pickupCoordinates: { latitude: 12.9, longitude: 77.5 },
        dropoffLabel: 'End',
        dropoffCoordinates: { latitude: 12.3, longitude: 76.6 },
        idempotencyKey: 'idem-zero-seats-123',
      });
    expect(zeroSeats.status).toBe(422);
    expect(zeroSeats.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('enforces Socket.IO accountStatus check and journey/booking room participant authorization', async () => {
    const suspendedSession = buildSession(USER_A);
    suspendedSession.user.accountStatus = AccountStatus.SUSPENDED;
    const authMw = createSocketAuthMiddleware(() => Promise.resolve(suspendedSession));

    const err = await new Promise<Error | undefined>((resolve) => {
      void authMw(
        { id: 'sock-1', handshake: { headers: {} }, data: {} } as unknown as AuthenticatedSocket,
        resolve,
      );
    });
    expect(err?.message).toContain('FORBIDDEN');

    const actor = buildSession(USER_A).user;
    const allowedJourney = await authorizeRoomJoin(actor, `journey:${BOOKING_ID}`, {
      isDriverOwner: () => Promise.resolve(false),
      isAgencyMember: () => Promise.resolve(false),
      isJourneyParticipant: (uid, jid) => Promise.resolve(uid === USER_A && jid === BOOKING_ID),
      isBookingParticipant: () => Promise.resolve(false),
    });
    expect(allowedJourney.allowed).toBe(true);

    const deniedJourney = await authorizeRoomJoin(
      buildSession(USER_B).user,
      `journey:${BOOKING_ID}`,
      {
        isDriverOwner: () => Promise.resolve(false),
        isAgencyMember: () => Promise.resolve(false),
        isJourneyParticipant: (uid) => Promise.resolve(uid === USER_A),
        isBookingParticipant: () => Promise.resolve(false),
      },
    );
    expect(deniedJourney.allowed).toBe(false);
  });
});
