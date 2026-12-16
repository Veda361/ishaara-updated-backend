import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionResolver } from '../../auth/session.service.js';
import {
  AccountStatus,
  BookingStatus,
  DriverOnboardingStatus,
  GlobalRole,
  JourneyStatus,
  SeatReservationStatus,
  SettlementStatus,
  VerificationStatus,
} from '../../generated/prisma/enums.js';
import { createRequireAuth } from '../../middleware/authentication.js';
import { errorHandler } from '../../middleware/error-handler.js';
import {
  bookingsRepository,
  type BookingDetailRecord,
} from '../../modules/bookings/bookings.repository.js';
import { createBookingsRouter } from '../../modules/bookings/bookings.routes.js';
import { createSettlementsRouter } from '../../modules/settlements/settlements.routes.js';
import { SettlementsService } from '../../modules/settlements/settlements.service.js';
import { buildOpenApiDocument } from '../../shared/contracts/openapi.js';

const DRIVER_USER_ID = '11111111-1111-4111-8111-111111111111';
const PASSENGER_USER_ID = '22222222-2222-4222-8222-222222222222';
const DRIVER_PROFILE_ID = '33333333-3333-4333-8333-333333333333';
const JOURNEY_ID = '44444444-4444-4444-8444-444444444444';
const BOOKING_PENDING_ID = '55555555-5555-4555-8555-555555555555';
const BOOKING_ACCEPTED_ID = '66666666-6666-4666-8666-666666666666';

function makeAuthMiddleware() {
  const resolveSession: SessionResolver = (headers) => {
    const auth = headers.authorization;
    if (!auth) {
      return Promise.resolve(null);
    }
    const userId = auth === 'Bearer driver' ? DRIVER_USER_ID : PASSENGER_USER_ID;
    const role = auth === 'Bearer driver' ? GlobalRole.INDIVIDUAL_DRIVER : GlobalRole.PASSENGER;
    return Promise.resolve({
      user: {
        id: userId,
        email: `${role.toLowerCase()}@ishaara.test`,
        emailVerified: true,
        name: role === GlobalRole.INDIVIDUAL_DRIVER ? 'Vikram Driver' : 'Priya Sharma',
        phoneNumber: '+919876543210',
        phoneNumberVerified: true,
        globalRole: role,
        accountStatus: AccountStatus.ACTIVE,
        isActive: true,
        isPlatformReviewer: false,
      },
      session: {
        id: '77777777-7777-4777-8777-777777777777',
        userId,
        expiresAt: new Date(Date.now() + 3600_000),
        token: 'test-token',
      },
    });
  };
  return createRequireAuth(resolveSession);
}

function makeMockBookingRecord(id: string, status: BookingStatus): BookingDetailRecord {
  const now = new Date('2026-12-15T08:00:00.000Z');
  return {
    id,
    journeyId: JOURNEY_ID,
    passengerUserId: PASSENGER_USER_ID,
    agencyId: null,
    seatsRequested: 2,
    farePerSeatMinor: 45_000,
    subtotalMinor: 90_000,
    platformFeeMinor: 4_500,
    totalAmountMinor: 94_500,
    currency: 'INR',
    pickupLabel: 'Bengaluru Silk Board',
    pickupLatitude: 12.9177,
    pickupLongitude: 77.6238,
    dropoffLabel: 'Mysuru Suburban',
    dropoffLatitude: 12.3052,
    dropoffLongitude: 76.6552,
    status,
    expiresAt: new Date('2026-12-15T08:15:00.000Z'),
    acceptedAt: status === BookingStatus.ACCEPTED ? now : null,
    confirmedAt: null,
    rejectedAt: null,
    rejectionReason: null,
    cancelledAt: null,
    cancelledByRole: null,
    cancelledByUserId: null,
    cancellationReason: null,
    completedAt: null,
    idempotencyKey: `idem-${id}`,
    createdAt: now,
    updatedAt: now,
    passenger: {
      id: PASSENGER_USER_ID,
      name: 'Priya Sharma',
      phoneNumber: '+919811117890',
    },
    seatReservation: {
      id: '88888888-8888-4888-8888-888888888888',
      bookingId: id,
      journeyId: JOURNEY_ID,
      passengerUserId: PASSENGER_USER_ID,
      seatsCount: 2,
      status: SeatReservationStatus.HELD,
      expiresAt: new Date('2026-12-15T08:15:00.000Z'),
      confirmedAt: null,
      releasedAt: null,
      releaseReason: null,
      createdAt: now,
      updatedAt: now,
    },
    journey: {
      id: JOURNEY_ID,
      originLabel: 'Bengaluru',
      destinationLabel: 'Mysuru',
      departureTime: new Date('2026-12-15T10:00:00.000Z'),
      status: JourneyStatus.PUBLISHED,
      driverProfileId: DRIVER_PROFILE_ID,
      agencyId: null,
      agency: null,
      driverProfile: {
        id: DRIVER_PROFILE_ID,
        userId: DRIVER_USER_ID,
        verificationStatus: VerificationStatus.VERIFIED,
        onboardingStatus: DriverOnboardingStatus.APPROVED,
        user: {
          id: DRIVER_USER_ID,
          accountStatus: AccountStatus.ACTIVE,
        },
      },
    },
    statusHistory: [],
    payments: [],
    refunds: [],
  };
}

