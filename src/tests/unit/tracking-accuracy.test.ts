import { afterEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../config/database.js';
import {
  AccountStatus,
  DriverOnboardingStatus,
  JourneyStatus,
  TrackingSessionStatus,
  VerificationStatus,
} from '../../generated/prisma/enums.js';
import {
  assertLocationAccuracyAcceptable,
  pickNewestLocationSnapshot,
  TrackingService,
} from '../../modules/tracking/tracking.service.js';
import type { TrackingRedisStore } from '../../modules/tracking/tracking.store.js';
import type { LiveLocationSnapshot } from '../../modules/tracking/tracking.types.js';
import { phase5RealtimePublisher } from '../../realtime/publishers/phase5-events.publisher.js';
import { BadRequestError } from '../../shared/errors/app-error.js';

const JOURNEY_ID = '11111111-1111-4111-8111-111111111111';
const DRIVER_USER_ID = '22222222-2222-4222-8222-222222222222';
const DRIVER_PROFILE_ID = '33333333-3333-4333-8333-333333333333';

function createMemoryTrackingStore(): TrackingRedisStore {
  let latest: LiveLocationSnapshot | null = null;
  return {
    getLatestLocation: () => Promise.resolve(latest),
    setLatestLocation: (_journeyId, snapshot) => {
      latest = snapshot;
      return Promise.resolve();
    },
    shouldPersistHistoryPoint: () => Promise.resolve(false),
    markHistoryPointPersisted: () => Promise.resolve(),
    getCachedEta: () => Promise.resolve(null),
    setCachedEta: () => Promise.resolve(),
  };
}

describe('Tracking Accuracy Quarantine & Redis/PostgreSQL Timestamp Resolution', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects coarse location fixes above max acceptable accuracy while keeping accurate fixes intact', () => {
    expect(() => {
      assertLocationAccuracyAcceptable(1500, 500);
    }).toThrow(BadRequestError);

    expect(() => {
      assertLocationAccuracyAcceptable(0, 500);
    }).toThrow(BadRequestError);

    expect(() => {
      assertLocationAccuracyAcceptable(25, 500);
    }).not.toThrow();
  });

  it('rejects coarse Varanasi estimate without poisoning state so subsequent accurate Jhansi fix succeeds and broadcasts', async () => {
    const store = createMemoryTrackingStore();
    const etaService = {
      computeApproximateEta: vi.fn().mockResolvedValue({
        remainingDistanceMeters: 3100,
        estimatedDurationSeconds: 540,
        estimatedArrivalAt: new Date(Date.now() + 540_000).toISOString(),
        isApproximate: true as const,
        providerName: 'google',
      }),
    };
    const service = new TrackingService(store, etaService as never);

    vi.spyOn(prisma.journeyOffer, 'findUnique').mockResolvedValue({
      id: JOURNEY_ID,
      driverProfileId: DRIVER_PROFILE_ID,
      agencyId: null,
      status: JourneyStatus.PUBLISHED,
      destinationLatitude: 25.4358,
      destinationLongitude: 78.5542,
      routeGeoJson: null,
      routeDistanceMeters: 3500,
      routeDurationSeconds: 600,
      driverProfile: {
        userId: DRIVER_USER_ID,
        verificationStatus: VerificationStatus.VERIFIED,
        onboardingStatus: DriverOnboardingStatus.APPROVED,
        user: {
          id: DRIVER_USER_ID,
          accountStatus: AccountStatus.ACTIVE,
        },
      },
      bookings: [],
    } as never);

    vi.spyOn(prisma.journeyTrackingSession, 'findUnique').mockResolvedValue(null);

    const sessionUpsertMock = vi.fn().mockImplementation(() =>
      Promise.resolve({
        id: '44444444-4444-4444-8444-444444444444',
        journeyId: JOURNEY_ID,
        driverProfileId: DRIVER_PROFILE_ID,
        status: TrackingSessionStatus.LOCATION_UPDATED,
        startedAt: new Date(),
        arrivedAt: null,
        completedAt: null,
        stoppedAt: null,
        expiresAt: new Date(Date.now() + 86_400_000),
      }),
    );
    vi.spyOn(prisma, '$transaction').mockImplementation(((
      fn: (client: unknown) => Promise<unknown>,
    ) => {
      const tx = {
        journeyTrackingSession: { upsert: sessionUpsertMock },
        driverLocationHistory: { create: vi.fn() },
      };
      return fn(tx);
    }) as never);

    const emitSpy = vi
      .spyOn(phase5RealtimePublisher, 'emitDriverLocationUpdated')
      .mockImplementation(() => undefined);

    const nowIso = new Date().toISOString();

    // 1. Coarse 1800m fix (e.g., Varanasi IP estimate) must be rejected cleanly before touching store/DB/Socket.IO
    await expect(
      service.ingestLocation({
        actorUserId: DRIVER_USER_ID,
        input: {
          journeyId: JOURNEY_ID,
          latitude: 25.315,
          longitude: 83.0058,
          accuracyMeters: 1800,
          recordedAt: nowIso,
        },
      }),
    ).rejects.toMatchObject({
      code: 'LOW_ACCURACY_LOCATION_REJECTED',
    });

    expect(await store.getLatestLocation(JOURNEY_ID)).toBeNull();
    expect(sessionUpsertMock).not.toHaveBeenCalled();
    expect(emitSpy).not.toHaveBeenCalled();

    // 2. Immediately following accurate Jhansi fix must succeed (no false LOCATION_SPOOFING_SUSPECTED!)
    const accepted = await service.ingestLocation({
      actorUserId: DRIVER_USER_ID,
      input: {
        journeyId: JOURNEY_ID,
        latitude: 25.4484,
        longitude: 78.5685,
        accuracyMeters: 12,
        recordedAt: new Date(Date.now() + 1000).toISOString(),
      },
    });

    expect(accepted.latestLocation?.latitude).toBe(25.4484);
    expect(accepted.latestLocation?.longitude).toBe(78.5685);
    expect(accepted.latestLocation?.accuracyMeters).toBe(12);
    expect(emitSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        journeyId: JOURNEY_ID,
        driverId: DRIVER_PROFILE_ID,
        latitude: 25.4484,
        longitude: 78.5685,
        accuracyMeters: 12,
      }),
    );
  });

  it('prefers whichever of Redis and PostgreSQL snapshots has the newer recordedAt timestamp', async () => {
    const olderRedis: LiveLocationSnapshot = {
      journeyId: JOURNEY_ID,
      driverProfileId: DRIVER_PROFILE_ID,
      latitude: 25.44,
      longitude: 78.56,
      accuracyMeters: 15,
      speedKmh: 20,
      heading: 90,
      recordedAt: '2026-12-19T08:00:00.000Z',
      updatedAt: '2026-12-19T08:00:01.000Z',
      approximateEta: null,
    };

    const newerDb: LiveLocationSnapshot = {
      journeyId: JOURNEY_ID,
      driverProfileId: DRIVER_PROFILE_ID,
      latitude: 25.4484,
      longitude: 78.5685,
      accuracyMeters: 9,
      speedKmh: 32,
      heading: 100,
      recordedAt: '2026-12-19T08:01:00.000Z',
      updatedAt: '2026-12-19T08:01:01.000Z',
      approximateEta: null,
    };

    expect(pickNewestLocationSnapshot(olderRedis, newerDb)?.recordedAt).toBe(newerDb.recordedAt);
    expect(pickNewestLocationSnapshot(newerDb, olderRedis)?.recordedAt).toBe(newerDb.recordedAt);

    const store = createMemoryTrackingStore();
    await store.setLatestLocation(JOURNEY_ID, olderRedis);
    const service = new TrackingService(store);

    vi.spyOn(prisma.journeyOffer, 'findUnique').mockResolvedValue({
      id: JOURNEY_ID,
      agencyId: null,
      driverProfile: { userId: DRIVER_USER_ID },
    } as never);

    vi.spyOn(prisma.journeyTrackingSession, 'findUnique').mockResolvedValue({
      id: '44444444-4444-4444-8444-444444444444',
      journeyId: JOURNEY_ID,
      driverProfileId: DRIVER_PROFILE_ID,
      status: TrackingSessionStatus.LOCATION_UPDATED,
      lastLatitude: newerDb.latitude,
      lastLongitude: newerDb.longitude,
      lastAccuracyMeters: newerDb.accuracyMeters,
      lastSpeedKmh: newerDb.speedKmh,
      lastHeading: newerDb.heading,
      lastLocationAt: new Date(newerDb.recordedAt),
      remainingDistanceMeters: null,
      estimatedDurationSeconds: null,
      estimatedArrivalAt: null,
      startedAt: new Date('2026-12-19T07:59:00.000Z'),
      arrivedAt: null,
      completedAt: null,
      stoppedAt: null,
      updatedAt: new Date(newerDb.updatedAt),
      expiresAt: new Date('2026-12-26T08:00:00.000Z'),
    } as never);

    const state = await service.getJourneyTrackingState(DRIVER_USER_ID, JOURNEY_ID);
    expect(state.latestLocation?.latitude).toBe(25.4484);
    expect(state.latestLocation?.longitude).toBe(78.5685);
    expect(state.latestLocation?.recordedAt).toBe(newerDb.recordedAt);
  });
});
