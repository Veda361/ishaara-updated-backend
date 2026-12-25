import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import {
  AccountStatus,
  AgencyRole,
  BookingStatus,
  DriverOnboardingStatus,
  JourneyStatus,
  TrackingSessionStatus,
  VerificationStatus,
} from '../../generated/prisma/enums.js';
import { enqueueUserNotificationDispatch } from '../../jobs/producers/phase5-jobs.js';
import { haversineDistanceMeters } from '../../providers/maps/geojson.js';
import { REALTIME_EVENTS } from '../../realtime/events/event-contracts.js';
import { phase5RealtimePublisher } from '../../realtime/publishers/phase5-events.publisher.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors/app-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import { journeySearchCache } from '../journey-discovery/journey-cache.service.js';
import { trackingEtaService, type TrackingEtaService } from './eta.service.js';
import type {
  IngestLocationBody,
  TrackingHistoryQuery,
  TrackingLifecycleBody,
} from './tracking.schema.js';
import { trackingRedisStore, type TrackingRedisStore } from './tracking.store.js';
import type {
  JourneyTrackingStateDto,
  LiveLocationSnapshot,
  LocationHistoryPointDto,
} from './tracking.types.js';

const MAX_FUTURE_DRIFT_SECONDS = 60;
const MAX_IMPLAUSIBLE_GROUND_SPEED_KMH = 220;

export function assertLocationAccuracyAcceptable(
  accuracyMeters: number | undefined,
  maxAccuracyMeters: number = env.TRACKING_MAX_ACCURACY_METERS,
): void {
  if (accuracyMeters === undefined) {
    return;
  }
  if (!Number.isFinite(accuracyMeters) || accuracyMeters <= 0) {
    throw new BadRequestError(
      'Location accuracy metadata must be a positive finite distance in meters',
      [],
      'INVALID_LOCATION_ACCURACY',
    );
  }
  if (accuracyMeters > maxAccuracyMeters) {
    throw new BadRequestError(
      `Location accuracy (${Math.round(accuracyMeters)}m) exceeds the maximum allowed ${maxAccuracyMeters}m for live route tracking`,
      [],
      'LOW_ACCURACY_LOCATION_REJECTED',
    );
  }
}

export function pickNewestLocationSnapshot(
  redisSnapshot: LiveLocationSnapshot | null,
  dbSnapshot: LiveLocationSnapshot | null,
): LiveLocationSnapshot | null {
  if (!redisSnapshot) {
    return dbSnapshot;
  }
  if (!dbSnapshot) {
    return redisSnapshot;
  }

  const redisTimeMs = Date.parse(redisSnapshot.recordedAt);
  const dbTimeMs = Date.parse(dbSnapshot.recordedAt);
  if (Number.isNaN(redisTimeMs)) {
    return dbSnapshot;
  }
  if (Number.isNaN(dbTimeMs)) {
    return redisSnapshot;
  }

  if (dbTimeMs > redisTimeMs) {
    return dbSnapshot;
  }
  if (redisTimeMs > dbTimeMs) {
    return redisSnapshot;
  }

  const redisUpdatedMs = Date.parse(redisSnapshot.updatedAt);
  const dbUpdatedMs = Date.parse(dbSnapshot.updatedAt);
  if (!Number.isNaN(dbUpdatedMs) && !Number.isNaN(redisUpdatedMs) && dbUpdatedMs > redisUpdatedMs) {
    return dbSnapshot;
  }
  return redisSnapshot;
}

export function assertLocationTimestampFreshness(
  recordedAt: Date,
  now: Date = new Date(),
  maxStaleSeconds: number = env.TRACKING_MAX_STALE_SECONDS,
): void {
  const diffMs = now.getTime() - recordedAt.getTime();
  if (diffMs < -MAX_FUTURE_DRIFT_SECONDS * 1000) {
    throw new BadRequestError(
      'Location timestamp cannot be far in the future',
      [],
      'INVALID_LOCATION_TIMESTAMP',
    );
  }
  if (diffMs > maxStaleSeconds * 1000) {
    throw new BadRequestError(
      `Location update is stale (older than ${maxStaleSeconds}s)`,
      [],
      'STALE_LOCATION_UPDATE',
    );
  }
}

