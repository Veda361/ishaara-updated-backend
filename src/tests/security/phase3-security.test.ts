import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { SessionVerificationResult } from '../../auth/session.service.js';
import {
  AccountStatus,
  AgencyOperationalStatus,
  GlobalRole,
  JourneyProviderType,
  JourneyStatus,
  MembershipStatus,
  VehicleOperationalStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { createRequireAuth } from '../../middleware/authentication.js';
import { errorHandler } from '../../middleware/error-handler.js';
import { createJourneyOffersRouter } from '../../modules/journey-offers/journey-offers.routes.js';
import { JourneyOffersService } from '../../modules/journey-offers/journey-offers.service.js';
import type { JourneyPublishingContext } from '../../modules/journey-offers/journey-offers.types.js';
import { DevMockMapsProvider } from '../../providers/maps/routing-providers.js';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const DRIVER_A = '33333333-3333-4333-8333-333333333333';
const DRIVER_B = '44444444-4444-4444-8444-444444444444';
const VEHICLE_A = '55555555-5555-4555-8555-555555555555';
const AGENCY_A = '66666666-6666-4666-8666-666666666666';
const JOURNEY_A = '77777777-7777-4777-8777-777777777777';

function buildSession(
  userId: string,
  role: GlobalRole = GlobalRole.PASSENGER,
): SessionVerificationResult {
  return {
    user: {
      id: userId,
      email: 'user@ishaara.local',
      emailVerified: true,
      name: 'Test User',
      phoneNumber: '+919876543210',
      phoneNumberVerified: true,
      globalRole: role,
      accountStatus: AccountStatus.ACTIVE,
      isActive: true,
      isPlatformReviewer: false,
    },
    session: {
      id: '88888888-8888-4888-8888-888888888888',
      userId,
      expiresAt: new Date(Date.now() + 3600_000),
      token: 'tok',
    },
  };
}

function buildTestApp(
  ctx: JourneyPublishingContext,
  callerUserId = USER_A,
  journeyOwnerUserId = USER_A,
) {
  const service = new JourneyOffersService(
    {
      loadPublishingContext: () => Promise.resolve(ctx),
      findDriverProfileIdByUserId: () => Promise.resolve(DRIVER_A),
      findById: () =>
        Promise.resolve({
          id: JOURNEY_A,
          driverProfileId: DRIVER_A,
          driverUserId: journeyOwnerUserId,
          agencyId: null,
          vehicleId: VEHICLE_A,
          providerType: JourneyProviderType.INDIVIDUAL,
          originLabel: 'A',
          originLatitude: 12.97,
          originLongitude: 77.59,
          destinationLabel: 'B',
          destinationLatitude: 13.19,
          destinationLongitude: 77.7,
          routeGeoJson: null,
          routePolyline: null,
          routeDistanceMeters: 30000,
          routeDurationSeconds: 2500,
          routingProviderName: 'mock-dev',
          departureTime: new Date(Date.now() + 3600_000 * 3),
          estimatedArrivalTime: null,
          totalVehicleCapacity: 4,
          publishedSeats: 3,
          reservedSeats: 0,
          availableSeats: 3,
          farePerSeatMinor: 40000,
          currency: 'INR',
          maxDetourMeters: 5000,
          maxDetourSeconds: 900,
          pickupFlexibilityMeters: 1000,
          dropoffFlexibilityMeters: 1000,
          status: JourneyStatus.DRAFT,
          publishedAt: null,
          cancelledAt: null,
          cancellationReason: null,
          expiredAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      listByDriverProfile: () => Promise.resolve({ items: [], total: 0 }),
      createDraft: () => Promise.reject(new Error('should not create')),
      updateJourney: () => Promise.reject(new Error('should not update')),
      publishJourney: () => Promise.reject(new Error('should not publish')),
      cancelJourney: () => Promise.reject(new Error('should not cancel')),
    },
    () => new DevMockMapsProvider('test'),
  );

  const app = express();
  app.use(express.json());
  const auth = createRequireAuth(() => Promise.resolve(buildSession(callerUserId)));
  app.use('/api/v1/journeys', createJourneyOffersRouter({ authMiddleware: auth, service }));
  app.use(errorHandler);
  return app;
}

const validBody = {
  vehicleId: VEHICLE_A,
  origin: { label: 'MG Road', latitude: 12.975, longitude: 77.606 },
  destination: { label: 'Airport', latitude: 13.198, longitude: 77.706 },
  departureTime: new Date(Date.now() + 3600_000 * 4).toISOString(),
  publishedSeats: 3,
  farePerSeatMinor: 45000,
};

describe('Phase 3 journey publishing & discovery security controls', () => {
  it('blocks unapproved and suspended drivers from creating or publishing journeys', async () => {
    const app = buildTestApp({
      userId: USER_A,
      driverProfile: {
        id: DRIVER_A,
        isPlatformApproved: false,
        workflowStatus: WorkflowVerificationStatus.PENDING_REVIEW,
      },
      vehicle: {
        id: VEHICLE_A,
        agencyId: null,
        ownerDriverProfileId: DRIVER_A,
        seatingCapacity: 4,
        verificationStatus: WorkflowVerificationStatus.APPROVED,
        operationalStatus: VehicleOperationalStatus.ACTIVE,
        isActive: true,
      },
      agencyContext: null,
    });

    const createRes = await request(app).post('/api/v1/journeys').send(validBody);
    expect(createRes.status).toBe(403);
    expect(createRes.body.error.code).toBe('DRIVER_NOT_APPROVED');

    const publishRes = await request(app).post(`/api/v1/journeys/${JOURNEY_A}/publish`);
    expect(publishRes.status).toBe(403);
    expect(publishRes.body.error.code).toBe('DRIVER_NOT_APPROVED');
  });

  it('blocks using unapproved vehicles or another driver vehicle', async () => {
    const unapprovedVehicleApp = buildTestApp({
      userId: USER_A,
      driverProfile: {
        id: DRIVER_A,
        isPlatformApproved: true,
        workflowStatus: WorkflowVerificationStatus.APPROVED,
      },
      vehicle: {
        id: VEHICLE_A,
        agencyId: null,
        ownerDriverProfileId: DRIVER_A,
        seatingCapacity: 4,
        verificationStatus: WorkflowVerificationStatus.PENDING_REVIEW,
        operationalStatus: VehicleOperationalStatus.INACTIVE,
        isActive: true,
      },
      agencyContext: null,
    });

    const res1 = await request(unapprovedVehicleApp).post('/api/v1/journeys').send(validBody);
    expect(res1.status).toBe(403);
    expect(res1.body.error.code).toBe('VEHICLE_NOT_APPROVED');

    const otherVehicleApp = buildTestApp({
      userId: USER_A,
      driverProfile: {
        id: DRIVER_A,
        isPlatformApproved: true,
        workflowStatus: WorkflowVerificationStatus.APPROVED,
      },
      vehicle: {
        id: VEHICLE_A,
        agencyId: null,
        ownerDriverProfileId: DRIVER_B,
        seatingCapacity: 4,
        verificationStatus: WorkflowVerificationStatus.APPROVED,
        operationalStatus: VehicleOperationalStatus.ACTIVE,
        isActive: true,
      },
      agencyContext: null,
    });

    const res2 = await request(otherVehicleApp).post('/api/v1/journeys').send(validBody);
    expect(res2.status).toBe(403);
    expect(res2.body.error.code).toBe('VEHICLE_OWNERSHIP_DENIED');
  });

  it('blocks unauthorized agency publishing and suspended agencies', async () => {
    const suspendedAgencyApp = buildTestApp({
      userId: USER_A,
      driverProfile: {
        id: DRIVER_A,
        isPlatformApproved: true,
        workflowStatus: WorkflowVerificationStatus.APPROVED,
      },
      vehicle: {
        id: VEHICLE_A,
        agencyId: AGENCY_A,
        ownerDriverProfileId: null,
        seatingCapacity: 4,
        verificationStatus: WorkflowVerificationStatus.APPROVED,
        operationalStatus: VehicleOperationalStatus.ACTIVE,
        isActive: true,
      },
      agencyContext: {
        agencyId: AGENCY_A,
        agencyIsActive: true,
        agencyWorkflowStatus: WorkflowVerificationStatus.APPROVED,
        agencyOperationalStatus: AgencyOperationalStatus.SUSPENDED,
        membershipIsActive: true,
        membershipStatus: MembershipStatus.ACTIVE,
        agencyDriverIsActive: true,
        agencyDriverApprovalStatus: VerificationStatus.VERIFIED,
        canPublishJourneys: true,
        hasActiveVehicleAssignment: true,
      },
    });

    const resSuspended = await request(suspendedAgencyApp)
      .post('/api/v1/journeys')
      .send({ ...validBody, agencyId: AGENCY_A });
    expect(resSuspended.status).toBe(403);
    expect(resSuspended.body.error.code).toBe('AGENCY_NOT_OPERATIONAL');

    const noPermissionApp = buildTestApp({
      userId: USER_A,
      driverProfile: {
        id: DRIVER_A,
        isPlatformApproved: false,
        workflowStatus: WorkflowVerificationStatus.NOT_SUBMITTED,
      },
      vehicle: {
        id: VEHICLE_A,
        agencyId: AGENCY_A,
        ownerDriverProfileId: null,
        seatingCapacity: 4,
        verificationStatus: WorkflowVerificationStatus.APPROVED,
        operationalStatus: VehicleOperationalStatus.ACTIVE,
        isActive: true,
      },
      agencyContext: {
        agencyId: AGENCY_A,
        agencyIsActive: true,
        agencyWorkflowStatus: WorkflowVerificationStatus.APPROVED,
        agencyOperationalStatus: AgencyOperationalStatus.ACTIVE,
        membershipIsActive: true,
        membershipStatus: MembershipStatus.ACTIVE,
        agencyDriverIsActive: true,
        agencyDriverApprovalStatus: VerificationStatus.VERIFIED,
        canPublishJourneys: false,
        hasActiveVehicleAssignment: true,
      },
    });

    const resPerm = await request(noPermissionApp)
      .post('/api/v1/journeys')
      .send({ ...validBody, agencyId: AGENCY_A });
    expect(resPerm.status).toBe(403);
    expect(resPerm.body.error.code).toBe('AGENCY_PUBLISH_PERMISSION_DENIED');
  });

  it('prevents IDOR modification, reading, or cancellation of another driver journey', async () => {
    const app = buildTestApp(
      {
        userId: USER_B,
        driverProfile: {
          id: DRIVER_B,
          isPlatformApproved: true,
          workflowStatus: WorkflowVerificationStatus.APPROVED,
        },
        vehicle: {
          id: VEHICLE_A,
          agencyId: null,
          ownerDriverProfileId: DRIVER_A,
          seatingCapacity: 4,
          verificationStatus: WorkflowVerificationStatus.APPROVED,
          operationalStatus: VehicleOperationalStatus.ACTIVE,
          isActive: true,
        },
        agencyContext: null,
      },
      USER_B,
      USER_A,
    );

    const getRes = await request(app).get(`/api/v1/journeys/${JOURNEY_A}`);
    expect(getRes.status).toBe(403);

    const patchRes = await request(app)
      .patch(`/api/v1/journeys/${JOURNEY_A}`)
      .send({ farePerSeatMinor: 100 });
    expect(patchRes.status).toBe(403);

    const cancelRes = await request(app)
      .post(`/api/v1/journeys/${JOURNEY_A}/cancel`)
      .send({ reason: 'Unauthorized attempt' });
    expect(cancelRes.status).toBe(403);
  });
});