describe('Phase 7E Stage 2 Backend Contracts & PII Masking Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('masks passenger contact phone on PENDING bookings and reveals only masked digits after acceptance', async () => {
    vi.spyOn(bookingsRepository, 'listByDriverUser').mockResolvedValue({
      items: [
        makeMockBookingRecord(BOOKING_PENDING_ID, BookingStatus.PENDING),
        makeMockBookingRecord(BOOKING_ACCEPTED_ID, BookingStatus.ACCEPTED),
      ],
      total: 2,
    });

    const app = express();
    app.use(express.json());
    app.use('/api/v1/bookings', createBookingsRouter({ authMiddleware: makeAuthMiddleware() }));
    app.use(errorHandler);

    const unauth = await request(app).get('/api/v1/bookings/driver/requests');
    expect(unauth.status).toBe(401);

    const res = await request(app)
      .get('/api/v1/bookings/driver/requests')
      .set('Authorization', 'Bearer driver');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);

    const [pendingItem, acceptedItem] = res.body.data as Array<{
      id: string;
      status: string;
      passenger?: { displayName: string; contactPhoneMasked: string | null; email?: string };
    }>;

    expect(pendingItem?.passenger).toEqual({
      displayName: 'Priya S.',
      contactPhoneMasked: null,
    });
    expect(acceptedItem?.passenger).toEqual({
      displayName: 'Priya S.',
      contactPhoneMasked: '********7890',
    });
    expect(JSON.stringify(res.body)).not.toContain('+919811117890');
    expect(JSON.stringify(res.body)).not.toContain('9811117890');
  });

  it('returns enriched financial summary & ledger transactions from GET /api/v1/settlements/me', async () => {
    const mockSettlementsService = new SettlementsService();
    vi.spyOn(mockSettlementsService, 'getDriverSettlements').mockResolvedValue({
      payableBalanceMinor: '81000',
      currency: 'INR',
      grossEarningsMinor: '94500',
      commissionMinor: '13500',
      netEarningsMinor: '81000',
      pendingSettlementsMinor: '25000',
      completedSettlementsMinor: '56000',
      settlements: [
        {
          id: '99999999-9999-4999-8999-999999999999',
          agencyId: null,
          driverProfileId: DRIVER_PROFILE_ID,
          ledgerAccountId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          periodStart: new Date('2026-12-01T00:00:00.000Z'),
          periodEnd: new Date('2026-12-07T23:59:59.000Z'),
          grossAmountMinor: '94500',
          commissionAmountMinor: '13500',
          netPayoutMinor: '81000',
          currency: 'INR',
          status: SettlementStatus.PENDING,
          settledAt: null,
          createdAt: new Date('2026-12-08T01:00:00.000Z'),
        },
      ],
      transactions: [
        {
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          journalEntryId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          direction: 'CREDIT',
          amountMinorUnits: '81000',
          currency: 'INR',
          referenceType: 'PAYMENT',
          referenceId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          description: 'Payment capture for booking',
          createdAt: new Date('2026-12-08T00:00:00.000Z'),
        },
      ],
    });

    const app = express();
    app.use(express.json());
    app.use(
      '/api/v1/settlements',
      createSettlementsRouter({
        authMiddleware: makeAuthMiddleware(),
        service: mockSettlementsService,
      }),
    );
    app.use(errorHandler);

    const res = await request(app)
      .get('/api/v1/settlements/me?page=1&limit=10')
      .set('Authorization', 'Bearer driver');

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      payableBalanceMinor: '81000',
      grossEarningsMinor: '94500',
      commissionMinor: '13500',
      netEarningsMinor: '81000',
      pendingSettlementsMinor: '25000',
      completedSettlementsMinor: '56000',
      currency: 'INR',
    });
    expect(res.body.data.transactions).toHaveLength(1);
    expect(res.body.data.transactions[0]?.referenceType).toBe('PAYMENT');
  });

  it('documents Stage 2 booking passenger PII and settlement summary updates in OpenAPI', () => {
    const doc = buildOpenApiDocument('http://localhost:3001') as unknown as {
      paths: Record<string, Record<string, { summary?: string; description?: string }>>;
    };
    expect(doc.paths['/settlements/me']?.get?.summary).toContain('gross/commission/net');
    expect(doc.paths['/bookings/driver/requests']?.get?.summary).toContain(
      'privacy-safe passenger summary',
    );
  });
});