export function assertMovementConsistency(
  previous: { latitude: number; longitude: number; recordedAt: Date } | null,
  next: { latitude: number; longitude: number; recordedAt: Date },
): void {
  if (!previous) {
    return;
  }

  const elapsedSeconds = (next.recordedAt.getTime() - previous.recordedAt.getTime()) / 1000;
  if (elapsedSeconds < 0) {
    throw new BadRequestError(
      'Location update timestamp precedes previously recorded update',
      [],
      'OUT_OF_ORDER_LOCATION',
    );
  }

  const distanceMeters = haversineDistanceMeters(
    { latitude: previous.latitude, longitude: previous.longitude },
    { latitude: next.latitude, longitude: next.longitude },
  );

  // Allow small GPS jitter (<= 250m) even on rapid updates; block large high-speed teleport jumps
  if (distanceMeters > 500) {
    const effectiveSeconds = Math.max(elapsedSeconds, 1);
    const impliedSpeedKmh = distanceMeters / 1000 / (effectiveSeconds / 3600);
    if (impliedSpeedKmh > MAX_IMPLAUSIBLE_GROUND_SPEED_KMH) {
      throw new BadRequestError(
        'Location jump exceeds plausible ground vehicle speed',
        [],
        'LOCATION_SPOOFING_SUSPECTED',
      );
    }
  }
}

export class TrackingService {
  constructor(
    private readonly store: TrackingRedisStore = trackingRedisStore,
    private readonly etaService: TrackingEtaService = trackingEtaService,
  ) {}

  private computeSessionExpiry(now: Date = new Date()): Date {
    return new Date(now.getTime() + env.TRACKING_HISTORY_RETENTION_DAYS * 86_400_000);
  }

  private async verifyAuthorizedParticipant(
    actorUserId: string,
    journeyId: string,
  ): Promise<{
    journeyId: string;
    role: 'DRIVER' | 'PASSENGER' | 'AGENCY_ADMIN';
  }> {
    const journey = await prisma.journeyOffer.findUnique({
      where: { id: journeyId },
      select: {
        id: true,
        agencyId: true,
        driverProfile: { select: { userId: true } },
      },
    });

    if (!journey) {
      throw new NotFoundError('Journey not found', 'JOURNEY_NOT_FOUND');
    }

    if (journey.driverProfile.userId === actorUserId) {
      return { journeyId: journey.id, role: 'DRIVER' };
    }

    if (journey.agencyId) {
      const agencyAdmin = await prisma.agencyMembership.findFirst({
        where: {
          agencyId: journey.agencyId,
          userId: actorUserId,
          isActive: true,
          role: { in: [AgencyRole.AGENCY_OWNER, AgencyRole.AGENCY_MANAGER] },
          agency: { isActive: true },
        },
        select: { id: true },
      });
      if (agencyAdmin) {
        return { journeyId: journey.id, role: 'AGENCY_ADMIN' };
      }
    }

    const eligibleBooking = await prisma.booking.findFirst({
      where: {
        journeyId: journey.id,
        passengerUserId: actorUserId,
        status: {
          in: [BookingStatus.ACCEPTED, BookingStatus.CONFIRMED, BookingStatus.COMPLETED],
        },
      },
      select: { id: true },
    });

    if (eligibleBooking) {
      return { journeyId: journey.id, role: 'PASSENGER' };
    }

    throw new ForbiddenError(
      'You are not authorized to access tracking for this journey',
      'TRACKING_ACCESS_DENIED',
    );
  }

