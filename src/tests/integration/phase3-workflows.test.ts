import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { SessionVerificationResult } from '../../auth/session.service.js';
import {
  AccountStatus,
  AgencyOperationalStatus,
  GlobalRole,
  JourneyProviderType,
  JourneyStatus,
  MembershipStatus,
  VehicleCategory,
  VehicleOperationalStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { createRequireAuth } from '../../middleware/authentication.js';
import { errorHandler } from '../../middleware/error-handler.js';
import type { JourneySearchCache } from '../../modules/journey-discovery/journey-cache.service.js';
import { createJourneyDiscoveryRouter } from '../../modules/journey-discovery/journey-discovery.routes.js';
import { JourneyDiscoveryService } from '../../modules/journey-discovery/journey-discovery.service.js';
import { JourneyMatchingService } from '../../modules/journey-matching/journey-matching.service.js';
import type { SpatialJourneyCandidate } from '../../modules/journey-matching/journey-matching.types.js';
import { createJourneyOffersRouter } from '../../modules/journey-offers/journey-offers.routes.js';
import { JourneyOffersService } from '../../modules/journey-offers/journey-offers.service.js';
import type { JourneyOfferView } from '../../modules/journey-offers/journey-offers.types.js';
import { DisabledMapsProvider } from '../../providers/maps/maps.provider.js';
import { DevMockMapsProvider } from '../../providers/maps/routing-providers.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const DRIVER_PROFILE_ID = '22222222-2222-4222-8222-222222222222';
const VEHICLE_ID = '33333333-3333-4333-8333-333333333333';
const AGENCY_ID = '44444444-4444-4444-8444-444444444444';
const JOURNEY_ID_IND = '55555555-5555-4555-8555-555555555555';
const JOURNEY_ID_AGY = '66666666-6666-4666-8666-666666666666';

function buildSession(): SessionVerificationResult {
  return {
    user: {
      id: USER_ID,
      email: 'driver@ishaara.local',
      emailVerified: true,
      name: 'Driver One',
      phoneNumber: '+919876543210',
      phoneNumberVerified: true,
      globalRole: GlobalRole.INDIVIDUAL_DRIVER,
      accountStatus: AccountStatus.ACTIVE,
      isActive: true,
      isPlatformReviewer: false,
    },
    session: {
      id: '77777777-7777-4777-8777-777777777777',
      userId: USER_ID,
      expiresAt: new Date(Date.now() + 3600_000),
      token: 'tok',
    },
  };
}

function makeInMemoryCache(): JourneySearchCache & { version: number } {
  const searchStore = new Map<string, unknown>();
  const detourStore = new Map<string, unknown>();
  const cache = {
    version: 1,
    getCachedSearch<T>(fp: string): Promise<T | null> {
      return Promise.resolve((searchStore.get(`v${cache.version}:${fp}`) as T | undefined) ?? null);
    },
    setCachedSearch(fp: string, value: unknown): Promise<void> {
      searchStore.set(`v${cache.version}:${fp}`, value);
      return Promise.resolve();
    },
    invalidateSearchCache(): Promise<void> {
      cache.version += 1;
      return Promise.resolve();
    },
    getCachedDetour<T>(key: string): Promise<T | null> {
      return Promise.resolve((detourStore.get(key) as T | undefined) ?? null);
    },
    setCachedDetour(key: string, value: unknown): Promise<void> {
      detourStore.set(key, value);
      return Promise.resolve();
    },
  };
  return cache;
}

describe('Phase 3 journey publishing & unified discovery integration workflows', () => {
  it('publishes individual & agency journeys, invalidates search cache on update/cancel, and returns unified results', async () => {
    const store = new Map<string, JourneyOfferView>();
    const cache = makeInMemoryCache();
    const emittedEvents: string[] = [];
    const mockMaps = new DevMockMapsProvider('test');

    const offersService = new JourneyOffersService(
      {
        loadPublishingContext: ({ userId, vehicleId, agencyId }) =>
          Promise.resolve({
            userId,
            driverProfile: {
              id: DRIVER_PROFILE_ID,
              isPlatformApproved: true,
              workflowStatus: WorkflowVerificationStatus.APPROVED,
            },
            vehicle: {
              id: vehicleId,
              agencyId: agencyId ?? null,
              ownerDriverProfileId: agencyId ? null : DRIVER_PROFILE_ID,
              seatingCapacity: 4,
              verificationStatus: WorkflowVerificationStatus.APPROVED,
              operationalStatus: VehicleOperationalStatus.ACTIVE,
              isActive: true,
            },
            agencyContext: agencyId
              ? {
                  agencyId,
                  agencyIsActive: true,
                  agencyWorkflowStatus: WorkflowVerificationStatus.APPROVED,
                  agencyOperationalStatus: AgencyOperationalStatus.ACTIVE,
                  membershipIsActive: true,
                  membershipStatus: MembershipStatus.ACTIVE,
                  agencyDriverIsActive: true,
                  agencyDriverApprovalStatus: VerificationStatus.VERIFIED,
                  canPublishJourneys: true,
                  hasActiveVehicleAssignment: true,
                }
              : null,
          }),
        findDriverProfileIdByUserId: () => Promise.resolve(DRIVER_PROFILE_ID),
        findById: (id) => {
          const item = store.get(id);
          return Promise.resolve(item ? { ...item, driverUserId: USER_ID } : null);
        },
        listByDriverProfile: () =>
          Promise.resolve({ items: Array.from(store.values()), total: store.size }),
        createDraft: ({
          driverProfileId,
          agencyId,
          providerType,
          totalVehicleCapacity,
          input,
          route,
          estimatedArrivalTime,
        }) => {
          const id = agencyId ? JOURNEY_ID_AGY : JOURNEY_ID_IND;
          const view: JourneyOfferView = {
            id,
            driverProfileId,
            agencyId,
            vehicleId: input.vehicleId,
            providerType,
            originLabel: input.origin.label,
            originLatitude: input.origin.latitude,
            originLongitude: input.origin.longitude,
            destinationLabel: input.destination.label,
            destinationLatitude: input.destination.latitude,
            destinationLongitude: input.destination.longitude,
            routeGeoJson: route?.geometry ?? null,
            routePolyline: null,
            routeDistanceMeters: route?.distanceMeters ?? null,
            routeDurationSeconds: route?.durationSeconds ?? null,
            routingProviderName: route?.providerName ?? null,
            departureTime: new Date(input.departureTime),
            estimatedArrivalTime: estimatedArrivalTime ?? null,
            totalVehicleCapacity,
            publishedSeats: input.publishedSeats,
            reservedSeats: 0,
            availableSeats: input.publishedSeats,
            farePerSeatMinor: input.farePerSeatMinor,
            currency: input.currency,
            maxDetourMeters: input.maxDetourMeters,
            maxDetourSeconds: input.maxDetourSeconds,
            pickupFlexibilityMeters: input.pickupFlexibilityMeters,
            dropoffFlexibilityMeters: input.dropoffFlexibilityMeters,
            status: JourneyStatus.DRAFT,
            publishedAt: null,
            cancelledAt: null,
            cancellationReason: null,
            expiredAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          store.set(id, view);
          return Promise.resolve(view);
        },
        updateJourney: ({ journeyId, data }) => {
          const prev = store.get(journeyId);
          if (!prev) {
            return Promise.reject(new Error('Missing journey'));
          }
          const updated: JourneyOfferView = {
            ...prev,
            ...(data.farePerSeatMinor !== undefined
              ? { farePerSeatMinor: data.farePerSeatMinor }
              : {}),
            ...(data.publishedSeats !== undefined ? { publishedSeats: data.publishedSeats } : {}),
            ...(data.availableSeats !== undefined ? { availableSeats: data.availableSeats } : {}),
            updatedAt: new Date(),
          };
          store.set(journeyId, updated);
          return Promise.resolve(updated);
        },
        publishJourney: ({ journeyId, route, estimatedArrivalTime }) => {
          const prev = store.get(journeyId);
          if (!prev) {
            return Promise.reject(new Error('Missing journey'));
          }
          const published: JourneyOfferView = {
            ...prev,
            status: JourneyStatus.PUBLISHED,
            publishedAt: new Date(),
            routeGeoJson: route.geometry,
            routeDistanceMeters: route.distanceMeters,
            routeDurationSeconds: route.durationSeconds,
            routingProviderName: route.providerName,
            estimatedArrivalTime,
          };
          store.set(journeyId, published);
          return Promise.resolve(published);
        },
        cancelJourney: ({ journeyId, reason }) => {
          const prev = store.get(journeyId);
          if (!prev) {
            return Promise.reject(new Error('Missing journey'));
          }
          const cancelled: JourneyOfferView = {
            ...prev,
            status: JourneyStatus.CANCELLED,
            cancelledAt: new Date(),
            cancellationReason: reason ?? null,
          };
          store.set(journeyId, cancelled);
          return Promise.resolve(cancelled);
        },
      },
      () => mockMaps,
      cache,
      {
        emitJourneyPublished: () => {
          emittedEvents.push('journey.published.v1');
        },
        emitJourneyUpdated: () => {
          emittedEvents.push('journey.updated.v1');
        },
        emitJourneyCancelled: () => {
          emittedEvents.push('journey.cancelled.v1');
        },
        emitJourneyExpired: () => {
          emittedEvents.push('journey.expired.v1');
        },
      },
    );

    const findSpatialCandidatesSpy = vi.fn((): Promise<SpatialJourneyCandidate[]> => {
      const published = Array.from(store.values()).filter(
        (j) => j.status === JourneyStatus.PUBLISHED,
      );
      return Promise.resolve(
        published.map((j) => ({
          journeyId: j.id,
          providerType: j.providerType,
          driverDisplayName: 'Driver',
          agencyDisplayName: j.providerType === JourneyProviderType.AGENCY ? 'Metro Travels' : null,
          vehicleCategory: VehicleCategory.SEDAN,
          vehicleManufacturer: 'Toyota',
          vehicleModel: 'Etios',
          originLabel: j.originLabel,
          originLatitude: j.originLatitude,
          originLongitude: j.originLongitude,
          destinationLabel: j.destinationLabel,
          destinationLatitude: j.destinationLatitude,
          destinationLongitude: j.destinationLongitude,
          routeGeoJson: j.routeGeoJson,
          routeDistanceMeters: j.routeDistanceMeters ?? 10_000,
          routeDurationSeconds: j.routeDurationSeconds ?? 1_000,
          routingProviderName: j.routingProviderName,
          departureTime: j.departureTime,
          estimatedArrivalTime: j.estimatedArrivalTime,
          availableSeats: j.availableSeats,
          publishedSeats: j.publishedSeats,
          farePerSeatMinor: j.farePerSeatMinor,
          currency: j.currency,
          maxDetourMeters: j.maxDetourMeters,
          maxDetourSeconds: j.maxDetourSeconds,
          pickupFlexibilityMeters: j.pickupFlexibilityMeters,
          dropoffFlexibilityMeters: j.dropoffFlexibilityMeters,
          pickupCorridorDistanceMeters: 120,
          dropoffCorridorDistanceMeters: 150,
        })),
      );
    });

    const discoveryService = new JourneyDiscoveryService(
      {
        findSpatialCandidates: findSpatialCandidatesSpy,
        findPublicRouteById: (id) => {
          const j = store.get(id);
          if (!j || j.status !== JourneyStatus.PUBLISHED) {
            return Promise.resolve(null);
          }
          return Promise.resolve({
            journeyId: j.id,
            providerType: j.providerType,
            status: j.status,
            originLabel: j.originLabel,
            destinationLabel: j.destinationLabel,
            routeGeoJson: j.routeGeoJson,
            routeDistanceMeters: j.routeDistanceMeters,
            routeDurationSeconds: j.routeDurationSeconds,
            routingProviderName: j.routingProviderName,
            departureTime: j.departureTime,
            estimatedArrivalTime: j.estimatedArrivalTime,
            availableSeats: j.availableSeats,
            publishedSeats: j.publishedSeats,
            farePerSeatMinor: j.farePerSeatMinor,
            currency: j.currency,
            vehicle: { category: VehicleCategory.SEDAN, manufacturer: 'Toyota', model: 'Etios' },
          });
        },
      },
      new JourneyMatchingService(),
      () => mockMaps,
      cache,
    );

    const app = express();
    app.use(express.json());
    const auth = createRequireAuth(() => Promise.resolve(buildSession()));
    app.use('/api/v1/journeys', createJourneyDiscoveryRouter({ service: discoveryService }));
    app.use(
      '/api/v1/journeys',
      createJourneyOffersRouter({ authMiddleware: auth, service: offersService }),
    );
    app.use(errorHandler);

    const futureDeparture = new Date(Date.now() + 3600_000 * 4).toISOString();

    // 1. Individual driver creates & publishes journey
    const indDraft = await request(app)
      .post('/api/v1/journeys')
      .send({
        vehicleId: VEHICLE_ID,
        origin: { label: 'Indiranagar', latitude: 12.9716, longitude: 77.6412 },
        destination: { label: 'Kempegowda Airport', latitude: 13.1986, longitude: 77.7066 },
        departureTime: futureDeparture,
        publishedSeats: 3,
        farePerSeatMinor: 50000,
      });
    expect(indDraft.status).toBe(201);
    expect(indDraft.body.data.status).toBe(JourneyStatus.DRAFT);

    const indPub = await request(app).post(`/api/v1/journeys/${JOURNEY_ID_IND}/publish`);
    expect(indPub.status).toBe(200);
    expect(indPub.body.data.status).toBe(JourneyStatus.PUBLISHED);

    // 2. Agency driver creates & publishes journey
    const agyDraft = await request(app)
      .post('/api/v1/journeys')
      .send({
        vehicleId: VEHICLE_ID,
        agencyId: AGENCY_ID,
        origin: { label: 'Indiranagar', latitude: 12.9716, longitude: 77.6412 },
        destination: { label: 'Kempegowda Airport', latitude: 13.1986, longitude: 77.7066 },
        departureTime: futureDeparture,
        publishedSeats: 4,
        farePerSeatMinor: 48000,
      });
    expect(agyDraft.status).toBe(201);
    expect(agyDraft.body.data.providerType).toBe(JourneyProviderType.AGENCY);

    const agyPub = await request(app).post(`/api/v1/journeys/${JOURNEY_ID_AGY}/publish`);
    expect(agyPub.status).toBe(200);

    // 3. Passenger searches unified discovery -> both Individual & Agency journeys returned
    const searchPayload = {
      pickup: { latitude: 12.975, longitude: 77.642 },
      destination: { latitude: 13.195, longitude: 77.705 },
      departureTime: futureDeparture,
      passengerCount: 2,
    };

    const searchRes1 = await request(app).post('/api/v1/journeys/search').send(searchPayload);
    expect(searchRes1.status).toBe(200);
    expect(searchRes1.body.data).toHaveLength(2);
    expect(
      searchRes1.body.data.map((i: { providerType: string }) => i.providerType).sort(),
    ).toEqual(['AGENCY', 'INDIVIDUAL']);
    expect(findSpatialCandidatesSpy).toHaveBeenCalledTimes(1);

    // Second identical search hits Redis/in-memory cache
    const searchRes2 = await request(app).post('/api/v1/journeys/search').send(searchPayload);
    expect(searchRes2.status).toBe(200);
    expect(findSpatialCandidatesSpy).toHaveBeenCalledTimes(1);

    // 4. Updating fare invalidates cache and locks critical route/time fields after publish
    const lockedRes = await request(app)
      .patch(`/api/v1/journeys/${JOURNEY_ID_IND}`)
      .send({ departureTime: new Date(Date.now() + 3600_000 * 6).toISOString() });
    expect(lockedRes.status).toBe(409);
    expect(lockedRes.body.error.code).toBe('CRITICAL_FIELDS_LOCKED_AFTER_PUBLISH');

    const fareRes = await request(app)
      .patch(`/api/v1/journeys/${JOURNEY_ID_IND}`)
      .send({ farePerSeatMinor: 42000 });
    expect(fareRes.status).toBe(200);

    const searchAfterUpdate = await request(app)
      .post('/api/v1/journeys/search')
      .send(searchPayload);
    expect(searchAfterUpdate.status).toBe(200);
    expect(findSpatialCandidatesSpy).toHaveBeenCalledTimes(2);

    // 5. Cancelling agency journey removes it from active search results & invalidates cache
    const cancelRes = await request(app)
      .post(`/api/v1/journeys/${JOURNEY_ID_AGY}/cancel`)
      .send({ reason: 'Vehicle maintenance' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe(JourneyStatus.CANCELLED);

    const searchAfterCancel = await request(app)
      .post('/api/v1/journeys/search')
      .send(searchPayload);
    expect(searchAfterCancel.status).toBe(200);
    expect(searchAfterCancel.body.data).toHaveLength(1);
    expect(searchAfterCancel.body.data[0].journeyId).toBe(JOURNEY_ID_IND);

    // 6. Sanitized public route endpoint exposes route without private PII
    const routeRes = await request(app).get(`/api/v1/journeys/${JOURNEY_ID_IND}/route`);
    expect(routeRes.status).toBe(200);
    expect(routeRes.body.data.driverPhone).toBeUndefined();
    expect(routeRes.body.data.driverUserId).toBeUndefined();

    expect(emittedEvents).toContain('journey.published.v1');
    expect(emittedEvents).toContain('journey.updated.v1');
    expect(emittedEvents).toContain('journey.cancelled.v1');
  });

  it('fails safely with 503 ROUTING_UNAVAILABLE when maps provider is disabled', async () => {
    const discoveryService = new JourneyDiscoveryService(
      {
        findSpatialCandidates: () => Promise.resolve([]),
        findPublicRouteById: () => Promise.resolve(null),
      },
      new JourneyMatchingService(),
      () => new DisabledMapsProvider(),
      makeInMemoryCache(),
    );

    const app = express();
    app.use(express.json());
    app.use('/api/v1/journeys', createJourneyDiscoveryRouter({ service: discoveryService }));
    app.use(errorHandler);

    const res = await request(app)
      .post('/api/v1/journeys/search')
      .send({
        pickup: { latitude: 12.975, longitude: 77.642 },
        destination: { latitude: 13.195, longitude: 77.705 },
        departureTime: new Date(Date.now() + 3600_000).toISOString(),
        passengerCount: 1,
      });

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('ROUTING_UNAVAILABLE');
  });
});
