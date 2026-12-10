import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../config/env.js';
import {
  AgencyOperationalStatus,
  JourneyProviderType,
  JourneyStatus,
  MembershipStatus,
  VehicleCategory,
  VehicleOperationalStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { searchJourneysSchema } from '../../modules/journey-discovery/journey-discovery.schema.js';
import {
  classifyCompatibilityTier,
  JourneyMatchingService,
} from '../../modules/journey-matching/journey-matching.service.js';
import type { SpatialJourneyCandidate } from '../../modules/journey-matching/journey-matching.types.js';
import { assertJourneyPublishingEligibility } from '../../modules/journey-offers/journey-eligibility.js';
import { createJourneySchema } from '../../modules/journey-offers/journey-offers.schema.js';
import type { JourneyPublishingContext } from '../../modules/journey-offers/journey-offers.types.js';
import { assertJourneyTransition } from '../../modules/journey-offers/journey-state-machine.js';
import { decodeEncodedPolyline, validateGeoJsonLineString } from '../../providers/maps/geojson.js';
import { DisabledMapsProvider } from '../../providers/maps/maps.provider.js';
import { DevMockMapsProvider } from '../../providers/maps/routing-providers.js';

function baseIndividualContext(): JourneyPublishingContext {
  return {
    userId: '11111111-1111-4111-8111-111111111111',
    driverProfile: {
      id: '22222222-2222-4222-8222-222222222222',
      isPlatformApproved: true,
      workflowStatus: WorkflowVerificationStatus.APPROVED,
    },
    vehicle: {
      id: '33333333-3333-4333-8333-333333333333',
      agencyId: null,
      ownerDriverProfileId: '22222222-2222-4222-8222-222222222222',
      seatingCapacity: 4,
      verificationStatus: WorkflowVerificationStatus.APPROVED,
      operationalStatus: VehicleOperationalStatus.ACTIVE,
      isActive: true,
    },
    agencyContext: null,
  };
}

function baseCandidate(overrides: Partial<SpatialJourneyCandidate> = {}): SpatialJourneyCandidate {
  return {
    journeyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    providerType: JourneyProviderType.INDIVIDUAL,
    driverDisplayName: 'Asha',
    agencyDisplayName: null,
    vehicleCategory: VehicleCategory.SEDAN,
    vehicleManufacturer: 'Toyota',
    vehicleModel: 'Etios',
    originLabel: 'MG Road',
    originLatitude: 12.975,
    originLongitude: 77.606,
    destinationLabel: 'Airport',
    destinationLatitude: 13.198,
    destinationLongitude: 77.706,
    routeGeoJson: {
      type: 'LineString',
      coordinates: [
        [77.606, 12.975],
        [77.706, 13.198],
      ],
    },
    routeDistanceMeters: 34_000,
    routeDurationSeconds: 3_000,
    routingProviderName: 'mock-dev',
    departureTime: new Date('2027-01-10T09:00:00Z'),
    estimatedArrivalTime: new Date('2027-01-10T09:50:00Z'),
    availableSeats: 3,
    publishedSeats: 3,
    farePerSeatMinor: 45_000,
    currency: 'INR',
    maxDetourMeters: 5_000,
    maxDetourSeconds: 900,
    pickupFlexibilityMeters: 1_000,
    dropoffFlexibilityMeters: 1_000,
    pickupCorridorDistanceMeters: 200,
    dropoffCorridorDistanceMeters: 250,
    ...overrides,
  };
}

describe('Phase 3 journey publishing, geospatial geometry & matching unit tests', () => {
  it('validates GeoJSON LineString geometry and rejects malformed coordinates', () => {
    const valid = validateGeoJsonLineString({
      type: 'LineString',
      coordinates: [
        [77.5946, 12.9716],
        [77.7066, 13.1986],
      ],
    });
    expect(valid.coordinates).toHaveLength(2);

    expect(() =>
      validateGeoJsonLineString({
        type: 'Point',
        coordinates: [77.59, 12.97],
      }),
    ).toThrow(/Invalid GeoJSON/);

    expect(() =>
      validateGeoJsonLineString({
        type: 'LineString',
        coordinates: [
          [195, 12.97],
          [77.7, 13.1],
        ],
      }),
    ).toThrow(/Invalid GeoJSON/);

    const decoded = decodeEncodedPolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(decoded.type).toBe('LineString');
    expect(decoded.coordinates.length).toBeGreaterThanOrEqual(2);
  });

  it('validates journey creation and search schemas strictly', () => {
    expect(() =>
      createJourneySchema.parse({
        vehicleId: '33333333-3333-4333-8333-333333333333',
        origin: { label: 'Start', latitude: 12.97, longitude: 77.59 },
        destination: { label: 'End', latitude: 13.19, longitude: 77.7 },
        departureTime: '2027-01-10T09:00:00.000Z',
        publishedSeats: 3,
        farePerSeatMinor: 50000,
        status: 'PUBLISHED', // disallowed mass-assignment
      }),
    ).toThrow();

    const search = searchJourneysSchema.parse({
      pickup: { latitude: 12.97, longitude: 77.59 },
      destination: { latitude: 13.19, longitude: 77.7 },
      departureTime: '2027-01-10T09:00:00.000Z',
      passengerCount: 2,
    });
    expect(search.passengerCount).toBe(2);
    expect(search.departureWindowMinutes).toBe(120);
  });

  it('enforces valid journey status transitions', () => {
    expect(() => {
      assertJourneyTransition(JourneyStatus.DRAFT, JourneyStatus.PUBLISHED);
    }).not.toThrow();
    expect(() => {
      assertJourneyTransition(JourneyStatus.PUBLISHED, JourneyStatus.CANCELLED);
    }).not.toThrow();
    expect(() => {
      assertJourneyTransition(JourneyStatus.CANCELLED, JourneyStatus.PUBLISHED);
    }).toThrow(/Invalid journey status transition/);
    expect(() => {
      assertJourneyTransition(JourneyStatus.EXPIRED, JourneyStatus.IN_PROGRESS);
    }).toThrow(/Invalid journey status transition/);
  });

  it('enforces individual, agency, and vehicle publishing eligibility rules', () => {
    const validInd = baseIndividualContext();
    expect(() => {
      assertJourneyPublishingEligibility(validInd, 3);
    }).not.toThrow();
    expect(() => {
      assertJourneyPublishingEligibility(validInd, 5);
    }).toThrow(/INVALID_SEAT_CAPACITY|seatingCapacity/);

    expect(() => {
      assertJourneyPublishingEligibility(
        {
          ...validInd,
          driverProfile: { ...validInd.driverProfile, isPlatformApproved: false },
        },
        2,
      );
    }).toThrow(/platform-approved/);

    expect(() => {
      assertJourneyPublishingEligibility(
        {
          ...validInd,
          vehicle: {
            ...validInd.vehicle,
            verificationStatus: WorkflowVerificationStatus.PENDING_REVIEW,
          },
        },
        2,
      );
    }).toThrow(/Unapproved vehicle/);

    const agencyDetails = {
      agencyId: '44444444-4444-4444-8444-444444444444',
      agencyIsActive: true,
      agencyWorkflowStatus: WorkflowVerificationStatus.APPROVED,
      agencyOperationalStatus: AgencyOperationalStatus.ACTIVE,
      membershipIsActive: true,
      membershipStatus: MembershipStatus.ACTIVE,
      agencyDriverIsActive: true,
      agencyDriverApprovalStatus: VerificationStatus.VERIFIED,
      canPublishJourneys: true,
      hasActiveVehicleAssignment: true,
    };

    const validAgencyCtx: JourneyPublishingContext = {
      ...validInd,
      vehicle: {
        ...validInd.vehicle,
        agencyId: '44444444-4444-4444-8444-444444444444',
        ownerDriverProfileId: null,
      },
      agencyContext: agencyDetails,
    };
    expect(() => {
      assertJourneyPublishingEligibility(validAgencyCtx, 3);
    }).not.toThrow();

    expect(() => {
      assertJourneyPublishingEligibility(
        {
          ...validAgencyCtx,
          agencyContext: {
            ...agencyDetails,
            agencyOperationalStatus: AgencyOperationalStatus.SUSPENDED,
          },
        },
        3,
      );
    }).toThrow(/Suspended or inactive agency/);
  });

  it('blocks mock-dev maps provider in production and fails safely when disabled', async () => {
    expect(() => new DevMockMapsProvider('production')).toThrow(/forbidden in production/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
        REDIS_URL: 'redis://localhost:6379',
        BETTER_AUTH_SECRET: 'production-secret-key-at-least-32-characters',
        MAPS_PROVIDER: 'mock-dev',
      }),
    ).toThrow(/mock-dev MAPS_PROVIDER is strictly forbidden/);

    const disabled = new DisabledMapsProvider();
    await expect(
      disabled.calculateRoute(
        { latitude: 12.97, longitude: 77.59 },
        { latitude: 13.19, longitude: 77.7 },
      ),
    ).rejects.toThrow(/Routing provider is disabled/);
  });

  it('classifies route compatibility tiers and ranks candidates deterministically', () => {
    const matcher = new JourneyMatchingService();
    const desired = new Date('2027-01-10T09:00:00Z');

    expect(
      classifyCompatibilityTier({
        pickupCorridorDistanceMeters: 150,
        dropoffCorridorDistanceMeters: 200,
        maxPickupAllowedMeters: 3000,
        maxDropoffAllowedMeters: 3000,
        detour: {
          available: true,
          additionalDistanceMeters: 300,
          additionalDurationSeconds: 60,
          providerName: 'mock-dev',
          isMock: true,
        },
        maxDetourMeters: 5000,
        maxDetourSeconds: 900,
      }),
    ).toBe('EXACT_ROUTE_MATCH');

    const exact = matcher.evaluateCandidate({
      candidate: baseCandidate({ journeyId: '11111111-1111-4111-8111-111111111111' }),
      detour: {
        available: true,
        additionalDistanceMeters: 300,
        additionalDurationSeconds: 60,
        providerName: 'mock-dev',
        isMock: true,
      },
      desiredDepartureTime: desired,
      departureWindowMinutes: 120,
      requestedSeats: 1,
      maxPassengerPickupDetourMeters: 3000,
      maxPassengerDropoffDetourMeters: 3000,
    });

    const compatible = matcher.evaluateCandidate({
      candidate: baseCandidate({
        journeyId: '22222222-2222-4222-8222-222222222222',
        providerType: JourneyProviderType.AGENCY,
        agencyDisplayName: 'Metro Fleet',
        pickupCorridorDistanceMeters: 1500,
        dropoffCorridorDistanceMeters: 1200,
        departureTime: new Date('2027-01-10T10:00:00Z'),
      }),
      detour: {
        available: true,
        additionalDistanceMeters: 2200,
        additionalDurationSeconds: 300,
        providerName: 'mock-dev',
        isMock: true,
      },
      desiredDepartureTime: desired,
      departureWindowMinutes: 120,
      requestedSeats: 1,
      maxPassengerPickupDetourMeters: 3000,
      maxPassengerDropoffDetourMeters: 3000,
    });

    const poor = matcher.evaluateCandidate({
      candidate: baseCandidate({ journeyId: '33333333-3333-4333-8333-333333333333' }),
      detour: {
        available: true,
        additionalDistanceMeters: 9000, // exceeds candidate maxDetourMeters (5000)
        additionalDurationSeconds: 1200,
        providerName: 'mock-dev',
        isMock: true,
      },
      desiredDepartureTime: desired,
      departureWindowMinutes: 120,
      requestedSeats: 1,
      maxPassengerPickupDetourMeters: 3000,
      maxPassengerDropoffDetourMeters: 3000,
    });

    expect(exact.matching.compatibilityTier).toBe('EXACT_ROUTE_MATCH');
    expect(compatible.matching.compatibilityTier).toBe('COMPATIBLE_ROUTE');
    expect(poor.matching.compatibilityTier).toBe('POOR_ROUTE_MATCH');

    const ranked = matcher.rankMatches([poor, compatible, exact]);
    expect(ranked.map((r) => r.journeyId)).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
    ]);
  });
});