  private async loadOwnedEligibleJourney(actorUserId: string, journeyId: string) {
    const journey = await prisma.journeyOffer.findUnique({
      where: { id: journeyId },
      include: {
        driverProfile: {
          include: { user: { select: { id: true, accountStatus: true } } },
        },
        bookings: {
          where: {
            status: {
              in: [BookingStatus.CONFIRMED, BookingStatus.ACCEPTED, BookingStatus.COMPLETED],
            },
          },
          select: { id: true, passengerUserId: true, status: true },
        },
      },
    });

    if (!journey) {
      throw new NotFoundError('Journey not found', 'JOURNEY_NOT_FOUND');
    }

    if (journey.driverProfile.userId !== actorUserId) {
      throw new ForbiddenError(
        'Drivers can only track or publish locations for their own journeys',
        'TRACKING_OWNERSHIP_REQUIRED',
      );
    }

    if (journey.driverProfile.user.accountStatus !== AccountStatus.ACTIVE) {
      throw new ForbiddenError('Driver account is not active', 'ACCOUNT_NOT_ACTIVE');
    }

    if (
      journey.driverProfile.verificationStatus !== VerificationStatus.VERIFIED ||
      journey.driverProfile.onboardingStatus !== DriverOnboardingStatus.APPROVED
    ) {
      throw new ForbiddenError('Driver is not approved', 'DRIVER_NOT_APPROVED');
    }

    if (
      journey.status !== JourneyStatus.PUBLISHED &&
      journey.status !== JourneyStatus.FULL &&
      journey.status !== JourneyStatus.IN_PROGRESS
    ) {
      throw new ConflictError(
        `Tracking is not permitted when journey status is ${journey.status}`,
        'JOURNEY_NOT_TRACKABLE',
      );
    }

    return journey;
  }

