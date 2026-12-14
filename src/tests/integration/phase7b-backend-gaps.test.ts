import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import type { SessionResolver } from '../../auth/session.service.js';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import {
  AccountStatus,
  AgencyRole,
  DriverOnboardingStatus,
  FuelType,
  GlobalRole,
  JourneyProviderType,
  JourneyStatus,
  PaymentStatus,
  PlatformRole,
  VehicleCategory,
  VehicleOperationalStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { createRequireAgencyContext } from '../../middleware/agency-context.js';
import { createRequireAuth } from '../../middleware/authentication.js';
import { errorHandler } from '../../middleware/error-handler.js';
import { createAgencyMembersRouter } from '../../modules/agency-members/agency-members.routes.js';
import { AgencyMembersService } from '../../modules/agency-members/agency-members.service.js';
import { createJourneyOffersRouter } from '../../modules/journey-offers/journey-offers.routes.js';
import { JourneyOffersService } from '../../modules/journey-offers/journey-offers.service.js';
import { createUsersRouter } from '../../modules/users/users.routes.js';
import { UsersService } from '../../modules/users/users.service.js';
import { createVehiclesRouter } from '../../modules/vehicles/vehicles.routes.js';
import { VehiclesService } from '../../modules/vehicles/vehicles.service.js';
import { DevMockMapsProvider } from '../../providers/maps/routing-providers.js';
import { ACCOUNT_STATUSES, GLOBAL_ROLES } from '../../shared/constants/roles.js';
import { buildOpenApiDocument } from '../../shared/contracts/openapi.js';

const USER_OWNER = '11111111-1111-4111-8111-111111111111';
const USER_DRIVER = '22222222-2222-4222-8222-222222222222';
const USER_OUTSIDER = '33333333-3333-4333-8333-333333333333';
const USER_ADMIN = '44444444-4444-4444-8444-444444444444';
const AGENCY_ID = '55555555-5555-4555-8555-555555555555';
const DRIVER_PROFILE_ID = '66666666-6666-4666-8666-666666666666';
const VEHICLE_ID = '77777777-7777-4777-8777-777777777777';
const JOURNEY_ID = '88888888-8888-4888-8888-888888888888';

function makeSessionResolver(): SessionResolver {
  return (headers) => {
    const auth = headers.authorization;
    if (!auth) {
      return Promise.resolve(null);
    }

    const baseUser = {
      emailVerified: true,
      phoneNumber: '+919876543210',
      phoneNumberVerified: true,
      accountStatus: ACCOUNT_STATUSES.ACTIVE,
      isActive: true,
      isPlatformReviewer: false,
      platformRoles: [],
    };

    if (auth === 'Bearer admin') {
      return Promise.resolve({
        user: {
          ...baseUser,
          id: USER_ADMIN,
          email: 'admin@ishaara.test',
          name: 'Platform Admin',
          globalRole: GLOBAL_ROLES.PASSENGER,
          isPlatformReviewer: true,
          platformRoles: [PlatformRole.PLATFORM_ADMIN],
        },
        session: {
          id: 's-admin',
          userId: USER_ADMIN,
          expiresAt: new Date(Date.now() + 60_000),
          token: 't-admin',
        },
      });
    }

    if (auth === 'Bearer owner') {
      return Promise.resolve({
        user: {
          ...baseUser,
          id: USER_OWNER,
          email: 'owner@ishaara.test',
          name: 'Agency Owner',
          globalRole: GLOBAL_ROLES.PASSENGER,
        },
        session: {
          id: 's-owner',
          userId: USER_OWNER,
          expiresAt: new Date(Date.now() + 60_000),
          token: 't-owner',
        },
      });
    }

    if (auth === 'Bearer driver') {
      return Promise.resolve({
        user: {
          ...baseUser,
          id: USER_DRIVER,
          email: 'driver@ishaara.test',
          name: 'Driver User',
          globalRole: GLOBAL_ROLES.INDIVIDUAL_DRIVER,
        },
        session: {
          id: 's-driver',
          userId: USER_DRIVER,
          expiresAt: new Date(Date.now() + 60_000),
          token: 't-driver',
        },
      });
    }

    if (auth === 'Bearer outsider') {
      return Promise.resolve({
        user: {
          ...baseUser,
          id: USER_OUTSIDER,
          email: 'outsider@ishaara.test',
          name: 'Outsider',
          globalRole: GLOBAL_ROLES.PASSENGER,
        },
        session: {
          id: 's-outsider',
          userId: USER_OUTSIDER,
          expiresAt: new Date(Date.now() + 60_000),
          token: 't-outsider',
        },
      });
    }

    return Promise.resolve(null);
  };
}

describe('Phase 7B Backend Gaps, CORS, Mock Maps & OpenAPI', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('allows configured frontend origins with credentials and blocks untrusted origins', async () => {
    const previousOrigins = [...env.CORS_ALLOWED_ORIGINS];
    env.CORS_ALLOWED_ORIGINS.splice(
      0,
      env.CORS_ALLOWED_ORIGINS.length,
      'http://localhost:3000',
      'http://localhost:3001',
      'http://localhost:3002',
      'http://localhost:3003',
      'http://localhost:3004',
    );

    try {
      const app = createApp({
        mountBetterAuth: false,
        sessionResolver: makeSessionResolver(),
        checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
        checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
      });

      for (const origin of [
        'http://localhost:3000',
        'http://localhost:3002',
        'http://localhost:3003',
        'http://localhost:3004',
      ]) {
        const res = await request(app).get('/health').set('Origin', origin);
        expect(res.status).toBe(200);
        expect(res.headers['access-control-allow-origin']).toBe(origin);
        expect(res.headers['access-control-allow-credentials']).toBe('true');
      }

      const denied = await request(app).get('/health').set('Origin', 'https://evil.example.com');
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('CORS_DENIED');
    } finally {
      env.CORS_ALLOWED_ORIGINS.splice(0, env.CORS_ALLOWED_ORIGINS.length, ...previousOrigins);
    }
  });

  it('BG-1: exposes server-derived platformRoles and platformPermissions via GET /users/me', async () => {
    const authMiddleware = createRequireAuth(makeSessionResolver());
    const usersService = new UsersService({
      findProfileById: (id) =>
        Promise.resolve({
          id,
          name: 'Platform Admin',
          email: 'admin@ishaara.test',
          emailVerified: true,
          phoneNumber: '+919876543210',
          phoneNumberVerified: true,
          globalRole: GlobalRole.PASSENGER,
          accountStatus: AccountStatus.ACTIVE,
          isPlatformReviewer: id === USER_ADMIN,
          image: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          agencyMemberships: [],
        }),
      updateSelfProfile: () => Promise.resolve(null),
      findAccountStatus: () => Promise.resolve(null),
      transitionAccountLifecycle: () => Promise.resolve(null),
      listSessions: () => Promise.resolve([]),
      revokeOwnedSession: () => Promise.resolve(false),
    });

    const app = express();
    app.use(express.json());
    app.use('/api/v1/users', createUsersRouter({ authMiddleware, service: usersService }));
    app.use(errorHandler);

    const unauth = await request(app).get('/api/v1/users/me');
    expect(unauth.status).toBe(401);

    const adminRes = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', 'Bearer admin');
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.data.isPlatformReviewer).toBe(true);
    expect(adminRes.body.data.platformRoles).toContain('PLATFORM_ADMIN');
    expect(adminRes.body.data.platformPermissions).toContain('platform:overview:read');
    expect(adminRes.body.data.platformPermissions).toContain('platform:roles:manage');

    const outsiderRes = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', 'Bearer outsider')
      .set('x-platform-role', 'PLATFORM_ADMIN');
    expect(outsiderRes.status).toBe(200);
    expect(outsiderRes.body.data.platformRoles).toEqual([]);
    expect(outsiderRes.body.data.platformPermissions).toEqual([]);
  });

  it('BG-2: scopes GET /vehicles by authenticated driver and authorized agency membership', async () => {
    const authMiddleware = createRequireAuth(makeSessionResolver());
    const listVehiclesMock = vi.fn().mockResolvedValue({
      items: [
        {
          id: VEHICLE_ID,
          agencyId: AGENCY_ID,
          ownerDriverProfileId: null,
          registrationNumber: 'UP93AB1234',
          category: VehicleCategory.BUS,
          manufacturer: 'Tata',
          model: 'Starbus',
          manufacturingYear: 2024,
          seatingCapacity: 32,
          fuelType: FuelType.DIESEL,
          verificationStatus: WorkflowVerificationStatus.APPROVED,
          operationalStatus: VehicleOperationalStatus.ACTIVE,
          isActive: true,
          activeAssignment: null,
          documents: [],
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      total: 1,
    });

    const vehiclesService = new VehiclesService({
      isAgencyManagerOrOwner: (userId, agencyId) =>
        Promise.resolve(userId === USER_OWNER && agencyId === AGENCY_ID),
      isAgencyMember: (userId, agencyId) =>
        Promise.resolve(
          (userId === USER_OWNER || userId === USER_DRIVER) && agencyId === AGENCY_ID,
        ),
      findDriverProfileIdByUserId: (userId) =>
        Promise.resolve(userId === USER_DRIVER ? DRIVER_PROFILE_ID : null),
      isDriverInAgency: () => Promise.resolve(true),
      findById: () => Promise.resolve(null),
      listVehicles: listVehiclesMock,
      createVehicle: () => {
        throw new Error('unused');
      },
      updateVehicle: () => {
        throw new Error('unused');
      },
      assignDriver: () => {
        throw new Error('unused');
      },
      unassignDriver: () => {
        throw new Error('unused');
      },
      isStorageObjectReadyForUser: () => Promise.resolve(false),
      submitDocument: () => {
        throw new Error('unused');
      },
    });

    const app = express();
    app.use('/api/v1/vehicles', createVehiclesRouter({ authMiddleware, service: vehiclesService }));
    app.use(errorHandler);

    const ownerRes = await request(app)
      .get(`/api/v1/vehicles?agencyId=${AGENCY_ID}`)
      .set('Authorization', 'Bearer owner');
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.body.data).toHaveLength(1);
    expect(listVehiclesMock).toHaveBeenCalledWith(expect.objectContaining({ agencyId: AGENCY_ID }));

    const driverInAgencyRes = await request(app)
      .get(`/api/v1/vehicles?agencyId=${AGENCY_ID}`)
      .set('Authorization', 'Bearer driver');
    expect(driverInAgencyRes.status).toBe(200);
    expect(listVehiclesMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        agencyId: AGENCY_ID,
        driverProfileId: DRIVER_PROFILE_ID,
        assignedOnly: true,
      }),
    );

    const driverOwnRes = await request(app)
      .get('/api/v1/vehicles')
      .set('Authorization', 'Bearer driver');
    expect(driverOwnRes.status).toBe(200);
    expect(listVehiclesMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ driverProfileId: DRIVER_PROFILE_ID }),
    );

    const crossTenant = await request(app)
      .get(`/api/v1/vehicles?agencyId=${AGENCY_ID}`)
      .set('Authorization', 'Bearer outsider');
    expect(crossTenant.status).toBe(403);

    const nonDriverNoAgency = await request(app)
      .get('/api/v1/vehicles')
      .set('Authorization', 'Bearer outsider');
    expect(nonDriverNoAgency.status).toBe(403);
  });

  it('BG-3: enforces strict agency tenant isolation on GET /journeys/agencies/:agencyId', async () => {
    const authMiddleware = createRequireAuth(makeSessionResolver());
    const agencyContextFactory = (allowedRoles: readonly AgencyRole[]) =>
      createRequireAgencyContext(allowedRoles, {
        findActiveMembership: (userId, agencyId) => {
          if (userId === USER_OWNER && agencyId === AGENCY_ID) {
            return Promise.resolve({
              membershipId: 'm-owner',
              agencyId: AGENCY_ID,
              role: AgencyRole.AGENCY_OWNER,
            });
          }
          if (userId === USER_DRIVER && agencyId === AGENCY_ID) {
            return Promise.resolve({
              membershipId: 'm-driver',
              agencyId: AGENCY_ID,
              role: AgencyRole.AGENCY_DRIVER,
            });
          }
          return Promise.resolve(null);
        },
      });

    const journeyService = new JourneyOffersService({
      loadPublishingContext: () => {
        throw new Error('unused');
      },
      findDriverProfileIdByUserId: () => Promise.resolve(null),
      findById: () => Promise.resolve(null),
      listByDriverProfile: () => Promise.resolve({ items: [], total: 0 }),
      listByAgency: () =>
        Promise.resolve({
          items: [
            {
              id: JOURNEY_ID,
              driverProfileId: DRIVER_PROFILE_ID,
              agencyId: AGENCY_ID,
              vehicleId: VEHICLE_ID,
              providerType: JourneyProviderType.AGENCY,
              originLabel: 'SRGI Gate 1',
              originLatitude: 25.4484,
              originLongitude: 78.5685,
              destinationLabel: 'BHU Gate',
              destinationLatitude: 25.2677,
              destinationLongitude: 82.9913,
              routeGeoJson: null,
              routePolyline: null,
              routeDistanceMeters: 5800,
              routeDurationSeconds: 900,
              routingProviderName: 'mock-dev',
              departureTime: new Date(),
              estimatedArrivalTime: new Date(),
              totalVehicleCapacity: 32,
              publishedSeats: 20,
              reservedSeats: 4,
              availableSeats: 16,
              farePerSeatMinor: 1500,
              currency: 'INR',
              maxDetourMeters: 3000,
              maxDetourSeconds: 600,
              pickupFlexibilityMeters: 500,
              dropoffFlexibilityMeters: 500,
              status: JourneyStatus.PUBLISHED,
              publishedAt: new Date(),
              cancelledAt: null,
              expiredAt: null,
              cancellationReason: null,
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          ],
          total: 1,
        }),
      createDraft: () => {
        throw new Error('unused');
      },
      updateJourney: () => {
        throw new Error('unused');
      },
      publishJourney: () => {
        throw new Error('unused');
      },
      cancelJourney: () => {
        throw new Error('unused');
      },
    });

    const app = express();
    app.use(
      '/api/v1/journeys',
      createJourneyOffersRouter({
        authMiddleware,
        agencyContextFactory,
        service: journeyService,
      }),
    );
    app.use(errorHandler);

    const ownerRes = await request(app)
      .get(`/api/v1/journeys/agencies/${AGENCY_ID}`)
      .set('Authorization', 'Bearer owner');
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.body.data).toHaveLength(1);
    expect(ownerRes.body.meta.pagination.total).toBe(1);

    const driverDenied = await request(app)
      .get(`/api/v1/journeys/agencies/${AGENCY_ID}`)
      .set('Authorization', 'Bearer driver');
    expect(driverDenied.status).toBe(403);

    const outsiderDenied = await request(app)
      .get(`/api/v1/journeys/agencies/${AGENCY_ID}`)
      .set('Authorization', 'Bearer outsider');
    expect(outsiderDenied.status).toBe(403);
  });

  it('BG-4: returns paginated user-scoped payment history via GET /payments/me', async () => {
    const findManySpy = vi.spyOn(prisma.paymentTransaction, 'findMany').mockResolvedValue([
      {
        id: '99999999-9999-4999-8999-999999999999',
        bookingId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        passengerUserId: USER_OUTSIDER,
        providerName: 'razorpay',
        providerOrderId: 'order_test_1',
        providerPaymentId: 'pay_test_1',
        amountMinorUnits: 2000,
        currency: 'INR',
        status: PaymentStatus.CAPTURED,
        isMock: false,
        idempotencyKey: 'idem-123456',
        capturedAt: new Date(),
        failedAt: null,
        failureReason: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        refunds: [],
      } as never,
    ]);
    const countSpy = vi.spyOn(prisma.paymentTransaction, 'count').mockResolvedValue(1);

    const app = createApp({
      mountBetterAuth: false,
      sessionResolver: makeSessionResolver(),
      checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
      checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
    });

    const unauth = await request(app).get('/api/v1/payments/me');
    expect(unauth.status).toBe(401);

    const res = await request(app)
      .get('/api/v1/payments/me?status=CAPTURED&page=1&limit=10')
      .set('Authorization', 'Bearer outsider');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].providerOrderId).toBe('order_test_1');
    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { passengerUserId: USER_OUTSIDER, status: PaymentStatus.CAPTURED },
        skip: 0,
        take: 10,
      }),
    );
    expect(countSpy).toHaveBeenCalledWith({
      where: { passengerUserId: USER_OUTSIDER, status: PaymentStatus.CAPTURED },
    });
  });

  it('BG-5: exposes tenant-isolated agency driver roster via GET /agencies/:agencyId/drivers', async () => {
    const authMiddleware = createRequireAuth(makeSessionResolver());
    const agencyContextFactory = (allowedRoles: readonly AgencyRole[]) =>
      createRequireAgencyContext(allowedRoles, {
        findActiveMembership: (userId, agencyId) => {
          if (userId === USER_OWNER && agencyId === AGENCY_ID) {
            return Promise.resolve({
              membershipId: 'm-owner',
              agencyId: AGENCY_ID,
              role: AgencyRole.AGENCY_OWNER,
            });
          }
          return Promise.resolve(null);
        },
      });

    const service = new AgencyMembersService({
      listByAgency: () => Promise.resolve([]),
      listDriversByAgency: () =>
        Promise.resolve([
          {
            id: 'ad-1',
            agencyId: AGENCY_ID,
            driverProfileId: DRIVER_PROFILE_ID,
            approvalStatus: VerificationStatus.VERIFIED,
            onboardingStatus: DriverOnboardingStatus.APPROVED,
            canPublishJourneys: true,
            isActive: true,
            approvedAt: new Date(),
            suspendedAt: null,
            rejectionReason: null,
            userId: USER_DRIVER,
            userName: 'Driver User',
            userEmail: 'driver@ishaara.test',
            userPhoneNumber: '+919876543210',
          },
        ]),
      updateMembership: () => Promise.resolve(null),
      revokeMembership: () => Promise.resolve(null),
      reviewAgencyDriver: () => Promise.resolve(null),
    });

    const app = express();
    app.use(
      '/api/v1/agencies',
      createAgencyMembersRouter({ authMiddleware, agencyContextFactory, service }),
    );
    app.use(errorHandler);

    const ownerRes = await request(app)
      .get(`/api/v1/agencies/${AGENCY_ID}/drivers`)
      .set('Authorization', 'Bearer owner');
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.body.data[0].driverProfileId).toBe(DRIVER_PROFILE_ID);

    const outsiderRes = await request(app)
      .get(`/api/v1/agencies/${AGENCY_ID}/drivers`)
      .set('Authorization', 'Bearer outsider');
    expect(outsiderRes.status).toBe(403);
  });

  it('enforces mock-dev maps allowance in development and strict block in production', async () => {
    const devMaps = new DevMockMapsProvider('development');
    const route = await devMaps.calculateRoute(
      { latitude: 25.4484, longitude: 78.5685 },
      { latitude: 25.501, longitude: 78.612 },
    );
    expect(route.isMock).toBe(true);
    expect(route.distanceMeters).toBeGreaterThan(0);

    expect(() => new DevMockMapsProvider('production')).toThrow(/forbidden in production/i);
  });

  it('documents BG-2, BG-3, BG-4, and BG-5 paths in OpenAPI 3.1 spec', () => {
    const doc = buildOpenApiDocument('http://localhost:3001/api/v1');
    expect(doc.paths?.['/vehicles']?.get).toBeDefined();
    expect(doc.paths?.['/journeys/agencies/{agencyId}']?.get).toBeDefined();
    expect(doc.paths?.['/payments/me']?.get).toBeDefined();
    expect(doc.paths?.['/agencies/{agencyId}/drivers']?.get).toBeDefined();
    expect(doc.paths?.['/users/me']?.get).toBeDefined();
  });
});
