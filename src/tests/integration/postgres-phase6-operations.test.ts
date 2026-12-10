import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/database.js';
import { connectRedis, disconnectRedis, redisClient } from '../../config/redis.js';
import {
  AgencyOperationalStatus,
  AgencyRole,
  BookingStatus,
  DevicePlatform,
  DiscrepancyResolutionStatus,
  DriverCategory,
  DriverOnboardingStatus,
  FuelType,
  GlobalRole,
  JourneyProviderType,
  JourneyStatus,
  LedgerAccountType,
  MembershipStatus,
  PaymentStatus,
  PlatformRole,
  ReconciliationStatus,
  SecurityAlertSeverity,
  SecurityAlertStatus,
  VehicleCategory,
  VehicleOperationalStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { adminService } from '../../modules/admin/admin.service.js';
import { analyticsService } from '../../modules/analytics/analytics.service.js';
import { featureFlagsService } from '../../modules/feature-flags/feature-flags.service.js';
import { ledgerService } from '../../modules/ledger/ledger.service.js';
import { notificationsService } from '../../modules/notifications/notifications.service.js';
import {
  operationalMonitoringService,
  publishWorkerHeartbeat,
} from '../../modules/operational-monitoring/operational-monitoring.service.js';
import { reconciliationService } from '../../modules/reconciliation/reconciliation.service.js';
import { securityOperationsService } from '../../modules/security-operations/security-operations.service.js';

const runPostgis = process.env['RUN_POSTGIS_TESTS'] === 'true';

describe.skipIf(!runPostgis)(
  'Phase 6 Real PostgreSQL, Ledger Immutability, Analytics, Redis & Worker Observability Tests',
  () => {
    const suffix = Date.now();
    const createdUserIds: string[] = [];
    const createdFlagKeys: string[] = [];

    let adminUserId = '';
    let financeUserId = '';
    let passengerUserId = '';
    let agencyOwnerId = '';
    let otherAgencyOwnerId = '';
    let agencyId = '';
    let otherAgencyId = '';
    let driverProfileId = '';
    let vehicleId = '';
    let journeyId = '';
    let bookingId = '';
    let paymentId = '';
    let tokenId = '';

    beforeAll(async () => {
      if (redisClient.status === 'wait' || redisClient.status === 'close') {
        await connectRedis();
      }

      const [adminUser, financeUser, passengerUser, agencyOwner, otherOwner] = await Promise.all([
        prisma.user.create({
          data: {
            name: 'Phase6 Admin',
            email: `p6-admin-${suffix}@ishaara.test`,
            globalRole: GlobalRole.PASSENGER,
          },
        }),
        prisma.user.create({
          data: {
            name: 'Phase6 Finance Op',
            email: `p6-fin-${suffix}@ishaara.test`,
            globalRole: GlobalRole.PASSENGER,
          },
        }),
        prisma.user.create({
          data: {
            name: 'Phase6 Passenger',
            email: `p6-pas-${suffix}@ishaara.test`,
            globalRole: GlobalRole.PASSENGER,
          },
        }),
        prisma.user.create({
          data: {
            name: 'Phase6 Agency Owner A',
            email: `p6-agA-${suffix}@ishaara.test`,
            globalRole: GlobalRole.INDIVIDUAL_DRIVER,
          },
        }),
        prisma.user.create({
          data: {
            name: 'Phase6 Agency Owner B',
            email: `p6-agB-${suffix}@ishaara.test`,
            globalRole: GlobalRole.INDIVIDUAL_DRIVER,
          },
        }),
      ]);

      adminUserId = adminUser.id;
      financeUserId = financeUser.id;
      passengerUserId = passengerUser.id;
      agencyOwnerId = agencyOwner.id;
      otherAgencyOwnerId = otherOwner.id;
      createdUserIds.push(
        adminUserId,
        financeUserId,
        passengerUserId,
        agencyOwnerId,
        otherAgencyOwnerId,
      );

      const [agencyA, agencyB, driver] = await Promise.all([
        prisma.agency.create({
          data: {
            name: `Phase6 Agency A ${suffix}`,
            slug: `p6-agency-a-${suffix}`,
            ownerId: agencyOwnerId,
            verificationStatus: VerificationStatus.VERIFIED,
            workflowStatus: WorkflowVerificationStatus.APPROVED,
            operationalStatus: AgencyOperationalStatus.ACTIVE,
            isActive: true,
          },
        }),
        prisma.agency.create({
          data: {
            name: `Phase6 Agency B ${suffix}`,
            slug: `p6-agency-b-${suffix}`,
            ownerId: otherAgencyOwnerId,
            verificationStatus: VerificationStatus.VERIFIED,
            workflowStatus: WorkflowVerificationStatus.APPROVED,
            operationalStatus: AgencyOperationalStatus.ACTIVE,
            isActive: true,
          },
        }),
        prisma.driverProfile.create({
          data: {
            userId: agencyOwnerId,
            driverCategory: DriverCategory.AGENCY,
            verificationStatus: VerificationStatus.VERIFIED,
            workflowStatus: WorkflowVerificationStatus.APPROVED,
            onboardingStatus: DriverOnboardingStatus.APPROVED,
            isPlatformApproved: true,
          },
        }),
      ]);

      agencyId = agencyA.id;
      otherAgencyId = agencyB.id;
      driverProfileId = driver.id;

      await prisma.agencyMembership.create({
        data: {
          agencyId,
          userId: agencyOwnerId,
          role: AgencyRole.AGENCY_OWNER,
          status: MembershipStatus.ACTIVE,
          isActive: true,
        },
      });

      const vehicle = await prisma.vehicle.create({
        data: {
          agencyId,
          ownerDriverProfileId: driverProfileId,
          registrationNumber: `KA05P6${String(suffix).slice(-4)}`,
          category: VehicleCategory.SEDAN,
          manufacturer: 'Honda',
          model: 'City',
          manufacturingYear: 2024,
          seatingCapacity: 4,
          fuelType: FuelType.PETROL,
          verificationStatus: WorkflowVerificationStatus.APPROVED,
          operationalStatus: VehicleOperationalStatus.ACTIVE,
        },
      });
      vehicleId = vehicle.id;

      const journey = await prisma.journeyOffer.create({
        data: {
          driverProfileId,
          agencyId,
          vehicleId,
          providerType: JourneyProviderType.AGENCY,
          originLabel: 'Origin A',
          originLatitude: 12.9716,
          originLongitude: 77.5946,
          destinationLabel: 'Destination B',
          destinationLatitude: 13.0827,
          destinationLongitude: 80.2707,
          departureTime: new Date(Date.now() + 3_600_000),
          totalVehicleCapacity: 4,
          publishedSeats: 3,
          reservedSeats: 1,
          availableSeats: 2,
          farePerSeatMinor: 100_000,
          currency: 'INR',
          status: JourneyStatus.PUBLISHED,
          publishedAt: new Date(),
        },
      });
      journeyId = journey.id;

      const booking = await prisma.booking.create({
        data: {
          journeyId,
          passengerUserId,
          agencyId,
          seatsRequested: 1,
          farePerSeatMinor: 100_000,
          subtotalMinor: 100_000,
          platformFeeMinor: 10_000,
          totalAmountMinor: 110_000,
          currency: 'INR',
          pickupLabel: 'Pickup A',
          pickupLatitude: 12.9716,
          pickupLongitude: 77.5946,
          dropoffLabel: 'Dropoff B',
          dropoffLatitude: 13.0827,
          dropoffLongitude: 80.2707,
          idempotencyKey: `booking-p6-${suffix}`,
          status: BookingStatus.CONFIRMED,
          expiresAt: new Date(Date.now() + 900_000),
          confirmedAt: new Date(),
        },
      });
      bookingId = booking.id;

      const payment = await prisma.paymentTransaction.create({
        data: {
          bookingId,
          passengerUserId,
          providerName: 'razorpay',
          providerOrderId: `order_p6_${suffix}`,
          providerPaymentId: `pay_p6_${suffix}`,
          amountMinorUnits: 110_000,
          currency: 'INR',
          status: PaymentStatus.CAPTURED,
          isMock: false,
          idempotencyKey: `pay-p6-${suffix}`,
          capturedAt: new Date(),
        },
      });
      paymentId = payment.id;

      await ledgerService.recordPaymentCaptureJournal({
        paymentId,
        bookingId,
        currency: 'INR',
        driverUserId: agencyOwnerId,
        agencyId,
        split: {
          totalAmountMinor: 110_000,
          platformRevenueMinor: 10_000,
          agencyCommissionMinor: 15_000,
          driverEarningsMinor: 85_000,
        },
      });
    });

    afterAll(async () => {
      if (createdFlagKeys.length > 0) {
        await prisma.featureFlag.deleteMany({ where: { key: { in: createdFlagKeys } } });
      }
      if (bookingId) {
        const journals = await prisma.ledgerJournalEntry.findMany({
          where: {
            OR: [{ referenceId: paymentId }, { referenceType: 'RECONCILIATION_ADJUSTMENT' }],
          },
          select: { id: true },
        });
        const jIds = journals.map((j) => j.id);
        await prisma.reconciliationDiscrepancy.deleteMany({});
        await prisma.financialReconciliation.deleteMany({});
        if (jIds.length > 0) {
          await prisma.ledgerEntry.deleteMany({ where: { journalEntryId: { in: jIds } } });
          await prisma.ledgerJournalEntry.deleteMany({ where: { id: { in: jIds } } });
        }
        await prisma.paymentTransaction.deleteMany({ where: { bookingId } });
        await prisma.booking.deleteMany({ where: { id: bookingId } });
      }
      if (journeyId) {
        await prisma.journeyOffer.deleteMany({ where: { id: journeyId } });
      }
      if (vehicleId) {
        await prisma.vehicle.deleteMany({ where: { id: vehicleId } });
      }
      const agencyIds = [agencyId, otherAgencyId].filter(Boolean);
      if (createdUserIds.length > 0 || agencyIds.length > 0) {
        await prisma.ledgerAccount.deleteMany({
          where: {
            OR: [
              ...(createdUserIds.length > 0 ? [{ ownerUserId: { in: createdUserIds } }] : []),
              ...(agencyIds.length > 0 ? [{ agencyId: { in: agencyIds } }] : []),
            ],
          },
        });
      }
      if (agencyIds.length > 0) {
        await prisma.agencyMembership.deleteMany({
          where: { agencyId: { in: agencyIds } },
        });
        await prisma.agency.deleteMany({
          where: { id: { in: agencyIds } },
        });
      }
      if (driverProfileId) {
        await prisma.driverProfile.deleteMany({ where: { id: driverProfileId } });
      }
      if (createdUserIds.length > 0) {
        await prisma.adminActionLog.deleteMany({ where: { actorUserId: { in: createdUserIds } } });
        await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      await disconnectRedis();
    });

    it('verifies PostgreSQL role assignments, immutable ledger trigger, reconciliation with compensating journal, and SQL analytics', async () => {
      const adminActor = { userId: adminUserId, actorRole: 'PLATFORM_ADMIN' };
      const finActor = { userId: financeUserId, actorRole: 'FINANCE_OPERATOR' };

      // 1. Assign & verify FINANCE_OPERATOR role in DB
      const assignment = await adminService.assignPlatformRole(adminActor, {
        userId: financeUserId,
        role: PlatformRole.FINANCE_OPERATOR,
        permissions: [],
        reason: 'Assign finance operator permissions for test',
      });
      expect(assignment.isActive).toBe(true);

      // 2. Database trigger enforces update immutability on ledger_entries
      const existingEntry = await prisma.ledgerEntry.findFirst({
        where: { journalEntry: { referenceId: paymentId } },
      });
      expect(existingEntry).not.toBeNull();
      if (!existingEntry) {
        throw new Error('Expected existing ledger entry');
      }
      await expect(
        prisma.$executeRaw`UPDATE "ledger_entries" SET "amountMinorUnits" = 999999 WHERE "id" = ${existingEntry.id}::uuid`,
      ).rejects.toThrow(/append-only/i);

      // 3. Run reconciliation detecting gateway discrepancy + post balanced compensating journal
      const periodStart = new Date(Date.now() - 3_600_000).toISOString();
      const periodEnd = new Date(Date.now() + 3_600_000).toISOString();
      const recon = await reconciliationService.runReconciliation(finActor, {
        providerName: 'razorpay',
        currency: 'INR',
        periodStart,
        periodEnd,
        gatewayTransactions: [
          {
            providerOrderId: `order_p6_${suffix}`,
            providerPaymentId: `pay_p6_${suffix}`,
            amountMinorUnits: 109_500, // 500 minor mismatch
            currency: 'INR',
            status: 'captured',
          },
          {
            providerOrderId: `order_orphan_${suffix}`,
            amountMinorUnits: 5_000,
            currency: 'INR',
            status: 'captured',
          },
        ],
        summaryNotes: 'Phase 6 real PG reconciliation check',
      });

      expect(recon.status).toBe(ReconciliationStatus.DISCREPANCIES_FOUND);
      expect(recon.discrepancyCount).toBe(2);

      await ledgerService.ensureAccount({
        code: 'REFUND_RESERVE:INR',
        name: 'Refund Reserve (INR)',
        accountType: LedgerAccountType.REFUND_RESERVE,
        currency: 'INR',
      });

      const mismatch = recon.discrepancies.find((d) => d.discrepancyType === 'AMOUNT_MISMATCH');
      expect(mismatch).toBeDefined();
      if (!mismatch) {
        throw new Error('Expected AMOUNT_MISMATCH discrepancy');
      }
      const resolved = await reconciliationService.resolveDiscrepancy(finActor, mismatch.id, {
        resolutionStatus: DiscrepancyResolutionStatus.RESOLVED_COMPENSATED,
        resolutionNotes: 'Post compensating ledger adjustment for 500 minor gateway delta',
        compensatingAdjustment: {
          debitAccountCode: 'PLATFORM_REVENUE:INR',
          creditAccountCode: 'REFUND_RESERVE:INR',
          amountMinorUnits: 500,
          description: 'Gateway fee rounding adjustment',
        },
      });
      expect(resolved.resolutionStatus).toBe(DiscrepancyResolutionStatus.RESOLVED_COMPENSATED);
      expect(resolved.compensatingJournalEntryId).not.toBeNull();
      if (!resolved.compensatingJournalEntryId) {
        throw new Error('Expected compensatingJournalEntryId');
      }

      // Verify journal entry sums debits == credits
      const compLines = await prisma.ledgerEntry.findMany({
        where: { journalEntryId: resolved.compensatingJournalEntryId },
      });
      const debitSum = compLines
        .filter((l) => l.direction === 'DEBIT')
        .reduce((acc, l) => acc + l.amountMinorUnits, 0n);
      const creditSum = compLines
        .filter((l) => l.direction === 'CREDIT')
        .reduce((acc, l) => acc + l.amountMinorUnits, 0n);
      expect(debitSum).toBe(500n);
      expect(creditSum).toBe(500n);

      // 4. SQL Analytics accuracy + Agency tenant isolation
      const overview = await analyticsService.getPlatformAnalyticsOverview({
        timezone: 'Asia/Kolkata',
        currency: 'INR',
      });
      expect(overview.financials.grossBookingValueMinor).toBeGreaterThanOrEqual(110_000);
      expect(overview.financials.platformCommissionRevenueMinor).toBeGreaterThanOrEqual(10_000);

      const agencyASummary = await analyticsService.getTenantSafeAgencyAnalytics(agencyId, {
        timezone: 'UTC',
        currency: 'INR',
      });
      const agencyBSummary = await analyticsService.getTenantSafeAgencyAnalytics(otherAgencyId, {
        timezone: 'UTC',
        currency: 'INR',
      });
      expect(agencyASummary.bookings.grossBookingValueMinor).toBe(110_000);
      expect(agencyBSummary.bookings.grossBookingValueMinor).toBe(0);
    });

    it('verifies push device token ownership/masking, feature flags, Redis worker heartbeat & security retention sweep', async () => {
      // 1. Device token security (masked preview returned; another user cannot revoke)
      const registered = await notificationsService.registerDeviceToken({
        userId: passengerUserId,
        input: {
          platform: DevicePlatform.ANDROID,
          deviceToken: `fcm-real-secret-token-${suffix}-9876`,
          deviceLabel: 'Test Phone',
        },
      });
      tokenId = registered.id;
      expect(registered.tokenPreview).toBe('***9876');

      await expect(
        notificationsService.revokeDeviceToken({ userId: adminUserId, tokenId }),
      ).rejects.toThrow();

      const revoked = await notificationsService.revokeDeviceToken({
        userId: passengerUserId,
        tokenId,
      });
      expect(revoked.isActive).toBe(false);

      // 2. Feature flag persistence & audit log
      const flagKey = `P6_FLAG_${suffix}`;
      createdFlagKeys.push(flagKey);
      const savedFlag = await featureFlagsService.upsertFlag(
        { userId: adminUserId, actorRole: 'PLATFORM_ADMIN' },
        flagKey,
        {
          description: 'Test Phase 6 flag',
          enabled: true,
          rolloutPercentage: 100,
          reason: 'Verify PostgreSQL persistence and audit trail',
        },
      );
      expect(savedFlag.enabled).toBe(true);
      expect(await featureFlagsService.isFlagEnabled(flagKey)).toBe(true);

      // 3. Redis worker heartbeat + snapshot persistence
      const hb = await publishWorkerHeartbeat('worker');
      expect(typeof hb).toBe('string');
      const opsMetrics = await operationalMonitoringService.getOperationalMetrics();
      expect(opsMetrics.dependencies.postgres.status).toBe('up');
      expect(opsMetrics.dependencies.redis.status).toBe('up');
      expect(opsMetrics.workerHeartbeats.length).toBeGreaterThanOrEqual(1);

      const snapshot = await operationalMonitoringService.recordOperationalSnapshot();
      expect(snapshot.serviceRole).toBeDefined();

      // 4. Security alert retention sweep cleans expired resolved alerts only
      const expiredAlert = await prisma.securityAlert.create({
        data: {
          alertType: 'OLD_TEST_ALERT',
          severity: SecurityAlertSeverity.LOW,
          status: SecurityAlertStatus.RESOLVED,
          summary: 'Expired resolved alert',
          expiresAt: new Date(Date.now() - 10_000),
        },
      });

      const openAlert = await prisma.securityAlert.create({
        data: {
          alertType: 'ACTIVE_TEST_ALERT',
          severity: SecurityAlertSeverity.HIGH,
          status: SecurityAlertStatus.OPEN,
          summary: 'Still open alert',
          expiresAt: new Date(Date.now() - 10_000),
        },
      });

      const sweep = await securityOperationsService.runRetentionSweep({
        dryRun: false,
        actorUserId: adminUserId,
        actorRole: 'PLATFORM_ADMIN',
      });
      expect(sweep.deletedSecurityAlerts).toBeGreaterThanOrEqual(1);

      expect(await prisma.securityAlert.findUnique({ where: { id: expiredAlert.id } })).toBeNull();
      expect(await prisma.securityAlert.findUnique({ where: { id: openAlert.id } })).not.toBeNull();

      await prisma.securityAlert.delete({ where: { id: openAlert.id } });
      await prisma.operationalMetricSnapshot.delete({ where: { id: snapshot.id } });
    });
  },
);