  async ingestLocation(params: {
    actorUserId: string;
    input: IngestLocationBody;
    requestId?: string;
    ipAddress?: string;
  }): Promise<JourneyTrackingStateDto> {
    const now = new Date();
    const recordedAt = params.input.recordedAt ? new Date(params.input.recordedAt) : now;
    assertLocationTimestampFreshness(recordedAt, now);
    assertLocationAccuracyAcceptable(params.input.accuracyMeters);

    const journey = await this.loadOwnedEligibleJourney(params.actorUserId, params.input.journeyId);

    const cachedPrev = await this.store.getLatestLocation(journey.id);
    const existingSession = await prisma.journeyTrackingSession.findUnique({
      where: { journeyId: journey.id },
    });

    if (existingSession?.status === TrackingSessionStatus.TRACKING_STOPPED) {
      throw new ConflictError(
        'Tracking has been stopped for this journey',
        'TRACKING_ALREADY_STOPPED',
      );
    }

    const dbPrevSnapshot: LiveLocationSnapshot | null =
      existingSession &&
      existingSession.lastLatitude !== null &&
      existingSession.lastLongitude !== null &&
      existingSession.lastLocationAt !== null
        ? {
            journeyId: existingSession.journeyId,
            driverProfileId: existingSession.driverProfileId,
            latitude: existingSession.lastLatitude,
            longitude: existingSession.lastLongitude,
            accuracyMeters: existingSession.lastAccuracyMeters,
            speedKmh: existingSession.lastSpeedKmh,
            heading: existingSession.lastHeading,
            recordedAt: existingSession.lastLocationAt.toISOString(),
            updatedAt: existingSession.updatedAt.toISOString(),
            approximateEta: null,
          }
        : null;

    const newestPrevSnapshot = pickNewestLocationSnapshot(cachedPrev, dbPrevSnapshot);
    const previousPoint = newestPrevSnapshot
      ? {
          latitude: newestPrevSnapshot.latitude,
          longitude: newestPrevSnapshot.longitude,
          recordedAt: new Date(newestPrevSnapshot.recordedAt),
        }
      : null;

    assertMovementConsistency(previousPoint, {
      latitude: params.input.latitude,
      longitude: params.input.longitude,
      recordedAt,
    });

    const eta = await this.etaService.computeApproximateEta({
      journeyId: journey.id,
      current: { latitude: params.input.latitude, longitude: params.input.longitude },
      destination: {
        latitude: journey.destinationLatitude,
        longitude: journey.destinationLongitude,
      },
      routeGeoJson: journey.routeGeoJson,
      baseRouteDistanceMeters: journey.routeDistanceMeters,
      baseRouteDurationSeconds: journey.routeDurationSeconds,
      ...(params.input.speedKmh !== undefined ? { speedKmh: params.input.speedKmh } : {}),
    });

    const expiresAt = this.computeSessionExpiry(now);
    const isNewSession = existingSession === null;
    const shouldPersistDb =
      isNewSession ||
      (await this.store.shouldPersistHistoryPoint(journey.id, recordedAt.getTime()));

    const nextStatus =
      existingSession?.status === TrackingSessionStatus.JOURNEY_STARTED ||
      existingSession?.status === TrackingSessionStatus.JOURNEY_ARRIVED
        ? existingSession.status
        : TrackingSessionStatus.LOCATION_UPDATED;

    const session = await prisma.$transaction(async (tx) => {
      const upserted = await tx.journeyTrackingSession.upsert({
        where: { journeyId: journey.id },
        create: {
          journeyId: journey.id,
          driverProfileId: journey.driverProfileId,
          agencyId: journey.agencyId,
          status: TrackingSessionStatus.LOCATION_UPDATED,
          lastLatitude: params.input.latitude,
          lastLongitude: params.input.longitude,
          lastAccuracyMeters: params.input.accuracyMeters ?? null,
          lastSpeedKmh: params.input.speedKmh ?? null,
          lastHeading: params.input.heading ?? null,
          lastLocationAt: recordedAt,
          remainingDistanceMeters: eta?.remainingDistanceMeters ?? null,
          estimatedDurationSeconds: eta?.estimatedDurationSeconds ?? null,
          estimatedArrivalAt: eta ? new Date(eta.estimatedArrivalAt) : null,
          etaIsApproximate: true,
          startedAt: now,
          expiresAt,
        },
        update: {
          status: nextStatus,
          lastLatitude: params.input.latitude,
          lastLongitude: params.input.longitude,
          lastAccuracyMeters: params.input.accuracyMeters ?? null,
          lastSpeedKmh: params.input.speedKmh ?? null,
          lastHeading: params.input.heading ?? null,
          lastLocationAt: recordedAt,
          remainingDistanceMeters: eta?.remainingDistanceMeters ?? null,
          estimatedDurationSeconds: eta?.estimatedDurationSeconds ?? null,
          estimatedArrivalAt: eta ? new Date(eta.estimatedArrivalAt) : null,
          expiresAt,
        },
      });

      if (shouldPersistDb) {
        await tx.driverLocationHistory.create({
          data: {
            sessionId: upserted.id,
            journeyId: journey.id,
            driverProfileId: journey.driverProfileId,
            latitude: params.input.latitude,
            longitude: params.input.longitude,
            accuracyMeters: params.input.accuracyMeters ?? null,
            speedKmh: params.input.speedKmh ?? null,
            heading: params.input.heading ?? null,
            recordedAt,
            expiresAt,
          },
        });
      }

      return upserted;
    });

    const snapshot: LiveLocationSnapshot = {
      journeyId: journey.id,
      driverProfileId: journey.driverProfileId,
      latitude: params.input.latitude,
      longitude: params.input.longitude,
      accuracyMeters: params.input.accuracyMeters ?? null,
      speedKmh: params.input.speedKmh ?? null,
      heading: params.input.heading ?? null,
      recordedAt: recordedAt.toISOString(),
      updatedAt: now.toISOString(),
      approximateEta: eta,
    };

    await this.store.setLatestLocation(journey.id, snapshot);
    if (shouldPersistDb) {
      await this.store.markHistoryPointPersisted(journey.id, recordedAt.getTime());
    }

    phase5RealtimePublisher.emitDriverLocationUpdated({
      driverId: journey.driverProfileId,
      journeyId: journey.id,
      agencyId: journey.agencyId,
      latitude: params.input.latitude,
      longitude: params.input.longitude,
      ...(params.input.accuracyMeters !== undefined
        ? { accuracyMeters: params.input.accuracyMeters }
        : {}),
      ...(params.input.heading !== undefined ? { heading: params.input.heading } : {}),
      ...(params.input.speedKmh !== undefined ? { speedKmh: params.input.speedKmh } : {}),
      recordedAt: recordedAt.toISOString(),
      ...(eta ? { approximateEta: eta } : {}),
      ...(params.requestId ? { correlationId: params.requestId } : {}),
    });

    if (isNewSession) {
      await Promise.all(
        journey.bookings.map((b) =>
          enqueueUserNotificationDispatch({
            userId: b.passengerUserId,
            eventType: 'TRACKING_AVAILABLE',
            title: 'Live journey tracking available',
            body: `Driver location tracking is now live for journey ${journey.id}.`,
            idempotencyKey: `tracking-available:${journey.id}:${b.passengerUserId}`,
            metadata: { journeyId: journey.id, bookingId: b.id },
          }),
        ),
      );
    }

    return {
      sessionId: session.id,
      journeyId: session.journeyId,
      status: session.status,
      startedAt: session.startedAt.toISOString(),
      arrivedAt: session.arrivedAt ? session.arrivedAt.toISOString() : null,
      completedAt: session.completedAt ? session.completedAt.toISOString() : null,
      stoppedAt: session.stoppedAt ? session.stoppedAt.toISOString() : null,
      expiresAt: session.expiresAt.toISOString(),
      latestLocation: snapshot,
    };
  }

