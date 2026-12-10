import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  BookingStatus,
  CancelledByRole,
  LedgerAccountType,
  LedgerEntryDirection,
} from '../../generated/prisma/enums.js';
import {
  ALLOWED_BOOKING_TRANSITIONS,
  assertValidBookingTransition,
  canTransitionBookingStatus,
} from '../../modules/bookings/booking-state-machine.js';
import { calculateCancellationRefund } from '../../modules/bookings/cancellation-policy.js';
import {
  computeBalanceDelta,
  computePaymentSplit,
  validateJournalBalance,
} from '../../modules/ledger/ledger.service.js';
import { DisabledPaymentProvider } from '../../providers/payments/payment.provider.js';
import { MockPaymentProvider } from '../../providers/payments/payment-providers.js';
import {
  BadRequestError,
  ConflictError,
  ServiceUnavailableError,
} from '../../shared/errors/app-error.js';

describe('Phase 4 Finance, Booking State Machine & Payment Provider Unit Tests', () => {
  describe('Booking State Machine', () => {
    it('allows valid booking transitions and enforces terminal states', () => {
      expect(canTransitionBookingStatus(BookingStatus.PENDING, BookingStatus.ACCEPTED)).toBe(true);
      expect(canTransitionBookingStatus(BookingStatus.PENDING, BookingStatus.REJECTED)).toBe(true);
      expect(canTransitionBookingStatus(BookingStatus.ACCEPTED, BookingStatus.CONFIRMED)).toBe(
        true,
      );
      expect(canTransitionBookingStatus(BookingStatus.CONFIRMED, BookingStatus.COMPLETED)).toBe(
        true,
      );
      expect(canTransitionBookingStatus(BookingStatus.CONFIRMED, BookingStatus.CANCELLED)).toBe(
        true,
      );

      // Cannot confirm directly from PENDING (payment requires driver acceptance first)
      expect(() => {
        assertValidBookingTransition(BookingStatus.PENDING, BookingStatus.CONFIRMED);
      }).toThrow(ConflictError);

      // Terminal states have no outgoing transitions
      expect(ALLOWED_BOOKING_TRANSITIONS[BookingStatus.CANCELLED]).toEqual([]);
      expect(ALLOWED_BOOKING_TRANSITIONS[BookingStatus.REJECTED]).toEqual([]);
      expect(ALLOWED_BOOKING_TRANSITIONS[BookingStatus.EXPIRED]).toEqual([]);
      expect(ALLOWED_BOOKING_TRANSITIONS[BookingStatus.COMPLETED]).toEqual([]);
    });
  });

  describe('Configurable Cancellation Policy', () => {
    const departureTime = new Date('2027-01-15T12:00:00.000Z');

    it('returns no refund needed when totalPaidMinor is 0', () => {
      const result = calculateCancellationRefund({
        cancelledBy: CancelledByRole.PASSENGER,
        totalPaidMinor: 0,
        departureTime,
        cancelledAt: new Date('2027-01-15T11:30:00.000Z'),
      });
      expect(result.eligibleForRefund).toBe(false);
      expect(result.refundAmountMinor).toBe(0);
    });

    it('grants 100%, 50%, and 0% tiers for passenger cancellations by time to departure', () => {
      const early = calculateCancellationRefund({
        cancelledBy: CancelledByRole.PASSENGER,
        totalPaidMinor: 55_000,
        departureTime,
        cancelledAt: new Date('2027-01-14T11:00:00.000Z'), // 25h before
      });
      expect(early.refundRateBps).toBe(10_000);
      expect(early.refundAmountMinor).toBe(55_000);

      const mid = calculateCancellationRefund({
        cancelledBy: CancelledByRole.PASSENGER,
        totalPaidMinor: 55_000,
        departureTime,
        cancelledAt: new Date('2027-01-15T06:00:00.000Z'), // 6h before
      });
      expect(mid.refundRateBps).toBe(5_000);
      expect(mid.refundAmountMinor).toBe(27_500);

      const late = calculateCancellationRefund({
        cancelledBy: CancelledByRole.PASSENGER,
        totalPaidMinor: 55_000,
        departureTime,
        cancelledAt: new Date('2027-01-15T11:30:00.000Z'), // 30m before
      });
      expect(late.eligibleForRefund).toBe(false);
      expect(late.refundRateBps).toBe(0);
      expect(late.refundAmountMinor).toBe(0);
    });

    it('grants 100% refund when cancelled by driver or agency regardless of time window', () => {
      const driverCancel = calculateCancellationRefund({
        cancelledBy: CancelledByRole.DRIVER,
        totalPaidMinor: 55_000,
        departureTime,
        cancelledAt: new Date('2027-01-15T11:55:00.000Z'),
      });
      expect(driverCancel.refundRateBps).toBe(10_000);
      expect(driverCancel.refundAmountMinor).toBe(55_000);

      const agencyCancel = calculateCancellationRefund({
        cancelledBy: CancelledByRole.AGENCY,
        totalPaidMinor: 55_000,
        departureTime,
        cancelledAt: new Date('2027-01-15T11:55:00.000Z'),
      });
      expect(agencyCancel.refundRateBps).toBe(10_000);
      expect(agencyCancel.refundAmountMinor).toBe(55_000);
    });
  });

  describe('Double-Entry Financial Ledger Math', () => {
    it('rejects single-line or non-positive or unbalanced journal entries', () => {
      expect(() => {
        validateJournalBalance([
          {
            accountId: 'acc-1',
            accountType: LedgerAccountType.PLATFORM_CLEARING,
            direction: LedgerEntryDirection.DEBIT,
            amountMinorUnits: 100n,
          },
        ]);
      }).toThrow(BadRequestError);

      expect(() => {
        validateJournalBalance([
          {
            accountId: 'acc-1',
            accountType: LedgerAccountType.PLATFORM_CLEARING,
            direction: LedgerEntryDirection.DEBIT,
            amountMinorUnits: 0n,
          },
          {
            accountId: 'acc-2',
            accountType: LedgerAccountType.DRIVER_PAYABLE,
            direction: LedgerEntryDirection.CREDIT,
            amountMinorUnits: 100n,
          },
        ]);
      }).toThrow(BadRequestError);

      expect(() => {
        validateJournalBalance([
          {
            accountId: 'acc-1',
            accountType: LedgerAccountType.PLATFORM_CLEARING,
            direction: LedgerEntryDirection.DEBIT,
            amountMinorUnits: 1000n,
          },
          {
            accountId: 'acc-2',
            accountType: LedgerAccountType.DRIVER_PAYABLE,
            direction: LedgerEntryDirection.CREDIT,
            amountMinorUnits: 999n,
          },
        ]);
      }).toThrow(ConflictError);
    });

    it('computes balanced splits for individual and agency rides in integer minor units', () => {
      const individualSplit = computePaymentSplit({
        totalAmountMinor: 110_000,
        subtotalMinor: 100_000,
        platformFeeMinor: 10_000,
        isAgency: false,
        agencyCommissionBps: 1500,
      });
      expect(individualSplit.platformRevenueMinor).toBe(10_000);
      expect(individualSplit.agencyCommissionMinor).toBe(0);
      expect(individualSplit.driverEarningsMinor).toBe(100_000);

      const agencySplit = computePaymentSplit({
        totalAmountMinor: 110_000,
        subtotalMinor: 100_000,
        platformFeeMinor: 10_000,
        isAgency: true,
        agencyCommissionBps: 1500,
      });
      expect(agencySplit.platformRevenueMinor).toBe(10_000);
      expect(agencySplit.agencyCommissionMinor).toBe(15_000);
      expect(agencySplit.driverEarningsMinor).toBe(85_000);
      expect(
        agencySplit.platformRevenueMinor +
          agencySplit.agencyCommissionMinor +
          agencySplit.driverEarningsMinor,
      ).toBe(agencySplit.totalAmountMinor);
    });

    it('applies normal balance rules to asset vs liability/revenue accounts', () => {
      expect(
        computeBalanceDelta(LedgerAccountType.PLATFORM_CLEARING, LedgerEntryDirection.DEBIT, 500n),
      ).toBe(500n);
      expect(
        computeBalanceDelta(LedgerAccountType.DRIVER_PAYABLE, LedgerEntryDirection.CREDIT, 500n),
      ).toBe(500n);
      expect(
        computeBalanceDelta(LedgerAccountType.DRIVER_PAYABLE, LedgerEntryDirection.DEBIT, 200n),
      ).toBe(-200n);
    });
  });

  describe('Payment Provider Abstraction Security', () => {
    it('blocks MockPaymentProvider from initializing in production', () => {
      expect(
        () => new MockPaymentProvider('production', 'a-strong-signing-secret-over-16-chars'),
      ).toThrow();
    });

    it('verifies valid mock payment signatures and rejects tampered payloads', async () => {
      const mockProvider = new MockPaymentProvider(
        'test',
        'test-payment-webhook-secret-at-least-32-chars',
      );
      const order = await mockProvider.createOrder({
        amountMinorUnits: 55_000,
        currency: 'INR',
        referenceId: 'booking-123',
        idempotencyKey: 'idem-12345678',
      });
      expect(order.isMock).toBe(true);

      const paymentId = 'pay_mock_001';
      const sig = mockProvider.signPaymentPayload(order.providerOrderId, paymentId);

      const valid = await mockProvider.verifyPayment({
        providerOrderId: order.providerOrderId,
        providerPaymentId: paymentId,
        signature: sig,
        expectedAmountMinorUnits: 55_000,
        expectedCurrency: 'INR',
      });
      expect(valid.verified).toBe(true);

      const forged = await mockProvider.verifyPayment({
        providerOrderId: order.providerOrderId,
        providerPaymentId: paymentId,
        signature: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
        expectedAmountMinorUnits: 55_000,
        expectedCurrency: 'INR',
      });
      expect(forged.verified).toBe(false);

      const webhookBody = Buffer.from(
        JSON.stringify({
          eventId: 'evt_test_001',
          eventType: 'payment.captured',
          providerOrderId: order.providerOrderId,
          providerPaymentId: paymentId,
          amountMinorUnits: 55_000,
          currency: 'INR',
        }),
      );
      const webhookSig = createHmac('sha256', 'test-payment-webhook-secret-at-least-32-chars')
        .update(webhookBody)
        .digest('hex');
      expect(mockProvider.verifyWebhook(webhookBody, webhookSig)).toBe(true);
      expect(mockProvider.verifyWebhook(webhookBody, 'tampered')).toBe(false);
    });

    it('returns ServiceUnavailableError when DisabledPaymentProvider is called', async () => {
      const disabled = new DisabledPaymentProvider();
      await expect(disabled.createOrder()).rejects.toThrow(ServiceUnavailableError);
    });
  });
});
