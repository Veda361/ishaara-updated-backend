import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/database.js';
import { connectRedis, disconnectRedis, redisClient } from '../../config/redis.js';
import {
  BookingStatus,
  ConversationStatus,
  DriverCategory,
  DriverOnboardingStatus,
  FuelType,
  GlobalRole,
  JourneyProviderType,
  JourneyStatus,
  NotificationDeliveryStatus,
  SosIncidentStatus,
  SosIncidentType,
  SupportTicketCategory,
  SupportTicketPriority,
  SupportTicketStatus,
  TrackingSessionStatus,
  VehicleCategory,
  VehicleOperationalStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import {
  processSosEscalationJob,
  processTrackingRetentionCleanup,
} from '../../jobs/workers/phase5-workers.js';
import { messagingService } from '../../modules/messaging/messaging.service.js';
import { notificationsService } from '../../modules/notifications/notifications.service.js';
import { ratingsService } from '../../modules/ratings/ratings.service.js';
import { sosService } from '../../modules/sos/sos.service.js';
import { supportService } from '../../modules/support/support.service.js';
import { trackingRedisStore } from '../../modules/tracking/tracking.store.js';
import { TrackingEtaService } from '../../modules/tracking/eta.service.js';
import { TrackingService } from '../../modules/tracking/tracking.service.js';
import { DevMockMapsProvider } from '../../providers/maps/routing-providers.js';
import { authorizeRoomJoin } from '../../realtime/socket-authorization.js';
import { createSocketServer } from '../../realtime/socket-server.js';
import { ConflictError, ForbiddenError } from '../../shared/errors/app-error.js';

const runPostgis = process.env['RUN_POSTGIS_TESTS'] === 'true';

describe.skipIf(!runPostgis)(
  'Phase 5 Real PostgreSQL, Redis & Socket.IO Adapter Integration Tests',
  () => {
    const suffix = Date.now();
    const createdUserIds: string[] = [];

    let driverUserId = '';
    let passengerUserId = '';
    let outsiderUserId = '';
    let staffUserId = '';
    let driverProfileId = '';
    let vehicleId = '';
    let journeyId = '';
    let bookingId = '';

    const trackingService = new TrackingService(
      trackingRedisStore,
      new TrackingEtaService(() => new DevMockMapsProvider('test'), trackingRedisStore),
    );

    beforeAll(async () => {
      if (redisClient.status === 'wait' || redisClient.status === 'close') {
        await connectRedis();
      }

      const [driverUser, passengerUser, outsiderUser, staffUser] = await Promise.all([
        prisma.user.create({
          data: {
            name: 'Phase5 Real Driver',
            email: `p5-drv-${suffix}@ishaara.test`,
            globalRole: GlobalRole.INDIVIDUAL_DRIVER,
          },
        }),
        prisma.user.create({
          data: {
            name: 'Phase5 Real Passenger',
            email: `p5-pas-${suffix}@ishaara.test`,
            globalRole: GlobalRole.PASSENGER,
          },
        }),
        prisma.user.create({
          data: {
            name: 'Phase5 Outsider',
            email: `p5-out-${suffix}@ishaara.test`,
            globalRole: GlobalRole.PASSENGER,
          },
        }),
        prisma.user.create({
          data: {
            name: 'Phase5 Safety Reviewer',
            email: `p5-staff-${suffix}@ishaara.test`,
            isPlatformReviewer: true,
          },
        }),
      ]);

      driverUserId = driverUser.id;
      passengerUserId = passengerUser.id;
      outsiderUserId = outsiderUser.id;
      staffUserId = staffUser.id;
      createdUserIds.push(driverUserId, passengerUserId, outsiderUserId, staffUserId);

      const driverProfile = await prisma.driverProfile.create({
        data: {
          userId: driverUserId,
          driverCategory: DriverCategory.INDIVIDUAL,
          isPlatformApproved: true,
          workflowStatus: WorkflowVerificationStatus.APPROVED,
          verificationStatus: VerificationStatus.VERIFIED,
          onboardingStatus: DriverOnboardingStatus.APPROVED,
        },
      });
      driverProfileId = driverProfile.id;

      const vehicle = await prisma.vehicle.create({
        data: {
          ownerDriverProfileId: driverProfileId,
          registrationNumber: `KA05P5${String(suffix).slice(-4)}`,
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
          vehicleId,
          providerType: JourneyProviderType.INDIVIDUAL,
          originLabel: 'Indiranagar',
          originLatitude: 12.9784,
          originLongitude: 77.6408,
          destinationLabel: 'Mysuru',
          destinationLatitude: 12.2958,
          destinationLongitude: 76.6394,
          routeGeoJson: {
            type: 'LineString',
            coordinates: [
              [77.6408, 12.9784],
              [77.1, 12.6],
              [76.6394, 12.2958],
            ],
          },
          routeDistanceMeters: 145_000,
          routeDurationSeconds: 9_600,
          departureTime: new Date(Date.now() + 3600_000),
          totalVehicleCapacity: 4,
          publishedSeats: 3,
          reservedSeats: 1,
          availableSeats: 2,
          farePerSeatMinor: 40_000,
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
          seatsRequested: 1,
          farePerSeatMinor: 40_000,
          subtotalMinor: 40_000,
          platformFeeMinor: 4_000,
          totalAmountMinor: 44_000,
          currency: 'INR',
          pickupLabel: 'Indiranagar',
          pickupLatitude: 12.9784,
          pickupLongitude: 77.6408,
          dropoffLabel: 'Mysuru',
          dropoffLatitude: 12.2958,
          dropoffLongitude: 76.6394,
          status: BookingStatus.CONFIRMED,
          confirmedAt: new Date(),
          idempotencyKey: `p5-book-${suffix}`,
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });
      bookingId = booking.id;
    });

    afterAll(async () => {
      if (journeyId) {
        await redisClient.del(`ishaara:tracking:latest:${journeyId}`).catch(() => undefined);
        await prisma.rating.deleteMany({ where: { journeyId } });
        await prisma.supportTicket.deleteMany({ where: { bookingId } });
        await prisma.sosIncident.deleteMany({ where: { journeyId } });
        await prisma.conversation.deleteMany({ where: { journeyId } });
        await prisma.driverLocationHistory.deleteMany({ where: { journeyId } });
        await prisma.journeyTrackingSession.deleteMany({ where: { journeyId } });
        await prisma.booking.deleteMany({ where: { id: bookingId } });
        await prisma.journeyOffer.deleteMany({ where: { id: journeyId } });
      }
      if (vehicleId) {
        await prisma.vehicle.deleteMany({ where: { id: vehicleId } });
      }
      if (driverProfileId) {
        await prisma.driverProfile.deleteMany({ where: { id: driverProfileId } });
      }
      if (createdUserIds.length > 0) {
        await prisma.notificationRecord.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await prisma.notificationPreference.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      await disconnectRedis().catch(() => undefined);
    });

    it('runs Socket.IO Redis adapter, room authorization, and end-to-end GPS tracking + ETA + retention cleanup', async () => {
      const httpServer = createServer();
      const socketHandle = await createSocketServer(httpServer, { enableRedisAdapter: true });

      try {
        // Lifecycle: start tracking + start journey
        const started = await trackingService.updateTrackingLifecycle({
          actorUserId: driverUserId,
          journeyId,
          input: { action: 'START_TRACKING' },
        });
        expect(started.status).toBe(TrackingSessionStatus.TRACKING_STARTED);

        const inProgress = await trackingService.updateTrackingLifecycle({
          actorUserId: driverUserId,
          journeyId,
          input: { action: 'START_JOURNEY' },
        });
        expect(inProgress.status).toBe(TrackingSessionStatus.JOURNEY_STARTED);

        // Driver ingests GPS ping -> persisted in Redis and PostgreSQL
        const tracked = await trackingService.ingestLocation({
          actorUserId: driverUserId,
          input: {
            journeyId,
            latitude: 12.95,
            longitude: 77.58,
            accuracyMeters: 10,
            speedKmh: 52,
            heading: 210,
          },
        });
        expect(tracked.latestLocation?.approximateEta?.isApproximate).toBe(true);

        const cachedRedis = await trackingRedisStore.getLatestLocation(journeyId);
        expect(cachedRedis?.latitude).toBe(12.95);

        // Authorized passenger reads live state + history
        const passengerState = await trackingService.getJourneyTrackingState(
          passengerUserId,
          journeyId,
        );
        expect(passengerState.latestLocation?.latitude).toBe(12.95);

        const history = await trackingService.getJourneyLocationHistory(
          passengerUserId,
          journeyId,
          { limit: 20 },
        );
        expect(history.length).toBeGreaterThanOrEqual(1);

        // Outsider is blocked from tracking reads
        await expect(
          trackingService.getJourneyTrackingState(outsiderUserId, journeyId),
        ).rejects.toThrow(ForbiddenError);

        // Socket.IO room checks against real DB
        const passengerJoin = await authorizeRoomJoin(
          {
            id: passengerUserId,
            email: '',
            emailVerified: true,
            name: 'P',
            phoneNumber: null,
            phoneNumberVerified: true,
            globalRole: GlobalRole.PASSENGER,
            accountStatus: 'ACTIVE',
            isActive: true,
            isPlatformReviewer: false,
          },
          `journey:${journeyId}`,
        );
        expect(passengerJoin.allowed).toBe(true);

        const outsiderJoin = await authorizeRoomJoin(
          {
            id: outsiderUserId,
            email: '',
            emailVerified: true,
            name: 'O',
            phoneNumber: null,
            phoneNumberVerified: true,
            globalRole: GlobalRole.PASSENGER,
            accountStatus: 'ACTIVE',
            isActive: true,
            isPlatformReviewer: false,
          },
          `journey:${journeyId}`,
        );
        expect(outsiderJoin.allowed).toBe(false);
      } finally {
        await socketHandle.close();
      }
    });

    it('verifies booking conversation receipts, SOS escalation, completed-only ratings, support internal notes & notification preferences', async () => {
      // 1. Messaging
      const conv = await messagingService.createOrGetConversation({
        actorUserId: passengerUserId,
        bookingId,
      });
      expect(conv.status).toBe(ConversationStatus.ACTIVE);

      const sent = await messagingService.sendMessage({
        actorUserId: passengerUserId,
        conversationId: conv.id,
        input: { body: 'On my way to pickup', idempotencyKey: `p5-msg-${suffix}` },
      });
      expect(sent.idempotentReplay).toBe(false);

      const driverMsgs = await messagingService.listMessages(driverUserId, conv.id, {
        page: 1,
        limit: 20,
      });
      expect(driverMsgs.items).toHaveLength(1);
      expect(driverMsgs.items[0]?.deliveryStatus).toBe('DELIVERED');

      const readRes = await messagingService.markConversationRead({
        actorUserId: driverUserId,
        conversationId: conv.id,
      });
      expect(readRes.updatedCount).toBe(1);

      await expect(
        messagingService.listMessages(outsiderUserId, conv.id, { page: 1, limit: 20 }),
      ).rejects.toThrow(ForbiddenError);

      // 2. SOS without GPS coordinates + auto-escalation worker + staff resolution
      const { incident } = await sosService.triggerSos({
        actorUserId: passengerUserId,
        input: {
          bookingId,
          incidentType: SosIncidentType.SECURITY_THREAT,
          description: 'Driver took unfamiliar detour',
          idempotencyKey: `p5-sos-${suffix}`,
        },
      });
      expect(incident.latitude).toBeNull();
      expect(incident.status).toBe(SosIncidentStatus.OPEN);

      const autoEsc = await processSosEscalationJob(incident.id);
      expect(autoEsc.escalated).toBe(true);

      const resolvedSos = await sosService.resolveIncident({
        actor: { userId: staffUserId, isPlatformReviewer: true },
        incidentId: incident.id,
        input: {
          resolutionNotes: 'Verified with both parties; route deviation cleared',
          isFalseAlarm: false,
        },
      });
      expect(resolvedSos.status).toBe(SosIncidentStatus.RESOLVED);

      const closedSos = await sosService.closeIncident({
        actor: { userId: staffUserId, isPlatformReviewer: true },
        incidentId: incident.id,
        input: { notes: 'Closing incident' },
      });
      expect(closedSos.status).toBe(SosIncidentStatus.CLOSED);

      // 3. Complete journey -> booking becomes COMPLETED -> passenger & driver rate each other
      const completedState = await trackingService.updateTrackingLifecycle({
        actorUserId: driverUserId,
        journeyId,
        input: { action: 'COMPLETE_JOURNEY' },
      });
      expect(completedState.status).toBe(TrackingSessionStatus.JOURNEY_COMPLETED);

      const rating1 = await ratingsService.createRating({
        actorUserId: passengerUserId,
        input: { bookingId, score: 5, reviewText: 'Safe ride' },
      });
      expect(rating1.score).toBe(5);

      await expect(
        ratingsService.createRating({
          actorUserId: passengerUserId,
          input: { bookingId, score: 4 },
        }),
      ).rejects.toThrow(ConflictError);

      const summary = await ratingsService.getUserRatingsSummary(driverUserId, {
        page: 1,
        limit: 10,
      });
      expect(summary.averageScore).toBe(5);
      expect(summary.totalRatings).toBe(1);

      // 4. Support ticket & internal note isolation
      const ticket = await supportService.createTicket({
        actorUserId: passengerUserId,
        input: {
          bookingId,
          category: SupportTicketCategory.SAFETY_INCIDENT,
          priority: SupportTicketPriority.HIGH,
          subject: 'Follow-up on route detour',
          description: 'Requesting safety team summary',
        },
      });
      await supportService.addInternalNote({
        actor: { userId: staffUserId, isPlatformReviewer: true },
        ticketId: ticket.id,
        input: { note: 'Internal review: GPS log inspected' },
      });

      const userTicketView = await supportService.getTicketDetail(
        { userId: passengerUserId, isPlatformReviewer: false },
        ticket.id,
      );
      expect('internalNotes' in userTicketView).toBe(false);

      const staffTicketView = await supportService.getTicketDetail(
        { userId: staffUserId, isPlatformReviewer: true },
        ticket.id,
      );
      expect(Array.isArray(staffTicketView.internalNotes)).toBe(true);
      expect(staffTicketView.internalNotes).toHaveLength(1);

      const resolvedTicket = await supportService.resolveTicket({
        actor: { userId: staffUserId, isPlatformReviewer: true },
        ticketId: ticket.id,
        input: { resolutionSummary: 'Safety check logged', closeImmediately: true },
      });
      expect(resolvedTicket.status).toBe(SupportTicketStatus.CLOSED);

      // 5. Notification preference respect + honest disabled email status + retention cleanup
      await notificationsService.updatePreferences(passengerUserId, {
        ratingReminders: false,
      });
      await notificationsService.dispatchUserNotification({
        userId: passengerUserId,
        eventType: 'RATING_REMINDER',
        title: 'Rate trip',
        body: 'Rate now',
        idempotencyKey: `p5-notif-skip-${suffix}`,
      });
      const skippedRec = await prisma.notificationRecord.findUniqueOrThrow({
        where: { idempotencyKey: `p5-notif-skip-${suffix}` },
      });
      expect(skippedRec.deliveryStatus).toBe(NotificationDeliveryStatus.SKIPPED_PREFERENCE);

      await notificationsService.dispatchUserNotification({
        userId: passengerUserId,
        eventType: 'SOS_RESOLVED',
        title: 'SOS closed',
        body: 'Closed',
        idempotencyKey: `p5-notif-sos-${suffix}`,
        sendEmailIfEnabled: true,
      });
      const emailSkippedRec = await prisma.notificationRecord.findUniqueOrThrow({
        where: { idempotencyKey: `p5-notif-sos-${suffix}:email` },
      });
      expect(emailSkippedRec.deliveryStatus).toBe(NotificationDeliveryStatus.SKIPPED_DISABLED);

      // Expire history point and verify cleanup deletes it
      await prisma.driverLocationHistory.updateMany({
        where: { journeyId },
        data: { expiresAt: new Date(Date.now() - 10_000) },
      });
      const cleanup = await processTrackingRetentionCleanup();
      expect(cleanup.deletedHistoryCount).toBeGreaterThanOrEqual(1);
    });
  },
);