  async updateTrackingLifecycle(params: {
    actorUserId: string;
    journeyId: string;
    input: TrackingLifecycleBody;
    requestId?: string;
    ipAddress?: string;
  }): Promise<JourneyTrackingStateDto> {
    const journey = await this.loadOwnedEligibleJourney(params.actorUserId, params.journeyId);
    const now = new Date();
    const expiresAt = this.computeSessionExpiry(now);

    const statusMap: Record<TrackingLifecycleBody['action'], TrackingSessionStatus> = {
      START_TRACKING: TrackingSessionStatus.TRACKING_STARTED,
      START_JOURNEY: TrackingSessionStatus.JOURNEY_STARTED,
      MARK_ARRIVED: TrackingSessionStatus.JOURNEY_ARRIVED,
      COMPLETE_JOURNEY: TrackingSessionStatus.JOURNEY_COMPLETED,
      STOP_TRACKING: TrackingSessionStatus.TRACKING_STOPPED,
    };

    const eventMap = {
      START_TRACKING: REALTIME_EVENTS.JOURNEY_TRACKING_STARTED,
      START_JOURNEY: REALTIME_EVENTS.JOURNEY_STARTED,
      MARK_ARRIVED: REALTIME_EVENTS.JOURNEY_ARRIVED,
      COMPLETE_JOURNEY: REALTIME_EVENTS.JOURNEY_COMPLETED,
      STOP_TRACKING: REALTIME_EVENTS.JOURNEY_TRACKING_STOPPED,
    } as const;

    const targetStatus = statusMap[params.input.action];

    const session = await prisma.$transaction(async (tx) => {
      const existing = await tx.journeyTrackingSession.findUnique({
        where: { journeyId: journey.id },
      });

      if (
        existing?.status === TrackingSessionStatus.JOURNEY_COMPLETED &&
        params.input.action !== 'STOP_TRACKING'
      ) {
        throw new ConflictError(
          'Journey tracking is already completed',
          'INVALID_TRACKING_TRANSITION',
        );
      }

      if (params.input.action === 'START_JOURNEY') {
        await tx.journeyOffer.update({
          where: { id: journey.id },
          data: { status: JourneyStatus.IN_PROGRESS },
        });
      } else if (params.input.action === 'COMPLETE_JOURNEY') {
        await tx.journeyOffer.update({
          where: { id: journey.id },
          data: { status: JourneyStatus.COMPLETED },
        });

        const confirmedBookings = await tx.booking.findMany({
          where: { journeyId: journey.id, status: BookingStatus.CONFIRMED },
          select: { id: true },
        });
        if (confirmedBookings.length > 0) {
          await tx.booking.updateMany({
            where: { journeyId: journey.id, status: BookingStatus.CONFIRMED },
            data: { status: BookingStatus.COMPLETED, completedAt: now },
          });
          await tx.bookingStatusHistory.createMany({
            data: confirmedBookings.map((b) => ({
              bookingId: b.id,
              fromStatus: BookingStatus.CONFIRMED,
              toStatus: BookingStatus.COMPLETED,
              actorUserId: params.actorUserId,
              reason: 'Parent journey marked completed by driver',
            })),
          });
        }
      }

      const upserted = await tx.journeyTrackingSession.upsert({
        where: { journeyId: journey.id },
        create: {
          journeyId: journey.id,
          driverProfileId: journey.driverProfileId,
          agencyId: journey.agencyId,
          status: targetStatus,
          startedAt: now,
          ...(params.input.action === 'MARK_ARRIVED' ? { arrivedAt: now } : {}),
          ...(params.input.action === 'COMPLETE_JOURNEY' ? { completedAt: now } : {}),
          ...(params.input.action === 'STOP_TRACKING' ? { stoppedAt: now } : {}),
          expiresAt,
        },
        update: {
          status: targetStatus,
          ...(params.input.action === 'MARK_ARRIVED' ? { arrivedAt: now } : {}),
          ...(params.input.action === 'COMPLETE_JOURNEY' ? { completedAt: now } : {}),
          ...(params.input.action === 'STOP_TRACKING' ? { stoppedAt: now } : {}),
          expiresAt,
        },
      });

      await recordAuditLog(
        {
          actorId: params.actorUserId,
          agencyId: journey.agencyId,
          action: `tracking.${params.input.action.toLowerCase()}`,
          entityType: 'JourneyTrackingSession',
          entityId: upserted.id,
          metadata: { journeyId: journey.id, status: targetStatus },
          ipAddress: params.ipAddress ?? null,
          requestId: params.requestId ?? null,
        },
        tx,
      );

      return upserted;
    });

    if (params.input.action === 'START_JOURNEY' || params.input.action === 'COMPLETE_JOURNEY') {
      await journeySearchCache.invalidateSearchCache();
    }

    phase5RealtimePublisher.emitJourneyTrackingLifecycle({
      event: eventMap[params.input.action],
      journeyId: journey.id,
      driverId: journey.driverProfileId,
      agencyId: journey.agencyId,
      timestamp: now.toISOString(),
      ...(params.requestId ? { correlationId: params.requestId } : {}),
    });

    if (
      params.input.action === 'START_JOURNEY' ||
      params.input.action === 'MARK_ARRIVED' ||
      params.input.action === 'COMPLETE_JOURNEY'
    ) {
      const notificationEvent =
        params.input.action === 'START_JOURNEY'
          ? 'JOURNEY_STARTED'
          : params.input.action === 'MARK_ARRIVED'
            ? 'JOURNEY_ARRIVED'
            : 'JOURNEY_COMPLETED';

      await Promise.all(
        journey.bookings.flatMap((b) => {
          const dispatches = [
            enqueueUserNotificationDispatch({
              userId: b.passengerUserId,
              eventType: notificationEvent,
              title: `Journey update: ${notificationEvent.replace('_', ' ')}`,
              body: `Your journey ${journey.id} status changed to ${notificationEvent}.`,
              idempotencyKey: `${notificationEvent.toLowerCase()}:${journey.id}:${b.id}`,
              metadata: { journeyId: journey.id, bookingId: b.id },
              sendEmailIfEnabled: true,
            }),
          ];

          if (params.input.action === 'COMPLETE_JOURNEY') {
            dispatches.push(
              enqueueUserNotificationDispatch({
                userId: b.passengerUserId,
                eventType: 'RATING_REMINDER',
                title: 'Rate your completed trip',
                body: 'Share feedback for your driver on ISHAARA.',
                idempotencyKey: `rating-reminder:${b.id}`,
                metadata: { bookingId: b.id, journeyId: journey.id },
              }),
            );
          }
          return dispatches;
        }),
      );
    }

    const latestLocation = await this.store.getLatestLocation(journey.id);

    return {
      sessionId: session.id,
      journeyId: session.journeyId,
      status: session.status,
      startedAt: session.startedAt.toISOString(),
      arrivedAt: session.arrivedAt ? session.arrivedAt.toISOString() : null,
      completedAt: session.completedAt ? session.completedAt.toISOString() : null,
      stoppedAt: session.stoppedAt ? session.stoppedAt.toISOString() : null,
      expiresAt: session.expiresAt.toISOString(),
      latestLocation,
    };
  }

