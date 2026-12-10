import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/database.js';
import {
  AgencyOperationalStatus,
  AgencyRole,
  BookingStatus,
  DriverCategory,
  DriverOnboardingStatus,
  FuelType,
  GlobalRole,
  JourneyProviderType,
  JourneyStatus,
  MembershipStatus,
  PaymentStatus,
  RefundStatus,
  SeatReservationStatus,
  VehicleCategory,
  VehicleOperationalStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { processBookingExpirationSweep } from '../../jobs/workers/phase4-workers.js';
import { bookingsService } from '../../modules/bookings/bookings.service.js';
import { journeyOffersService } from '../../modules/journey-offers/journey-offers.service.js';
import { PaymentsService } from '../../modules/payments/payments.service.js';
import { settlementsService } from '../../modules/settlements/settlements.service.js';
import { MockPaymentProvider } from '../../providers/payments/payment-providers.js';
import { ConflictError, UnauthorizedError } from '../../shared/errors/app-error.js';

const runPostgis = process.env['RUN_POSTGIS_TESTS'] === 'true';

describe.skipIf(!runPostgis)(
  'Phase 4 Real PostgreSQL Concurrency, Reservation, Webhook & Double-Entry Ledger Tests',
  () => {
    const webhookSecret = 'test-payment-webhook-secret-at-least-32-chars';
    const mockProvider = new MockPaymentProvider('test', webhookSecret);
    const paymentsService = new PaymentsService(mockProvider);

    const suffix = Date.now();
    const createdUserIds: string[] = [];
    const createdBookingIds: string[] = [];
    const createdJourneyIds: string[] = [];
    const createdVehicleIds: string[] = [];
    const createdAgencyIds: string[] = [];
    const createdWebhookEventIds: string[] = [];

    let agencyOwnerId = '';
    let agencyId = '';
    let driverProfileId = '';
    let limitedJourneyId = '';
    let agencyJourneyId = '';
    const passengerIds: string[] = [];

    beforeAll(async () => {
      const owner = await prisma.user.create({
        data: {
          name: 'Phase4 PG Owner',
          email: `p4-owner-${suffix}@ishaara.test`,
          globalRole: GlobalRole.INDIVIDUAL_DRIVER,
        },
      });
      agencyOwnerId = owner.id;
      createdUserIds.push(owner.id);

      const driver = await prisma.driverProfile.create({
        data: {
          userId: owner.id,
          driverCategory: DriverCategory.AGENCY,
          isPlatformApproved: true,
          workflowStatus: WorkflowVerificationStatus.APPROVED,
          verificationStatus: VerificationStatus.VERIFIED,
          onboardingStatus: DriverOnboardingStatus.APPROVED,
        },
      });
      driverProfileId = driver.id;

      const agency = await prisma.agency.create({
        data: {
          name: `Phase4 Transport ${suffix} Pvt Ltd`,
          displayName: `Phase4 Travels ${suffix}`,
          slug: `p4-travels-${suffix}`,
          ownerId: owner.id,
          contactEmail: `p4-agency-${suffix}@ishaara.test`,
          contactPhone: `+9199${String(suffix).slice(-8)}`,
          verificationStatus: VerificationStatus.VERIFIED,
          workflowStatus: WorkflowVerificationStatus.APPROVED,
          operationalStatus: AgencyOperationalStatus.ACTIVE,
          isActive: true,
        },
      });
      agencyId = agency.id;
      createdAgencyIds.push(agency.id);

      await prisma.agencyMembership.create({
        data: {
          agencyId: agency.id,
          userId: owner.id,
          role: AgencyRole.AGENCY_OWNER,
          status: MembershipStatus.ACTIVE,
          isActive: true,
        },
      });

      const vehicle = await prisma.vehicle.create({
        data: {
          agencyId: agency.id,
          ownerDriverProfileId: driver.id,
          registrationNumber: `KA01P4${String(suffix).slice(-4)}`,
          category: VehicleCategory.SUV,
          manufacturer: 'Toyota',
          model: 'Innova Hycross',
          manufacturingYear: 2025,
          seatingCapacity: 6,
          fuelType: FuelType.HYBRID,
          verificationStatus: WorkflowVerificationStatus.APPROVED,
          operationalStatus: VehicleOperationalStatus.ACTIVE,
        },
      });
      createdVehicleIds.push(vehicle.id);

      const futureDeparture = new Date(Date.now() + 72 * 60 * 60 * 1000);

      const limitedJourney = await prisma.journeyOffer.create({
        data: {
          driverProfileId: driver.id,
          vehicleId: vehicle.id,
          providerType: JourneyProviderType.INDIVIDUAL,
          originLabel: 'Bengaluru Central',
          originLatitude: 12.9716,
          originLongitude: 77.5946,
          destinationLabel: 'Mysuru Junction',
          destinationLatitude: 12.2958,
          destinationLongitude: 76.6394,
          departureTime: futureDeparture,
          totalVehicleCapacity: 6,
          publishedSeats: 2,
          reservedSeats: 0,
          availableSeats: 2,
          farePerSeatMinor: 50_000,
          currency: 'INR',
          status: JourneyStatus.PUBLISHED,
          publishedAt: new Date(),
        },
      });
      limitedJourneyId = limitedJourney.id;
      createdJourneyIds.push(limitedJourney.id);

      const agencyJourney = await prisma.journeyOffer.create({
        data: {
          driverProfileId: driver.id,
          agencyId: agency.id,
          vehicleId: vehicle.id,
          providerType: JourneyProviderType.AGENCY,
          originLabel: 'Bengaluru Airport',
          originLatitude: 13.1986,
          originLongitude: 77.7066,
          destinationLabel: 'Mysuru City',
          destinationLatitude: 12.2958,
          destinationLongitude: 76.6394,
          departureTime: futureDeparture,
          totalVehicleCapacity: 6,
          publishedSeats: 4,
          reservedSeats: 0,
          availableSeats: 4,
          farePerSeatMinor: 50_000,
          currency: 'INR',
          status: JourneyStatus.PUBLISHED,
          publishedAt: new Date(),
        },
      });
      agencyJourneyId = agencyJourney.id;
      createdJourneyIds.push(agencyJourney.id);

      for (let i = 0; i < 10; i += 1) {
        const passenger = await prisma.user.create({
          data: {
            name: `Phase4 Passenger ${i}`,
            email: `p4-pass-${suffix}-${i}@ishaara.test`,
            globalRole: GlobalRole.PASSENGER,
          },
        });
        passengerIds.push(passenger.id);
        createdUserIds.push(passenger.id);
      }
    });

    afterAll(async () => {
      if (createdWebhookEventIds.length > 0) {
        await prisma.paymentWebhookEvent.deleteMany({
          where: { id: { in: createdWebhookEventIds } },
        });
      }
      if (createdBookingIds.length > 0) {
        const payments = await prisma.paymentTransaction.findMany({
          where: { bookingId: { in: createdBookingIds } },
          select: { id: true },
        });
        const refunds = await prisma.refundTransaction.findMany({
          where: { bookingId: { in: createdBookingIds } },
          select: { id: true },
        });
        const refIds = [...payments.map((p) => p.id), ...refunds.map((r) => r.id)];

        if (refIds.length > 0) {
          const journals = await prisma.ledgerJournalEntry.findMany({
            where: { referenceId: { in: refIds } },
            select: { id: true },
          });
          const jIds = journals.map((j) => j.id);
          if (jIds.length > 0) {
            await prisma.ledgerEntry.deleteMany({
              where: { journalEntryId: { in: jIds } },
            });
            await prisma.ledgerJournalEntry.deleteMany({
              where: { id: { in: jIds } },
            });
          }
        }

        await prisma.settlementRecord.deleteMany({
          where: { agencyId },
        });
        await prisma.ledgerAccount.deleteMany({
          where: {
            OR: [{ ownerUserId: agencyOwnerId }, { agencyId }],
          },
        });
        await prisma.refundTransaction.deleteMany({
          where: { bookingId: { in: createdBookingIds } },
        });
        await prisma.paymentTransaction.deleteMany({
          where: { bookingId: { in: createdBookingIds } },
        });
        await prisma.bookingStatusHistory.deleteMany({
          where: { bookingId: { in: createdBookingIds } },
        });
        await prisma.seatReservation.deleteMany({
          where: { bookingId: { in: createdBookingIds } },
        });
        await prisma.booking.deleteMany({
          where: { id: { in: createdBookingIds } },
        });
      }

      if (createdJourneyIds.length > 0) {
        await prisma.journeyOffer.deleteMany({ where: { id: { in: createdJourneyIds } } });
      }
      if (createdVehicleIds.length > 0) {
        await prisma.vehicle.deleteMany({ where: { id: { in: createdVehicleIds } } });
      }
      if (createdAgencyIds.length > 0) {
        await prisma.agencyMembership.deleteMany({ where: { agencyId: { in: createdAgencyIds } } });
        await prisma.agency.deleteMany({ where: { id: { in: createdAgencyIds } } });
      }
      if (driverProfileId) {
        await prisma.driverProfile.deleteMany({ where: { id: driverProfileId } });
      }
      if (createdUserIds.length > 0) {
        await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    });

    it('prevents overselling when 10 concurrent passengers book a 2-seat journey', async () => {
      const results = await Promise.allSettled(
        passengerIds.map((passengerId, idx) =>
          bookingsService.createBooking(
            { userId: passengerId },
            {
              journeyId: limitedJourneyId,
              seatsRequested: 1,
              pickupLabel: `Pickup ${idx}`,
              pickupCoordinates: { latitude: 12.9716, longitude: 77.5946 },
              dropoffLabel: 'Mysuru Dropoff',
              dropoffCoordinates: { latitude: 12.2958, longitude: 76.6394 },
              idempotencyKey: `conc-${suffix}-${idx}`,
            },
          ),
        ),
      );

      const fulfilled = results.filter(
        (
          r,
        ): r is PromiseFulfilledResult<Awaited<ReturnType<typeof bookingsService.createBooking>>> =>
          r.status === 'fulfilled',
      );
      const rejected = results.filter((r) => r.status === 'rejected');

      expect(fulfilled).toHaveLength(2);
      expect(rejected).toHaveLength(8);

      for (const item of fulfilled) {
        createdBookingIds.push(item.value.booking.id);
      }

      const journeyAfter = await prisma.journeyOffer.findUniqueOrThrow({
        where: { id: limitedJourneyId },
      });
      expect(journeyAfter.availableSeats).toBe(0);
      expect(journeyAfter.reservedSeats).toBe(2);
      expect(journeyAfter.status).toBe(JourneyStatus.FULL);

      const activeReservations = await prisma.seatReservation.count({
        where: { journeyId: limitedJourneyId, status: SeatReservationStatus.HELD },
      });
      expect(activeReservations).toBe(2);
    });

    it('expires held seat reservations and safely restores journey capacity', async () => {
      const winnerBookings = await prisma.booking.findMany({
        where: { journeyId: limitedJourneyId, status: BookingStatus.PENDING },
        take: 1,
      });
      const targetBooking = winnerBookings[0];
      expect(targetBooking).toBeDefined();

      if (!targetBooking) {
        return;
      }

      await prisma.booking.update({
        where: { id: targetBooking.id },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });
      await prisma.seatReservation.update({
        where: { bookingId: targetBooking.id },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });

      const sweep = await processBookingExpirationSweep();
      expect(sweep.expiredCount).toBeGreaterThanOrEqual(1);

      const updatedBooking = await prisma.booking.findUniqueOrThrow({
        where: { id: targetBooking.id },
        include: { seatReservation: true },
      });
      expect(updatedBooking.status).toBe(BookingStatus.EXPIRED);
      expect(updatedBooking.seatReservation?.status).toBe(SeatReservationStatus.EXPIRED);

      const journeyAfter = await prisma.journeyOffer.findUniqueOrThrow({
        where: { id: limitedJourneyId },
      });
      expect(journeyAfter.availableSeats).toBe(1);
      expect(journeyAfter.reservedSeats).toBe(1);
      expect(journeyAfter.status).toBe(JourneyStatus.PUBLISHED);
    });

    it('completes full agency payment capture, balanced ledger entries, idempotent webhook replay, refund reversal & settlement prep', async () => {
      const buyerId = passengerIds[0];
      expect(buyerId).toBeDefined();
      if (!buyerId) {
        return;
      }

      // 1. Create booking (1 seat @ 50000 + 10% fee 5000 = 55000)
      const { booking } = await bookingsService.createBooking(
        { userId: buyerId },
        {
          journeyId: agencyJourneyId,
          seatsRequested: 1,
          pickupLabel: 'Airport T1',
          pickupCoordinates: { latitude: 13.1986, longitude: 77.7066 },
          dropoffLabel: 'Mysuru Center',
          dropoffCoordinates: { latitude: 12.2958, longitude: 76.6394 },
          idempotencyKey: `ag-book-${suffix}`,
        },
      );
      createdBookingIds.push(booking.id);
      expect(booking.totalAmountMinor).toBe(55_000);

      // 2. Driver accepts booking
      const accepted = await bookingsService.acceptBooking({ userId: agencyOwnerId }, booking.id);
      expect(accepted.status).toBe(BookingStatus.ACCEPTED);

      // 3. Create payment order
      const { payment } = await paymentsService.createPaymentOrder(
        { userId: buyerId },
        {
          bookingId: booking.id,
          idempotencyKey: `ag-order-${suffix}`,
        },
      );
      expect(payment.isMock).toBe(true);
      expect(payment.amountMinorUnits).toBe(55_000);

      // 4. Verify & capture payment
      const providerPaymentId = `pay_pg_${randomUUID()}`;
      const signature = mockProvider.signPaymentPayload(payment.providerOrderId, providerPaymentId);

      const verified = await paymentsService.verifyAndCapturePayment(
        { userId: buyerId },
        {
          paymentId: payment.id,
          providerOrderId: payment.providerOrderId,
          providerPaymentId,
          signature,
        },
      );
      expect(verified.payment.status).toBe(PaymentStatus.CAPTURED);
      expect(verified.idempotentReplay).toBe(false);

      // Duplicate verify replay is idempotent
      const replay = await paymentsService.verifyAndCapturePayment(
        { userId: buyerId },
        {
          paymentId: payment.id,
          providerOrderId: payment.providerOrderId,
          providerPaymentId,
          signature,
        },
      );
      expect(replay.idempotentReplay).toBe(true);

      // 5. Verify webhook forgery & idempotency
      const webhookPayloadBuffer = Buffer.from(
        JSON.stringify({
          eventId: `evt_pg_${suffix}`,
          eventType: 'payment.captured',
          providerOrderId: payment.providerOrderId,
          providerPaymentId,
          amountMinorUnits: 55_000,
          currency: 'INR',
        }),
      );

      await expect(
        paymentsService.handleWebhook({
          providerName: 'mock-dev',
          rawBody: webhookPayloadBuffer,
          signature: 'invalid-hmac-signature',
        }),
      ).rejects.toThrow(UnauthorizedError);

      const validWebhookSig = createHmac('sha256', webhookSecret)
        .update(webhookPayloadBuffer)
        .digest('hex');

      const webhookFirst = await paymentsService.handleWebhook({
        providerName: 'mock-dev',
        rawBody: webhookPayloadBuffer,
        signature: validWebhookSig,
      });
      expect(webhookFirst.duplicate).toBe(false);

      const webhookDup = await paymentsService.handleWebhook({
        providerName: 'mock-dev',
        rawBody: webhookPayloadBuffer,
        signature: validWebhookSig,
      });
      expect(webhookDup.duplicate).toBe(true);

      const recordedEvt = await prisma.paymentWebhookEvent.findUnique({
        where: { providerEventId: `evt_pg_${suffix}` },
      });
      if (recordedEvt) {
        createdWebhookEventIds.push(recordedEvt.id);
      }

      // 6. Verify double-entry ledger totals for capture journal
      const captureJournal = await prisma.ledgerJournalEntry.findUniqueOrThrow({
        where: { idempotencyKey: `payment-capture:${payment.id}` },
        include: { entries: true },
      });
      const debitSum = captureJournal.entries
        .filter((e) => e.direction === 'DEBIT')
        .reduce((acc, e) => acc + e.amountMinorUnits, 0n);
      const creditSum = captureJournal.entries
        .filter((e) => e.direction === 'CREDIT')
        .reduce((acc, e) => acc + e.amountMinorUnits, 0n);
      expect(debitSum).toBe(55_000n);
      expect(creditSum).toBe(55_000n);

      // 7. Settlement preparation before cancellation checks agency account balance (7500)
      const agencyLedger = await prisma.ledgerAccount.findUniqueOrThrow({
        where: { code: `AGENCY_PAYABLE:${agencyId}:INR` },
      });
      expect(agencyLedger.balanceMinorUnits).toBe(7_500n);

      const settlement = await settlementsService.prepareAgencySettlement({
        agencyId,
        actorUserId: agencyOwnerId,
        input: {
          periodStart: new Date(Date.now() - 86_400_000).toISOString(),
          periodEnd: new Date(Date.now() + 86_400_000).toISOString(),
          currency: 'INR',
        },
      });
      expect(Number(settlement.netPayoutMinor)).toBe(7_500);

      // Duplicate overlapping settlement claim is rejected cleanly while PENDING settlement exists
      await expect(
        settlementsService.prepareAgencySettlement({
          agencyId,
          actorUserId: agencyOwnerId,
          input: {
            periodStart: new Date(Date.now() - 43_200_000).toISOString(),
            periodEnd: new Date(Date.now() + 43_200_000).toISOString(),
            currency: 'INR',
          },
        }),
      ).rejects.toThrow(ConflictError);

      // 8. Cancel confirmed booking (>24h -> 100% refund = 55000) and process refund cleanly
      const cancelled = await bookingsService.cancelBooking({ userId: buyerId }, booking.id, {
        reason: 'Travel plans changed more than 48h in advance',
      });
      expect(cancelled.status).toBe(BookingStatus.CANCELLED);
      expect(cancelled.cancellationRefundSummary?.refundAmountMinor).toBe(55_000);

      const createdRefund = await prisma.refundTransaction.findFirstOrThrow({
        where: { bookingId: booking.id },
      });
      const processedRefund = await paymentsService.processPendingRefund(createdRefund.id);
      expect(processedRefund.status).toBe(RefundStatus.SUCCEEDED);

      // Duplicate refund request rejected cleanly
      await expect(
        paymentsService.requestRefund(
          { userId: buyerId },
          {
            bookingId: booking.id,
            reason: 'Trying duplicate refund',
            idempotencyKey: `dup-rfnd-${suffix}`,
          },
        ),
      ).rejects.toThrow(ConflictError);

      // Verify refund journal is also strictly balanced
      const refundJournal = await prisma.ledgerJournalEntry.findUniqueOrThrow({
        where: { idempotencyKey: `payment-refund:${createdRefund.id}` },
        include: { entries: true },
      });
      const rDebit = refundJournal.entries
        .filter((e) => e.direction === 'DEBIT')
        .reduce((acc, e) => acc + e.amountMinorUnits, 0n);
      const rCredit = refundJournal.entries
        .filter((e) => e.direction === 'CREDIT')
        .reduce((acc, e) => acc + e.amountMinorUnits, 0n);
      expect(rDebit).toBe(55_000n);
      expect(rCredit).toBe(55_000n);

      // 9. Late webhook payment.captured on an EXPIRED booking auto-creates a 100% refund without rolling back
      const secondBuyerId = passengerIds[1];
      expect(secondBuyerId).toBeDefined();
      if (secondBuyerId) {
        const { booking: expiringBooking } = await bookingsService.createBooking(
          { userId: secondBuyerId },
          {
            journeyId: agencyJourneyId,
            seatsRequested: 1,
            pickupLabel: 'Late Pay Pickup',
            pickupCoordinates: { latitude: 13.1986, longitude: 77.7066 },
            dropoffLabel: 'Late Pay Drop',
            dropoffCoordinates: { latitude: 12.2958, longitude: 76.6394 },
            idempotencyKey: `late-book-${suffix}`,
          },
        );
        createdBookingIds.push(expiringBooking.id);
        await bookingsService.acceptBooking({ userId: agencyOwnerId }, expiringBooking.id);
        const { payment: lateOrder } = await paymentsService.createPaymentOrder(
          { userId: secondBuyerId },
          { bookingId: expiringBooking.id, idempotencyKey: `late-ord-${suffix}` },
        );

        await prisma.booking.update({
          where: { id: expiringBooking.id },
          data: { status: BookingStatus.EXPIRED },
        });
        await prisma.seatReservation.update({
          where: { bookingId: expiringBooking.id },
          data: { status: SeatReservationStatus.EXPIRED },
        });

        const lateWebhookBuf = Buffer.from(
          JSON.stringify({
            eventId: `evt_late_${suffix}`,
            eventType: 'payment.captured',
            providerOrderId: lateOrder.providerOrderId,
            providerPaymentId: `pay_late_${randomUUID()}`,
            amountMinorUnits: lateOrder.amountMinorUnits,
            currency: 'INR',
          }),
        );
        const lateWebhookSig = createHmac('sha256', webhookSecret)
          .update(lateWebhookBuf)
          .digest('hex');

        const lateWebhookRes = await paymentsService.handleWebhook({
          providerName: 'mock-dev',
          rawBody: lateWebhookBuf,
          signature: lateWebhookSig,
        });
        expect(lateWebhookRes.accepted).toBe(true);
        expect(lateWebhookRes.duplicate).toBe(false);

        const lateEvt = await prisma.paymentWebhookEvent.findUnique({
          where: { providerEventId: `evt_late_${suffix}` },
        });
        if (lateEvt) {
          createdWebhookEventIds.push(lateEvt.id);
        }

        const autoRefund = await prisma.refundTransaction.findFirstOrThrow({
          where: { bookingId: expiringBooking.id },
        });
        expect(autoRefund.amountMinorUnits).toBe(lateOrder.amountMinorUnits);
        expect(autoRefund.idempotencyKey).toBe(`late-capture-refund:${lateOrder.id}`);
      }

      // 10. Parent JourneyOffer cancellation cascades cleanly to active bookings & releases seat holds
      const thirdBuyerId = passengerIds[2];
      expect(thirdBuyerId).toBeDefined();
      if (thirdBuyerId) {
        const { booking: cascadeBooking } = await bookingsService.createBooking(
          { userId: thirdBuyerId },
          {
            journeyId: agencyJourneyId,
            seatsRequested: 1,
            pickupLabel: 'Cascade Pickup',
            pickupCoordinates: { latitude: 13.1986, longitude: 77.7066 },
            dropoffLabel: 'Cascade Drop',
            dropoffCoordinates: { latitude: 12.2958, longitude: 76.6394 },
            idempotencyKey: `casc-book-${suffix}`,
          },
        );
        createdBookingIds.push(cascadeBooking.id);

        await journeyOffersService.cancelJourney({
          actorUserId: agencyOwnerId,
          journeyId: agencyJourneyId,
          reason: 'Vehicle maintenance',
        });

        const updatedCascadeBooking = await prisma.booking.findUniqueOrThrow({
          where: { id: cascadeBooking.id },
          include: { seatReservation: true },
        });
        expect(updatedCascadeBooking.status).toBe(BookingStatus.CANCELLED);
        expect(updatedCascadeBooking.seatReservation?.status).toBe(SeatReservationStatus.RELEASED);
      }
    });
  },
);
