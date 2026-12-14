import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionVerificationResult } from '../../auth/session.service.js';
import { createApp } from '../../app.js';
import { prisma } from '../../config/database.js';
import { AccountStatus, BookingStatus, GlobalRole } from '../../generated/prisma/enums.js';
import { authorizeRoomJoin } from '../../realtime/socket-authorization.js';

const USER_PASSENGER = '11111111-1111-4111-8111-111111111111';
const USER_DRIVER = '22222222-2222-4222-8222-222222222222';
const USER_OUTSIDER = '33333333-3333-4333-8333-333333333333';
const USER_AGENCY_ADMIN = '44444444-4444-4444-8444-444444444444';
const USER_REVIEWER = '55555555-5555-4555-8555-555555555555';
const JOURNEY_ID = '66666666-6666-4666-8666-666666666666';
const BOOKING_ID = '77777777-7777-4777-8777-777777777777';
const CONVERSATION_ID = '88888888-8888-4888-8888-888888888888';
const INCIDENT_ID = '99999999-9999-4999-8999-999999999999';
const TICKET_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function buildSession(userId: string, isPlatformReviewer = false): SessionVerificationResult {
  return {
    user: {
      id: userId,
      email: 'actor@ishaara.test',
      emailVerified: true,
      name: 'Test Actor',
      phoneNumber: '+919876543210',
      phoneNumberVerified: true,
      globalRole: GlobalRole.PASSENGER,
      accountStatus: AccountStatus.ACTIVE,
      isActive: true,
      isPlatformReviewer,
      platformRoles: [],
    },
    session: {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      userId,
      expiresAt: new Date(Date.now() + 3600_000),
      token: 'tok',
    },
  };
}

function buildApp(actorId: string | null, isReviewer = false) {
  return createApp({
    mountBetterAuth: false,
    checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
    checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
    sessionResolver: () => Promise.resolve(actorId ? buildSession(actorId, isReviewer) : null),
  });
}