  async getJourneyTrackingState(
    actorUserId: string,
    journeyId: string,
  ): Promise<JourneyTrackingStateDto> {
    await this.verifyAuthorizedParticipant(actorUserId, journeyId);

    const session = await prisma.journeyTrackingSession.findUnique({
      where: { journeyId },
    });

    if (!session) {
      throw new NotFoundError(
        'Tracking session has not started for this journey',
        'TRACKING_NOT_STARTED',
      );
    }

    const redisLatest = await this.store.getLatestLocation(journeyId);
    const dbLatest: LiveLocationSnapshot | null =
      session.lastLatitude !== null &&
      session.lastLongitude !== null &&
      session.lastLocationAt !== null
        ? {
            journeyId: session.journeyId,
            driverProfileId: session.driverProfileId,
            latitude: session.lastLatitude,
            longitude: session.lastLongitude,
            accuracyMeters: session.lastAccuracyMeters,
            speedKmh: session.lastSpeedKmh,
            heading: session.lastHeading,
            recordedAt: session.lastLocationAt.toISOString(),
            updatedAt: session.updatedAt.toISOString(),
            approximateEta:
              session.remainingDistanceMeters !== null &&
              session.estimatedDurationSeconds !== null &&
              session.estimatedArrivalAt !== null
                ? {
                    remainingDistanceMeters: session.remainingDistanceMeters,
                    estimatedDurationSeconds: session.estimatedDurationSeconds,
                    estimatedArrivalAt: session.estimatedArrivalAt.toISOString(),
                    isApproximate: true,
                    providerName: 'persisted-session',
                  }
                : null,
          }
        : null;

    return {
      sessionId: session.id,
      journeyId: session.journeyId,
      status: session.status,
      startedAt: session.startedAt.toISOString(),
      arrivedAt: session.arrivedAt ? session.arrivedAt.toISOString() : null,
      completedAt: session.completedAt ? session.completedAt.toISOString() : null,
      stoppedAt: session.stoppedAt ? session.stoppedAt.toISOString() : null,
      expiresAt: session.expiresAt.toISOString(),
      latestLocation: pickNewestLocationSnapshot(redisLatest, dbLatest),
    };
  }

  async getJourneyLocationHistory(
    actorUserId: string,
    journeyId: string,
    query: TrackingHistoryQuery,
  ): Promise<LocationHistoryPointDto[]> {
    await this.verifyAuthorizedParticipant(actorUserId, journeyId);

    const maxWindowMinutes = env.TRACKING_HISTORY_RETENTION_DAYS * 24 * 60;
    const effectiveMinutes = Math.min(query.sinceMinutes ?? maxWindowMinutes, maxWindowMinutes);
    const sinceDate = new Date(Date.now() - effectiveMinutes * 60_000);

    const points = await prisma.driverLocationHistory.findMany({
      where: {
        journeyId,
        recordedAt: { gte: sinceDate },
        expiresAt: { gt: new Date() },
      },
      orderBy: { recordedAt: 'desc' },
      take: query.limit,
    });

    return points.map((p) => ({
      id: p.id,
      latitude: p.latitude,
      longitude: p.longitude,
      accuracyMeters: p.accuracyMeters,
      speedKmh: p.speedKmh,
      heading: p.heading,
      recordedAt: p.recordedAt.toISOString(),
    }));
  }
}

export const trackingService = new TrackingService();
