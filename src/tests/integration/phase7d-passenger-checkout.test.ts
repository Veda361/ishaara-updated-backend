import { createHmac } from 'node:crypto';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionVerificationResult } from '../../auth/session.service.js';
import { createApp } from '../../app.js';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import {
  AccountStatus,
  BookingStatus,
  GlobalRole,
  PaymentStatus,
} from '../../generated/prisma/enums.js';
import { PaymentsService } from '../../modules/payments/payments.service.js';
import { RazorpayPaymentProvider } from '../../providers/payments/payment-providers.js';

const PASSENGER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PASSENGER_ID = '99999999-9999-4999-8999-999999999999';
const BOOKING_ID = '55555555-5555-4555-8555-555555555555';
const PAYMENT_ID = '66666666-6666-4666-8666-666666666666';

function buildSession(userId: string): SessionVerificationResult {
  return {
    user: {
      id: userId,
      email: 'passenger@ishaara.test',
      emailVerified: true,
      name: 'Passenger User',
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
      token: 'session-token',
    },
  };
}

describe('Phase 7D Backend Passenger Razorpay & Checkout Alignment Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exposes only non-secret public checkout key on Razorpay order creation and never exposes private secrets', async () => {
    const provider = new RazorpayPaymentProvider(
      'rzp_test_public_123',
      'secret_key_never_leaked',
      'webhook_secret_never_leaked',
    );
    vi.spyOn(provider, 'createOrder').mockResolvedValueOnce({
      providerName: 'razorpay',
      providerOrderId: 'order_rzp_7d_001',
      amountMinorUnits: 9450,
      currency: 'INR',
      status: 'created',
      isMock: false,
    });

    vi.spyOn(prisma.paymentTransaction, 'findUnique').mockResolvedValueOnce(null);
    vi.spyOn(prisma.booking, 'findUnique').mockResolvedValueOnce({
      id: BOOKING_ID,
      journeyId: '44444444-4444-4444-8444-444444444444',
      passengerUserId: PASSENGER_ID,
      agencyId: null,
      status: BookingStatus.ACCEPTED,
      totalAmountMinor: 9450,
      currency: 'INR',
      expiresAt: new Date(Date.now() + 600_000),
      payments: [],
    } as never);

    vi.spyOn(prisma, '$transaction').mockImplementationOnce(async (cb) => {
      const tx = {
        paymentTransaction: {
          create: vi.fn().mockResolvedValue({
            id: PAYMENT_ID,
            bookingId: BOOKING_ID,
            passengerUserId: PASSENGER_ID,
            providerName: 'razorpay',
            providerOrderId: 'order_rzp_7d_001',
            providerPaymentId: null,
            amountMinorUnits: 9450,
            currency: 'INR',
            status: PaymentStatus.CREATED,
            isMock: false,
            capturedAt: null,
            failedAt: null,
            failureReason: null,
            createdAt: new Date('2026-12-13T09:00:00.000Z'),
            updatedAt: new Date('2026-12-13T09:00:00.000Z'),
          }),
        },
        auditLog: {
          create: vi.fn().mockResolvedValue({}),
        },
      };
      return cb(tx as never);
    });

    const service = new PaymentsService(provider);
    const { payment } = await service.createPaymentOrder(
      { userId: PASSENGER_ID, metadata: { requestId: 'req-7d-1' } },
      { bookingId: BOOKING_ID, idempotencyKey: 'pay_7d_order_test_001' },
    );

    expect(payment.providerName).toBe('razorpay');
    expect(payment.checkout).toEqual({
      providerName: 'razorpay',
      publicKey: env.PAYMENT_PUBLIC_KEY ?? null,
    });

    const serialized = JSON.stringify(payment);
    expect(serialized).not.toContain('secret_key_never_leaked');
    expect(serialized).not.toContain('webhook_secret_never_leaked');
  });

  it('rejects Razorpay order creation by another user with 403 over HTTP', async () => {
    vi.spyOn(prisma.paymentTransaction, 'findUnique').mockResolvedValueOnce(null);
    vi.spyOn(prisma.booking, 'findUnique').mockResolvedValueOnce({
      id: BOOKING_ID,
      journeyId: '44444444-4444-4444-8444-444444444444',
      passengerUserId: PASSENGER_ID,
      agencyId: null,
      status: BookingStatus.ACCEPTED,
      totalAmountMinor: 9450,
      currency: 'INR',
      expiresAt: new Date(Date.now() + 600_000),
      payments: [],
    } as never);

    const app = createApp({
      mountBetterAuth: false,
      checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
      checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
      sessionResolver: () => Promise.resolve(buildSession(OTHER_PASSENGER_ID)),
    });

    const res = await request(app).post('/api/v1/payments/orders').send({
      bookingId: BOOKING_ID,
      idempotencyKey: 'pay_7d_idor_attempt_001',
    });

    expect(res.status).toBe(403);
    expect(res.body.error?.code).toBe('PAYMENT_ACCESS_DENIED');
  });

  it('verifies Razorpay HMAC payment signatures cryptographically and rejects tampered signatures', async () => {
    const provider = new RazorpayPaymentProvider(
      'rzp_test_pub',
      'rzp_test_secret_123456',
      'whsec_test_123456',
    );

    const validSignature = createHmac('sha256', 'rzp_test_secret_123456')
      .update('order_abc|pay_xyz')
      .digest('hex');

    const valid = await provider.verifyPayment({
      providerOrderId: 'order_abc',
      providerPaymentId: 'pay_xyz',
      signature: validSignature,
      expectedAmountMinorUnits: 9450,
      expectedCurrency: 'INR',
    });
    expect(valid.verified).toBe(true);

    const tampered = await provider.verifyPayment({
      providerOrderId: 'order_abc',
      providerPaymentId: 'pay_xyz',
      signature: '0000000000000000000000000000000000000000000000000000000000000000',
      expectedAmountMinorUnits: 9450,
      expectedCurrency: 'INR',
    });
    expect(tampered.verified).toBe(false);
  });
});
