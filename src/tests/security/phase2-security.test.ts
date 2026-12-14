import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { SessionVerificationResult } from '../../auth/session.service.js';
import {
  AccountStatus,
  AgencyRole,
  DocumentOwnerType,
  DriverCategory,
  DriverOnboardingStatus,
  FuelType,
  GlobalRole,
  InvitationStatus,
  StorageUploadStatus,
  VehicleCategory,
  VehicleOperationalStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { createRequireAgencyContext } from '../../middleware/agency-context.js';
import { createRequireAuth } from '../../middleware/authentication.js';
import { errorHandler } from '../../middleware/error-handler.js';
import { createAgenciesRouter } from '../../modules/agencies/agencies.routes.js';
import { createAgencyMembersRouter } from '../../modules/agency-members/agency-members.routes.js';
import { createPublicInvitationsRouter } from '../../modules/driver-invitations/driver-invitations.routes.js';
import { DriverInvitationsService } from '../../modules/driver-invitations/driver-invitations.service.js';
import { createDriversRouter } from '../../modules/drivers/drivers.routes.js';
import { DriversService } from '../../modules/drivers/drivers.service.js';
import { createUsersRouter } from '../../modules/users/users.routes.js';
import { createVehiclesRouter } from '../../modules/vehicles/vehicles.routes.js';
import { VehiclesService } from '../../modules/vehicles/vehicles.service.js';
import { DocumentsService } from '../../modules/verification/documents.service.js';
import {
  createDocumentsRouter,
  createVerificationRouter,
} from '../../modules/verification/verification.routes.js';
import { DisabledStorageProvider } from '../../providers/storage/storage.provider.js';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const AGENCY_A = '33333333-3333-4333-8333-333333333333';
const AGENCY_B = '44444444-4444-4444-8444-444444444444';
const MEMBERSHIP_ID = '55555555-5555-4555-8555-555555555555';
const DRIVER_PROFILE_ID = '66666666-6666-4666-8666-666666666666';
const VEHICLE_ID = '77777777-7777-4777-8777-777777777777';
const STORAGE_OBJECT_ID = '88888888-8888-4888-8888-888888888888';
const CASE_ID = '99999999-9999-4999-8999-999999999999';

function buildSession(
  overrides: Partial<SessionVerificationResult['user']> = {},
): SessionVerificationResult {
  return {
    user: {
      id: USER_A,
      email: 'usera@ishaara.local',
      emailVerified: true,
      name: 'User A',
      phoneNumber: '+919876543210',
      phoneNumberVerified: true,
      globalRole: GlobalRole.PASSENGER,
      accountStatus: AccountStatus.ACTIVE,
      isActive: true,
      isPlatformReviewer: false,
      platformRoles: [],
      ...overrides,
    },
    session: {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      userId: overrides.id ?? USER_A,
      expiresAt: new Date(Date.now() + 3600_000),
      token: 'tok',
    },
  };
}

describe('Phase 2 security controls & authorization invariants', () => {
  it('blocks unauthenticated requests across protected endpoints', async () => {
    const app = express();
    app.use(express.json());
    const unauth = createRequireAuth(() => Promise.resolve(null));

    app.use('/api/v1/users', createUsersRouter({ authMiddleware: unauth }));
    app.use('/api/v1/drivers', createDriversRouter({ authMiddleware: unauth }));
    app.use('/api/v1/agencies', createAgenciesRouter({ authMiddleware: unauth }));
    app.use('/api/v1/vehicles', createVehiclesRouter({ authMiddleware: unauth }));
    app.use('/api/v1/documents', createDocumentsRouter({ authMiddleware: unauth }));
    app.use('/api/v1/verification', createVerificationRouter({ authMiddleware: unauth }));
    app.use(errorHandler);

    for (const [method, url] of [
      ['get', '/api/v1/users/me'],
      ['get', '/api/v1/drivers/me'],
      ['post', '/api/v1/agencies'],
      ['post', '/api/v1/vehicles'],
      ['post', '/api/v1/documents/presign-upload'],
      ['post', `/api/v1/verification/cases/${CASE_ID}/approve`],
    ] as const) {
      const res = await request(app)[method](url).send({});
      expect(res.status).toBe(401);
    }
  });

  it('prevents mass-assignment of globalRole or privilege fields on user profile update', async () => {
    const app = express();
    app.use(express.json());
    const auth = createRequireAuth(() => Promise.resolve(buildSession()));
    app.use('/api/v1/users', createUsersRouter({ authMiddleware: auth }));
    app.use(errorHandler);

    const res = await request(app).patch('/api/v1/users/me').send({
      name: 'Attacker',
      globalRole: 'INDIVIDUAL_DRIVER',
      isPlatformReviewer: true,
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('enforces agency tenant isolation and owner-only permissions (prevents IDOR & cross-agency access)', async () => {
    const app = express();
    app.use(express.json());

    let currentSession = buildSession({ id: USER_A });
    const auth = createRequireAuth(() => Promise.resolve(currentSession));

    const agencyContextFactory = (allowedRoles: readonly AgencyRole[]) =>
      createRequireAgencyContext(allowedRoles, {
        findActiveMembership: (userId, agencyId) => {
          if (userId === USER_A && agencyId === AGENCY_A) {
            return Promise.resolve({
              membershipId: MEMBERSHIP_ID,
              agencyId: AGENCY_A,
              role: AgencyRole.AGENCY_MANAGER,
            });
          }
          return Promise.resolve(null);
        },
      });

    app.use(
      '/api/v1/agencies',
      createAgenciesRouter({ authMiddleware: auth, agencyContextFactory }),
    );
    app.use(
      '/api/v1/agencies',
      createAgencyMembersRouter({ authMiddleware: auth, agencyContextFactory }),
    );
    app.use(errorHandler);

    // Passenger (not in Agency B) cannot access Agency B
    const crossTenantRes = await request(app).get(`/api/v1/agencies/${AGENCY_B}`);
    expect(crossTenantRes.status).toBe(403);

    // Non-owner (AGENCY_MANAGER in Agency A) cannot perform owner-only agency update or member revocation
    const nonOwnerPatch = await request(app)
      .patch(`/api/v1/agencies/${AGENCY_A}`)
      .send({ name: 'Hijacked' });
    expect(nonOwnerPatch.status).toBe(403);

    const nonOwnerDelete = await request(app).delete(
      `/api/v1/agencies/${AGENCY_A}/members/${MEMBERSHIP_ID}`,
    );
    expect(nonOwnerDelete.status).toBe(403);

    // Completely unrelated Passenger (User B) cannot access Agency A members
    currentSession = buildSession({ id: USER_B });
    const passengerAdminRes = await request(app).get(`/api/v1/agencies/${AGENCY_A}/members`);
    expect(passengerAdminRes.status).toBe(403);
  });

  it('prevents accepting expired or reused driver invitations', async () => {
    let status: InvitationStatus = InvitationStatus.PENDING;
    let expiresAt = new Date(Date.now() - 10_000); // expired
    let acceptedByUserId: string | null = null;

    const invitationsService = new DriverInvitationsService({
      createInvitation: () => Promise.reject(new Error('not used')),
      listByAgency: () => Promise.resolve([]),
      resendInvitation: () => Promise.resolve(null),
      revokeInvitation: () => Promise.resolve(null),
      findByTokenHash: () =>
        Promise.resolve({
          id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          agencyId: AGENCY_A,
          agencyName: 'Agency A',
          agencySlug: 'agency-a',
          phoneNumber: '+919876543210',
          email: null,
          targetRole: AgencyRole.AGENCY_DRIVER,
          status,
          expiresAt,
          acceptedByUserId,
        }),
      markExpired: () => Promise.resolve(),
      acceptInvitation: () => Promise.reject(new Error('should not reach repository')),
      rejectInvitation: () => Promise.resolve(),
    });

    const app = express();
    app.use(express.json());
    let caller = buildSession({ id: USER_A, phoneNumber: '+919876543210' });
    const auth = createRequireAuth(() => Promise.resolve(caller));

    app.use(
      '/api/v1/invitations',
      createPublicInvitationsRouter({ authMiddleware: auth, service: invitationsService }),
    );
    app.use(errorHandler);

    const expiredRes = await request(app).post('/api/v1/invitations/expired-token-123456/accept');
    expect(expiredRes.status).toBe(410);
    expect(expiredRes.body.error.code).toBe('INVITATION_EXPIRED');

    // Reused token already accepted by USER_A cannot be claimed by USER_B
    status = InvitationStatus.ACCEPTED;
    expiresAt = new Date(Date.now() + 3600_000);
    acceptedByUserId = USER_A;
    caller = buildSession({ id: USER_B, phoneNumber: '+919800000000' });

    const reusedRes = await request(app).post('/api/v1/invitations/reused-token-123456/accept');
    expect(reusedRes.status).toBe(403);
    expect(reusedRes.body.error.code).toBe('INVITATION_IDENTITY_MISMATCH');
  });

  it('prevents unauthorized KYC document downloads and non-reviewer verification approvals', async () => {
    const docsService = new DocumentsService(
      {
        canUploadForScope: () => Promise.resolve({ authorized: false, resolvedOwnerId: '' }),
        createPendingStorageObject: () => Promise.reject(new Error('not used')),
        findStorageObjectById: () =>
          Promise.resolve({
            storageObject: {
              id: STORAGE_OBJECT_ID,
              objectKey: 'private/drivers/user-a/kyc/secret.pdf',
              bucket: 'ishaara-private',
              ownerUserId: USER_A,
              mimeType: 'application/pdf',
              fileExtension: '.pdf',
              sizeBytes: 1024,
              uploadStatus: StorageUploadStatus.UPLOADED,
              uploadedAt: new Date(),
            },
            documentRecord: {
              ownerType: DocumentOwnerType.DRIVER,
              ownerUserId: USER_A,
              agencyId: null,
              vehicleId: null,
            },
          }),
        markUploaded: () => Promise.reject(new Error('not used')),
        isAgencyManagerOrOwner: () => Promise.resolve(false),
      },
      () => new DisabledStorageProvider(),
    );

    const app = express();
    app.use(express.json());
    const authUserB = createRequireAuth(() =>
      Promise.resolve(buildSession({ id: USER_B, isPlatformReviewer: false })),
    );

    app.use(
      '/api/v1/documents',
      createDocumentsRouter({ authMiddleware: authUserB, documentsService: docsService }),
    );
    app.use('/api/v1/verification', createVerificationRouter({ authMiddleware: authUserB }));
    app.use(errorHandler);

    const downloadRes = await request(app).get(
      `/api/v1/documents/${STORAGE_OBJECT_ID}/download-url`,
    );
    expect(downloadRes.status).toBe(403);
    expect(downloadRes.body.error.code).toBe('DOCUMENT_ACCESS_DENIED');

    const approveRes = await request(app)
      .post(`/api/v1/verification/cases/${CASE_ID}/approve`)
      .send({});
    expect(approveRes.status).toBe(403);
    expect(approveRes.body.error.code).toBe('REVIEWER_REQUIRED');
  });

  it('blocks unapproved drivers and unapproved vehicles from operational activation or assignment', async () => {
    const driversService = new DriversService({
      findByUserId: () =>
        Promise.resolve({
          id: DRIVER_PROFILE_ID,
          userId: USER_A,
          driverCategory: DriverCategory.INDIVIDUAL,
          profilePhotoObjectKey: null,
          verificationStatus: VerificationStatus.PENDING,
          workflowStatus: WorkflowVerificationStatus.PENDING_REVIEW,
          onboardingStatus: DriverOnboardingStatus.DOCUMENTS_SUBMITTED,
          licenceReference: 'KA01-2026-0001',
          licenceExpiresAt: null,
          isPlatformApproved: false,
          approvedAt: null,
          rejectionReason: null,
          isAvailable: false,
          agencyAssociations: [],
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      isOwnedUploadedObject: () => Promise.resolve(true),
      isStorageObjectReadyForUser: () => Promise.resolve(true),
      upsertOnboarding: () => Promise.reject(new Error('not used')),
      updateProfile: () => Promise.reject(new Error('should not update')),
      getVerificationView: () => Promise.resolve(null),
      submitDocument: () => Promise.reject(new Error('not used')),
    });

    const vehiclesService = new VehiclesService({
      isAgencyManagerOrOwner: () => Promise.resolve(true),
      isAgencyMember: () => Promise.resolve(true),
      findDriverProfileIdByUserId: () => Promise.resolve(DRIVER_PROFILE_ID),
      isDriverInAgency: () => Promise.resolve(true),
      findById: () =>
        Promise.resolve({
          id: VEHICLE_ID,
          agencyId: null,
          ownerDriverProfileId: DRIVER_PROFILE_ID,
          ownerUserId: USER_A,
          registrationNumber: 'KA01AB0001',
          category: VehicleCategory.SEDAN,
          manufacturer: 'Maruti',
          model: 'Dzire',
          manufacturingYear: 2023,
          seatingCapacity: 4,
          fuelType: FuelType.CNG,
          verificationStatus: WorkflowVerificationStatus.PENDING_REVIEW,
          operationalStatus: VehicleOperationalStatus.INACTIVE,
          isActive: true,
          activeAssignment: null,
          documents: [],
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      createVehicle: () => Promise.reject(new Error('not used')),
      updateVehicle: () => Promise.reject(new Error('should not update')),
      assignDriver: () => Promise.reject(new Error('should not assign')),
      unassignDriver: () => Promise.reject(new Error('not used')),
      isStorageObjectReadyForUser: () => Promise.resolve(true),
      submitDocument: () => Promise.reject(new Error('not used')),
    });

    const app = express();
    app.use(express.json());
    const auth = createRequireAuth(() => Promise.resolve(buildSession({ id: USER_A })));
    app.use(
      '/api/v1/drivers',
      createDriversRouter({ authMiddleware: auth, service: driversService }),
    );
    app.use(
      '/api/v1/vehicles',
      createVehiclesRouter({ authMiddleware: auth, service: vehiclesService }),
    );
    app.use(errorHandler);

    const driverAvailRes = await request(app)
      .patch('/api/v1/drivers/me')
      .send({ isAvailable: true });
    expect(driverAvailRes.status).toBe(403);
    expect(driverAvailRes.body.error.code).toBe('DRIVER_NOT_APPROVED');

    const vehicleActivateRes = await request(app)
      .patch(`/api/v1/vehicles/${VEHICLE_ID}`)
      .send({ operationalStatus: 'ACTIVE' });
    expect(vehicleActivateRes.status).toBe(403);
    expect(vehicleActivateRes.body.error.code).toBe('VEHICLE_NOT_APPROVED');

    const vehicleAssignRes = await request(app)
      .post(`/api/v1/vehicles/${VEHICLE_ID}/assign-driver`)
      .send({ driverProfileId: DRIVER_PROFILE_ID });
    expect(vehicleAssignRes.status).toBe(403);
    expect(vehicleAssignRes.body.error.code).toBe('VEHICLE_NOT_APPROVED');

    // Also test cross-driver profile/vehicle read protection (Driver B cannot view Driver A's vehicle)
    const appDriverB = express();
    app.use(express.json());
    const authB = createRequireAuth(() => Promise.resolve(buildSession({ id: USER_B })));
    appDriverB.use(
      '/api/v1/vehicles',
      createVehiclesRouter({ authMiddleware: authB, service: vehiclesService }),
    );
    appDriverB.use(errorHandler);

    const otherDriverVehicleRes = await request(appDriverB).get(`/api/v1/vehicles/${VEHICLE_ID}`);
    expect(otherDriverVehicleRes.status).toBe(403);
  });
});
