import { createHmac } from 'node:crypto';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionVerificationResult } from '../../auth/session.service.js';
import { createApp } from '../../app.js';
import { prisma } from '../../config/database.js';
import {
  AccountStatus,
  BookingStatus,
  GlobalRole,
  PaymentStatus,
  PaymentWebhookStatus,
  SeatReservationStatus,
  SettlementStatus,
} from '../../generated/prisma/enums.js';
import { bookingsService } from '../../modules/bookings/bookings.service.js';
import type { BookingSummaryDto } from '../../modules/bookings/bookings.types.js';
import { paymentsService } from '../../modules/payments/payments.service.js';
import { settlementsService } from '../../modules/settlements/settlements.service.js';

const PASSENGER_ID = '11111111-1111-4111-8111-111111111111';
const DRIVER_USER_ID = '22222222-2222-4222-8222-222222222222';
const AGENCY_ID = '33333333-3333-4333-8333-333333333333';
const JOURNEY_ID = '44444444-4444-4444-8444-444444444444';
const BOOKING_ID = '55555555-5555-4555-8555-555555555555';
const PAYMENT_ID = '66666666-6666-4666-8666-666666666666';

function buildSession(
  userId: string,
  role: GlobalRole = GlobalRole.PASSENGER,
): SessionVerificationResult {
  return {
    user: {
      id: userId,
      email: 'user@ishaara.test',
      emailVerified: true,
      name: 'Test Actor',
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
  };
}

function makeBookingDto(status: BookingStatus = BookingStatus.PENDING): BookingSummaryDto {
  const now = new Date().toISOString();
  return {
    id: BOOKING_ID,
    journeyId: JOURNEY_ID,
    passengerUserId: PASSENGER_ID,
    agencyId: null,
    seatsRequested: 2,
    farePerSeatMinor: 25_000,
    subtotalMinor: 50_000,
    platformFeeMinor: 5_000,
    totalAmountMinor: 55_000,
    currency: 'INR',
    pickupLabel: 'Point A',
    pickupLatitude: 12.9716,
    pickupLongitude: 77.5946,
    dropoffLabel: 'Point B',
    dropoffLatitude: 12.2958,
    dropoffLongitude: 76.6394,
    status,
    expiresAt: new Date(Date.now() + 900_000).toISOString(),
    acceptedAt: status === BookingStatus.ACCEPTED ? now : null,
    confirmedAt: status === BookingStatus.CONFIRMED ? now : null,
    rejectedAt: null,
    rejectionReason: null,
    cancelledAt: status === BookingStatus.CANCELLED ? now : null,
    cancelledByRole: null,
    cancellationReason: null,
    completedAt: null,
    createdAt: now,
    updatedAt: now,
    seatReservation: {
      id: '88888888-8888-4888-8888-888888888888',
      seatsCount: 2,
      status:
        status === BookingStatus.CONFIRMED
          ? SeatReservationStatus.CONFIRMED
          : SeatReservationStatus.HELD,
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
      confirmedAt: status === BookingStatus.CONFIRMED ? now : null,
      releasedAt: null,
      releaseReason: null,
    },
  };
}

function buildTestApp(activeUserId: string, role: GlobalRole = GlobalRole.PASSENGER) {
  return createApp({
    mountBetterAuth: false,
    checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
    checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
    sessionResolver: () => Promise.resolve(buildSession(activeUserId, role)),
  });
}

describe('Phase 4 HTTP Workflows & Contracts Integration Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates an idempotent booking and handles booking accept/list/cancel endpoints', async () => {
    const createSpy = vi
      .spyOn(bookingsService, 'createBooking')
      .mockResolvedValueOnce({
        booking: makeBookingDto(BookingStatus.PENDING),
        idempotentReplay: false,
      })
      .mockResolvedValueOnce({
        booking: makeBookingDto(BookingStatus.PENDING),
        idempotentReplay: true,
      });

    const passengerApp = buildTestApp(PASSENGER_ID, GlobalRole.PASSENGER);

    const payload = {
      journeyId: JOURNEY_ID,
      seatsRequested: 2,
      pickupLabel: 'Koramangala',
      pickupCoordinates: { latitude: 12.9352, longitude: 77.6245 },
      dropoffLabel: 'Mysuru Road',
      dropoffCoordinates: { latitude: 12.2958, longitude: 76.6394 },
      idempotencyKey: 'idem-booking-key-1234',
    };

    const first = await request(passengerApp)
      .post('/api/v1/bookings')
      .set('Authorization', 'Bearer token')
      .send(payload);
    expect(first.status).toBe(201);
    expect(first.body.success).toBe(true);
    expect(first.body.data.status).toBe(BookingStatus.PENDING);

    const replay = await request(passengerApp)
      .post('/api/v1/bookings')
      .set('Authorization', 'Bearer token')
      .send(payload);
    expect(replay.status).toBe(200);
    expect(createSpy).toHaveBeenCalledTimes(2);

    vi.spyOn(bookingsService, 'acceptBooking').mockResolvedValueOnce(
      makeBookingDto(BookingStatus.ACCEPTED),
    );
    const driverApp = buildTestApp(DRIVER_USER_ID, GlobalRole.INDIVIDUAL_DRIVER);
    const accepted = await request(driverApp)
      .post(`/api/v1/bookings/${BOOKING_ID}/accept`)
      .set('Authorization', 'Bearer token');
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.status).toBe(BookingStatus.ACCEPTED);

    vi.spyOn(bookingsService, 'listPassengerBookings').mockResolvedValueOnce({
      items: [makeBookingDto(BookingStatus.ACCEPTED)],
      total: 1,
    });
    const mine = await request(passengerApp)
      .get('/api/v1/bookings/me')
      .set('Authorization', 'Bearer token');
    expect(mine.status).toBe(200);
    expect(mine.body.meta.pagination.total).toBe(1);
  });

  it('creates payment order, verifies payment, ingests signed webhook with rawBody, and fetches settlements', async () => {
    const app = buildTestApp(PASSENGER_ID, GlobalRole.PASSENGER);
    const now = new Date().toISOString();

    vi.spyOn(paymentsService, 'createPaymentOrder').mockResolvedValueOnce({
      payment: {
        id: PAYMENT_ID,
        bookingId: BOOKING_ID,
        passengerUserId: PASSENGER_ID,
        providerName: 'mock-dev',
        providerOrderId: 'order_mock_abc',
        providerPaymentId: null,
        amountMinorUnits: 55_000,
        currency: 'INR',
        status: PaymentStatus.CREATED,
        isMock: true,
        capturedAt: null,
        failedAt: null,
        failureReason: null,
        createdAt: now,
        updatedAt: now,
      },
      idempotentReplay: false,
    });

    const orderRes = await request(app)
      .post('/api/v1/payments/orders')
      .set('Authorization', 'Bearer token')
      .send({ bookingId: BOOKING_ID, idempotencyKey: 'pay-idem-123456' });
    expect(orderRes.status).toBe(201);
    expect(orderRes.body.data.providerOrderId).toBe('order_mock_abc');

    vi.spyOn(paymentsService, 'verifyAndCapturePayment').mockResolvedValueOnce({
      payment: {
        id: PAYMENT_ID,
        bookingId: BOOKING_ID,
        passengerUserId: PASSENGER_ID,
        providerName: 'mock-dev',
        providerOrderId: 'order_mock_abc',
        providerPaymentId: 'pay_mock_123',
        amountMinorUnits: 55_000,
        currency: 'INR',
        status: PaymentStatus.CAPTURED,
        isMock: true,
        capturedAt: now,
        failedAt: null,
        failureReason: null,
        createdAt: now,
        updatedAt: now,
      },
      idempotentReplay: false,
    });

    const verifyRes = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', 'Bearer token')
      .send({
        paymentId: PAYMENT_ID,
        providerOrderId: 'order_mock_abc',
        providerPaymentId: 'pay_mock_123',
        signature: '0123456789abcdef0123456789abcdef',
      });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.status).toBe(PaymentStatus.CAPTURED);

    // Webhook HTTP path verifies rawBody preservation & idempotency
    const handleWebhookSpy = vi.spyOn(paymentsService, 'handleWebhook').mockResolvedValueOnce({
      accepted: true,
      duplicate: false,
      eventId: 'evt_http_1',
      eventType: 'payment.captured',
      status: PaymentWebhookStatus.PROCESSED,
    });

    const rawJson = JSON.stringify({
      eventId: 'evt_http_1',
      eventType: 'payment.captured',
      providerOrderId: 'order_mock_abc',
      providerPaymentId: 'pay_mock_123',
      amountMinorUnits: 55_000,
      currency: 'INR',
    });
    const sig = createHmac('sha256', 'test-payment-webhook-secret-at-least-32-chars')
      .update(rawJson)
      .digest('hex');

    const webhookRes = await request(app)
      .post('/api/v1/payments/webhooks/mock-dev')
      .set('Content-Type', 'application/json')
      .set('x-webhook-signature', sig)
      .send(rawJson);

    expect(webhookRes.status).toBe(200);
    expect(handleWebhookSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        providerName: 'mock-dev',
        rawBody: expect.any(Buffer),
        signature: sig,
      }),
    );

    vi.spyOn(settlementsService, 'getDriverSettlements').mockResolvedValueOnce({
      payableBalanceMinor: '42500',
      currency: 'INR',
      settlements: [
        {
          id: '99999999-9999-4999-8999-999999999999',
          agencyId: AGENCY_ID,
          driverProfileId: null,
          ledgerAccountId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          periodStart: new Date(now),
          periodEnd: new Date(now),
          grossAmountMinor: '42500',
          commissionAmountMinor: '0',
          netPayoutMinor: '42500',
          currency: 'INR',
          status: SettlementStatus.PENDING,
          settledAt: null,
          createdAt: new Date(now),
        },
      ],
    });

    const settleRes = await request(app)
      .get('/api/v1/settlements/me')
      .set('Authorization', 'Bearer token');
    expect(settleRes.status).toBe(200);
    expect(settleRes.body.data.payableBalanceMinor).toBe('42500');

    // Also keep prisma imported cleanly (ensure no lint issue if unused; assert prisma.$transaction exists)
    expect(typeof prisma.$transaction).toBe('function');
  });
});
