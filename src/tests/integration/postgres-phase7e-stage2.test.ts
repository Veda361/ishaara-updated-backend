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
  LedgerAccountType,
  MembershipStatus,
  PaymentStatus,
  SeatReservationStatus,
  SettlementStatus,
  VehicleCategory,
  VehicleOperationalStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { bookingsService } from '../../modules/bookings/bookings.service.js';
import { computePaymentSplit, ledgerService } from '../../modules/ledger/ledger.service.js';
import { settlementsService } from '../../modules/settlements/settlements.service.js';
import { ForbiddenError } from '../../shared/errors/app-error.js';

const runPostgis = process.env['RUN_POSTGIS_TESTS'] === 'true';

describe.skipIf(!runPostgis)(
  'Phase 7E Stage 2 Real PostgreSQL Settlement Aggregation & Booking PII Masking Tests',
  () => {
    const suffix = Date.now();
    const createdUserIds: string[] = [];
    const createdAgencyIds: string[] = [];
    const createdVehicleIds: string[] = [];
    const createdJourneyIds: string[] = [];
    const createdBookingIds: string[] = [];
    const createdPaymentIds: string[] = [];

    let driverUserId = '';
    let otherDriverUserId = '';
    let passengerUserId = '';
    let bookingId = '';

    beforeAll(async () => {
      const driverUser = await prisma.user.create({
        data: {
          name: 'Stage2 PG Driver',
          email: `p7e-s2-driver-${suffix}@ishaara.test`,
          emailVerified: true,
          phoneNumber: `+9194${String(suffix).slice(-8)}`,
          phoneNumberVerified: true,
          globalRole: GlobalRole.INDIVIDUAL_DRIVER,
        },
      });
      driverUserId = driverUser.id;
      createdUserIds.push(driverUser.id);

      const otherDriverUser = await prisma.user.create({
        data: {
          name: 'Stage2 Other Driver',
          email: `p7e-s2-other-${suffix}@ishaara.test`,
          emailVerified: true,
          phoneNumber: `+9195${String(suffix).slice(-8)}`,
          phoneNumberVerified: true,
          globalRole: GlobalRole.INDIVIDUAL_DRIVER,
        },
      });
      otherDriverUserId = otherDriverUser.id;
      createdUserIds.push(otherDriverUser.id);

      const passengerUser = await prisma.user.create({
        data: {
          name: 'Aarav Mehta',
          email: `p7e-s2-passenger-${suffix}@ishaara.test`,
          emailVerified: true,
          phoneNumber: '+919876504321',
          phoneNumberVerified: true,
          globalRole: GlobalRole.PASSENGER,
        },
      });
      passengerUserId = passengerUser.id;
      createdUserIds.push(passengerUser.id);

      const driverProfile = await prisma.driverProfile.create({
        data: {
          userId: driverUser.id,
          driverCategory: DriverCategory.AGENCY,
          isPlatformApproved: true,
          workflowStatus: WorkflowVerificationStatus.APPROVED,
          verificationStatus: VerificationStatus.VERIFIED,
          onboardingStatus: DriverOnboardingStatus.APPROVED,
        },
      });

      await prisma.driverProfile.create({
        data: {
          userId: otherDriverUser.id,
          driverCategory: DriverCategory.INDIVIDUAL,
          isPlatformApproved: true,
          workflowStatus: WorkflowVerificationStatus.APPROVED,
          verificationStatus: VerificationStatus.VERIFIED,
          onboardingStatus: DriverOnboardingStatus.APPROVED,
        },
      });

      const agency = await prisma.agency.create({
        data: {
          name: `Stage2 Express ${suffix}`,
          displayName: `Stage2 Express ${suffix}`,
          slug: `stage2-express-${suffix}`,
          ownerId: driverUser.id,
          contactEmail: `p7e-s2-agency-${suffix}@ishaara.test`,
          contactPhone: `+9196${String(suffix).slice(-8)}`,
          verificationStatus: VerificationStatus.VERIFIED,
          workflowStatus: WorkflowVerificationStatus.APPROVED,
          operationalStatus: AgencyOperationalStatus.ACTIVE,
          isActive: true,
        },
      });
      createdAgencyIds.push(agency.id);

      await prisma.agencyMembership.create({
        data: {
          agencyId: agency.id,
          userId: driverUser.id,
          role: AgencyRole.AGENCY_OWNER,
          status: MembershipStatus.ACTIVE,
          isActive: true,
        },
      });

      const vehicle = await prisma.vehicle.create({
        data: {
          agencyId: agency.id,
          registrationNumber: `KA05S2${String(suffix).slice(-4)}`,
          category: VehicleCategory.SUV,
          manufacturer: 'Toyota',
          model: 'Innova Hycross',
          manufacturingYear: 2025,
          seatingCapacity: 6,
          fuelType: FuelType.HYBRID,
          verificationStatus: WorkflowVerificationStatus.APPROVED,
          operationalStatus: VehicleOperationalStatus.ACTIVE,
          isActive: true,
        },
      });
      createdVehicleIds.push(vehicle.id);

      const journey = await prisma.journeyOffer.create({
        data: {
          driverProfileId: driverProfile.id,
          agencyId: agency.id,
          vehicleId: vehicle.id,
          providerType: JourneyProviderType.AGENCY,
          originLabel: 'Bengaluru MG Road',
          originLatitude: 12.9756,
          originLongitude: 77.6066,
          destinationLabel: 'Mysuru Palace',
          destinationLatitude: 12.3052,
          destinationLongitude: 76.6552,
          departureTime: new Date(Date.now() + 24 * 3600_000),
          routeDurationSeconds: 10800,
          routeDistanceMeters: 145000,
          totalVehicleCapacity: 6,
          publishedSeats: 4,
          availableSeats: 2,
          reservedSeats: 2,
          farePerSeatMinor: 50_000,
          currency: 'INR',
          status: JourneyStatus.PUBLISHED,
          publishedAt: new Date(),
        },
      });
      createdJourneyIds.push(journey.id);

      const booking = await prisma.booking.create({
        data: {
          journeyId: journey.id,
          passengerUserId: passengerUser.id,
          agencyId: agency.id,
          seatsRequested: 2,
          farePerSeatMinor: 50_000,
          subtotalMinor: 100_000,
          platformFeeMinor: 5_000,
          totalAmountMinor: 105_000,
          currency: 'INR',
          pickupLabel: 'Bengaluru MG Road',
          pickupLatitude: 12.9756,
          pickupLongitude: 77.6066,
          dropoffLabel: 'Mysuru Palace',
          dropoffLatitude: 12.3052,
          dropoffLongitude: 76.6552,
          status: BookingStatus.PENDING,
          idempotencyKey: `booking-s2-${suffix}`,
          expiresAt: new Date(Date.now() + 900_000),
          seatReservation: {
            create: {
              journeyId: journey.id,
              passengerUserId: passengerUser.id,
              seatsCount: 2,
              status: SeatReservationStatus.HELD,
              expiresAt: new Date(Date.now() + 900_000),
            },
          },
        },
      });
      bookingId = booking.id;
      createdBookingIds.push(booking.id);

      const payment = await prisma.paymentTransaction.create({
        data: {
          bookingId: booking.id,
          passengerUserId: passengerUser.id,
          providerName: 'MOCK_DEV',
          providerOrderId: `order_s2_${suffix}`,
          idempotencyKey: `payment-s2-${suffix}`,
          amountMinorUnits: 105_000,
          currency: 'INR',
          status: PaymentStatus.CAPTURED,
          isMock: true,
          capturedAt: new Date(),
        },
      });
      createdPaymentIds.push(payment.id);

      // Post real balanced double-entry journal (subtotal=100000, platformFee=5000, agencyCommission=10%=10000, driverNet=90000)
      const split = computePaymentSplit({
        totalAmountMinor: 105_000,
        subtotalMinor: 100_000,
        platformFeeMinor: 5_000,
        isAgency: true,
        agencyCommissionBps: 1000,
      });

      await prisma.$transaction((tx) =>
        ledgerService.recordPaymentCaptureJournal(
          {
            paymentId: payment.id,
            bookingId: booking.id,
            currency: 'INR',
            driverUserId: driverUser.id,
            agencyId: agency.id,
            split,
          },
          tx,
        ),
      );

      const driverAccount = await prisma.ledgerAccount.findFirstOrThrow({
        where: {
          ownerUserId: driverUser.id,
          accountType: LedgerAccountType.DRIVER_PAYABLE,
          currency: 'INR',
        },
      });

      await prisma.settlementRecord.createMany({
        data: [
          {
            driverProfileId: driverProfile.id,
            ledgerAccountId: driverAccount.id,
            periodStart: new Date('2026-12-01T00:00:00.000Z'),
            periodEnd: new Date('2026-12-07T23:59:59.000Z'),
            grossAmountMinor: 40_000n,
            commissionAmountMinor: 4_000n,
            netPayoutMinor: 36_000n,
            currency: 'INR',
            status: SettlementStatus.SETTLED,
            idempotencyKey: `settlement-s2-settled-${suffix}`,
            settledAt: new Date('2026-12-08T00:00:00.000Z'),
          },
          {
            driverProfileId: driverProfile.id,
            ledgerAccountId: driverAccount.id,
            periodStart: new Date('2026-12-08T00:00:00.000Z'),
            periodEnd: new Date('2026-12-14T23:59:59.000Z'),
            grossAmountMinor: 25_000n,
            commissionAmountMinor: 2_500n,
            netPayoutMinor: 22_500n,
            currency: 'INR',
            status: SettlementStatus.PENDING,
            idempotencyKey: `settlement-s2-pending-${suffix}`,
          },
        ],
      });
    });

    afterAll(async () => {
      try {
        if (createdBookingIds.length > 0) {
          const journals = await prisma.ledgerJournalEntry.findMany({
            where: { referenceId: { in: createdPaymentIds } },
            select: { id: true },
          });
          const journalIds = journals.map((j) => j.id);
          await prisma.settlementRecord.deleteMany({
            where: { ledgerAccount: { ownerUserId: { in: createdUserIds } } },
          });
          if (journalIds.length > 0) {
            await prisma.ledgerEntry.deleteMany({
              where: { journalEntryId: { in: journalIds } },
            });
            await prisma.ledgerJournalEntry.deleteMany({
              where: { id: { in: journalIds } },
            });
          }
          await prisma.ledgerAccount.deleteMany({
            where: {
              OR: [{ ownerUserId: { in: createdUserIds } }, { agencyId: { in: createdAgencyIds } }],
            },
          });
          await prisma.paymentTransaction.deleteMany({
            where: { id: { in: createdPaymentIds } },
          });
          await prisma.seatReservation.deleteMany({
            where: { bookingId: { in: createdBookingIds } },
          });
          await prisma.bookingStatusHistory.deleteMany({
            where: { bookingId: { in: createdBookingIds } },
          });
          await prisma.booking.deleteMany({
            where: { id: { in: createdBookingIds } },
          });
        }
        if (createdJourneyIds.length > 0) {
          await prisma.journeyOffer.deleteMany({
            where: { id: { in: createdJourneyIds } },
          });
        }
        if (createdVehicleIds.length > 0) {
          await prisma.vehicle.deleteMany({
            where: { id: { in: createdVehicleIds } },
          });
        }
        if (createdAgencyIds.length > 0) {
          await prisma.agencyMembership.deleteMany({
            where: { agencyId: { in: createdAgencyIds } },
          });
          await prisma.agency.deleteMany({
            where: { id: { in: createdAgencyIds } },
          });
        }
        if (createdUserIds.length > 0) {
          await prisma.auditLog.deleteMany({
            where: { actorId: { in: createdUserIds } },
          });
          await prisma.driverProfile.deleteMany({
            where: { userId: { in: createdUserIds } },
          });
          await prisma.user.deleteMany({
            where: { id: { in: createdUserIds } },
          });
        }
      } finally {
        await prisma.$disconnect();
      }
    });

    it('computes real PostgreSQL ledger totals, pending/completed settlement buckets, and transactions with driver isolation', async () => {
      const summary = await settlementsService.getDriverSettlements({
        userId: driverUserId,
        page: 1,
        limit: 20,
      });

      expect(summary.currency).toBe('INR');
      expect(summary.payableBalanceMinor).toBe('90000');
      expect(summary.netEarningsMinor).toBe('90000');
      expect(summary.commissionMinor).toBe('15000');
      expect(summary.grossEarningsMinor).toBe('105000');
      expect(summary.completedSettlementsMinor).toBe('36000');
      expect(summary.pendingSettlementsMinor).toBe('22500');
      expect(summary.settlements).toHaveLength(2);
      expect(summary.transactions).toHaveLength(1);
      expect(summary.transactions?.[0]).toMatchObject({
        direction: 'CREDIT',
        amountMinorUnits: '90000',
        currency: 'INR',
        referenceType: 'PAYMENT_CAPTURE',
      });

      const otherSummary = await settlementsService.getDriverSettlements({
        userId: otherDriverUserId,
        page: 1,
        limit: 20,
      });
      expect(otherSummary.payableBalanceMinor).toBe('0');
      expect(otherSummary.grossEarningsMinor).toBe('0');
      expect(otherSummary.transactions).toEqual([]);
      expect(otherSummary.settlements).toEqual([]);
    });

    it('enforces privacy-safe passenger details before/after booking acceptance and denies unrelated drivers', async () => {
      const beforeAccept = await bookingsService.listDriverBookingRequests(driverUserId, {
        page: 1,
        limit: 10,
      });
      const pendingBooking = beforeAccept.items.find((item) => item.id === bookingId);
      expect(pendingBooking?.status).toBe(BookingStatus.PENDING);
      expect(pendingBooking?.passenger).toEqual({
        displayName: 'Aarav M.',
        contactPhoneMasked: null,
      });

      await expect(
        bookingsService.acceptBooking({ userId: otherDriverUserId, metadata: {} }, bookingId),
      ).rejects.toBeInstanceOf(ForbiddenError);

      const accepted = await bookingsService.acceptBooking(
        { userId: driverUserId, metadata: {} },
        bookingId,
      );
      expect(accepted.status).toBe(BookingStatus.ACCEPTED);
      expect(accepted.passenger).toEqual({
        displayName: 'Aarav M.',
        contactPhoneMasked: '********4321',
      });
      expect(JSON.stringify(accepted)).not.toContain('9876504321');
      expect(JSON.stringify(accepted)).not.toContain(passengerUserId + '@');
    });
  },
);