describe('Phase 5 Authorization, Privacy, Tenant Isolation & Socket.IO Security Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects unauthenticated access across all Phase 5 routes with 401', async () => {
    const app = buildApp(null);

    const responses = await Promise.all([
      request(app).post('/api/v1/tracking/location').send({}),
      request(app).get(`/api/v1/tracking/journeys/${JOURNEY_ID}`),
      request(app).post('/api/v1/conversations').send({}),
      request(app).get(`/api/v1/conversations/${CONVERSATION_ID}/messages`),
      request(app).post('/api/v1/sos').send({}),
      request(app).get('/api/v1/sos/me'),
      request(app).post('/api/v1/ratings').send({}),
      request(app).post('/api/v1/support/tickets').send({}),
      request(app).get('/api/v1/notifications'),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(401);
    }
  });

  it('prevents unauthorized GPS tracking ingestion and tracking IDOR reads', async () => {
    vi.spyOn(prisma.journeyOffer, 'findUnique').mockResolvedValue({
      id: JOURNEY_ID,
      agencyId: null,
      status: 'PUBLISHED',
      driverProfileId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      driverProfile: {
        userId: USER_DRIVER,
        verificationStatus: 'VERIFIED',
        onboardingStatus: 'APPROVED',
        user: { id: USER_DRIVER, accountStatus: AccountStatus.ACTIVE },
      },
      bookings: [],
    } as never);
    vi.spyOn(prisma.booking, 'findFirst').mockResolvedValue(null);

    const outsiderApp = buildApp(USER_OUTSIDER);

    const writeRes = await request(outsiderApp)
      .post('/api/v1/tracking/location')
      .set('Authorization', 'Bearer tok')
      .send({
        journeyId: JOURNEY_ID,
        latitude: 12.9716,
        longitude: 77.5946,
      });
    expect(writeRes.status).toBe(403);
    expect(writeRes.body.error.code).toBe('TRACKING_OWNERSHIP_REQUIRED');

    const readRes = await request(outsiderApp)
      .get(`/api/v1/tracking/journeys/${JOURNEY_ID}`)
      .set('Authorization', 'Bearer tok');
    expect(readRes.status).toBe(403);
    expect(readRes.body.error.code).toBe('TRACKING_ACCESS_DENIED');
  });

  it('prevents conversation IDOR and denies automatic agency-owner access to private chat', async () => {
    vi.spyOn(prisma.conversation, 'findUnique').mockResolvedValue({
      id: CONVERSATION_ID,
      bookingId: BOOKING_ID,
      journeyId: JOURNEY_ID,
      passengerUserId: USER_PASSENGER,
      driverUserId: USER_DRIVER,
      status: 'ACTIVE',
      participants: [
        { userId: USER_PASSENGER, roleLabel: 'PASSENGER' },
        { userId: USER_DRIVER, roleLabel: 'DRIVER' },
      ],
    } as never);

    const agencyAdminApp = buildApp(USER_AGENCY_ADMIN);
    const readRes = await request(agencyAdminApp)
      .get(`/api/v1/conversations/${CONVERSATION_ID}/messages`)
      .set('Authorization', 'Bearer tok');
    expect(readRes.status).toBe(403);
    expect(readRes.body.error.code).toBe('MESSAGING_ACCESS_DENIED');

    const sendRes = await request(agencyAdminApp)
      .post(`/api/v1/conversations/${CONVERSATION_ID}/messages`)
      .set('Authorization', 'Bearer tok')
      .send({ body: 'Hello', idempotencyKey: 'msg-unauthorized-1' });
    expect(sendRes.status).toBe(403);
  });

  it('blocks non-safety users from resolving/closing SOS and isolates internal support notes', async () => {
    const passengerApp = buildApp(USER_PASSENGER, false);

    const resolveSos = await request(passengerApp)
      .post(`/api/v1/sos/${INCIDENT_ID}/resolve`)
      .set('Authorization', 'Bearer tok')
      .send({ resolutionNotes: 'Closing it myself' });
    expect(resolveSos.status).toBe(403);
    expect(resolveSos.body.error.code).toBe('REVIEWER_REQUIRED');

    const addInternalNote = await request(passengerApp)
      .post(`/api/v1/support/tickets/${TICKET_ID}/internal-notes`)
      .set('Authorization', 'Bearer tok')
      .send({ note: 'Sneaky note' });
    expect(addInternalNote.status).toBe(403);
    expect(addInternalNote.body.error.code).toBe('REVIEWER_REQUIRED');

    const resolveSupport = await request(passengerApp)
      .post(`/api/v1/support/tickets/${TICKET_ID}/resolve`)
      .set('Authorization', 'Bearer tok')
      .send({ resolutionSummary: 'Unauthorized resolve' });
    expect(resolveSupport.status).toBe(403);

    // Ticket creator can view own ticket, and internalNotes field is absent for non-staff
    vi.spyOn(prisma.supportTicket, 'findUnique').mockResolvedValue({
      id: TICKET_ID,
      createdByUserId: USER_PASSENGER,
      agencyId: null,
      bookingId: BOOKING_ID,
      paymentTransactionId: null,
      assignedToUserId: null,
      category: 'BOOKING_ISSUE',
      priority: 'MEDIUM',
      status: 'OPEN',
      subject: 'Seat question',
      description: 'Need help',
      messages: [],
      attachments: [],
      booking: null,
      paymentTransaction: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const ticketRes = await request(passengerApp)
      .get(`/api/v1/support/tickets/${TICKET_ID}`)
      .set('Authorization', 'Bearer tok');
    expect(ticketRes.status).toBe(200);
    expect(ticketRes.body.data.internalNotes).toBeUndefined();
  });

  it('rejects ratings before booking completion', async () => {
    vi.spyOn(prisma.booking, 'findUnique').mockResolvedValue({
      id: BOOKING_ID,
      passengerUserId: USER_PASSENGER,
      status: BookingStatus.CONFIRMED,
      agencyId: null,
      journey: {
        id: JOURNEY_ID,
        agencyId: null,
        driverProfile: { userId: USER_DRIVER },
      },
    } as never);

    const app = buildApp(USER_PASSENGER);
    const res = await request(app)
      .post('/api/v1/ratings')
      .set('Authorization', 'Bearer tok')
      .send({ bookingId: BOOKING_ID, score: 5, reviewText: 'Great' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BOOKING_NOT_COMPLETED');
  });

  it('enforces fail-closed Socket.IO room authorization for conversation and sos rooms', async () => {
    const store = {
      isDriverOwner: () => Promise.resolve(false),
      isAgencyMember: () => Promise.resolve(false),
      isConversationParticipant: (uid: string) => Promise.resolve(uid === USER_PASSENGER),
      isSosAuthorized: (user: SessionVerificationResult['user']) =>
        Promise.resolve(user.isPlatformReviewer || user.id === USER_PASSENGER),
    };

    const allowedConv = await authorizeRoomJoin(
      buildSession(USER_PASSENGER).user,
      `conversation:${CONVERSATION_ID}`,
      store,
    );
    expect(allowedConv.allowed).toBe(true);

    const deniedConv = await authorizeRoomJoin(
      buildSession(USER_AGENCY_ADMIN).user,
      `conversation:${CONVERSATION_ID}`,
      store,
    );
    expect(deniedConv.allowed).toBe(false);

    const allowedSos = await authorizeRoomJoin(
      buildSession(USER_REVIEWER, true).user,
      `sos:${INCIDENT_ID}`,
      store,
    );
    expect(allowedSos.allowed).toBe(true);

    const deniedSos = await authorizeRoomJoin(
      buildSession(USER_OUTSIDER, false).user,
      `sos:${INCIDENT_ID}`,
      store,
    );
    expect(deniedSos.allowed).toBe(false);
  });
});
