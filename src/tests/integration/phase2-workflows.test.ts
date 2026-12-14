import { S3Client } from '@aws-sdk/client-s3';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { SessionVerificationResult } from '../../auth/session.service.js';
import {
  AccountStatus,
  AgencyOperationalStatus,
  AgencyRole,
  DocumentOwnerType,
  DocumentType,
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
import { createRequireAuth } from '../../middleware/authentication.js';
import { errorHandler } from '../../middleware/error-handler.js';
import { createAgenciesRouter } from '../../modules/agencies/agencies.routes.js';
import { AgenciesService } from '../../modules/agencies/agencies.service.js';
import { createPublicInvitationsRouter } from '../../modules/driver-invitations/driver-invitations.routes.js';
import { DriverInvitationsService } from '../../modules/driver-invitations/driver-invitations.service.js';
import { createDriversRouter } from '../../modules/drivers/drivers.routes.js';
import { DriversService } from '../../modules/drivers/drivers.service.js';
import { createPassengersRouter } from '../../modules/passengers/passengers.routes.js';
import { PassengersService } from '../../modules/passengers/passengers.service.js';
import { createUsersRouter } from '../../modules/users/users.routes.js';
import { UsersService } from '../../modules/users/users.service.js';
import { createVehiclesRouter } from '../../modules/vehicles/vehicles.routes.js';
import { VehiclesService } from '../../modules/vehicles/vehicles.service.js';
import { DocumentsService } from '../../modules/verification/documents.service.js';
import {
  createDocumentsRouter,
  createVerificationRouter,
} from '../../modules/verification/verification.routes.js';
import { VerificationService } from '../../modules/verification/verification.service.js';
import { S3CompatibleStorageProvider } from '../../providers/storage/s3-storage.provider.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const REVIEWER_ID = '99999999-9999-4999-8999-999999999999';
const DRIVER_PROFILE_ID = '22222222-2222-4222-8222-222222222222';
const AGENCY_ID = '33333333-3333-4333-8333-333333333333';
const VEHICLE_ID = '44444444-4444-4444-8444-444444444444';
const STORAGE_OBJECT_ID = '55555555-5555-4555-8555-555555555555';
const CASE_ID = '66666666-6666-4666-8666-666666666666';

function buildAuth(
  overrides: Partial<SessionVerificationResult['user']> = {},
): SessionVerificationResult {
  return {
    user: {
      id: USER_ID,
      email: 'driver@ishaara.local',
      emailVerified: true,
      name: 'Asha Driver',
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
      id: '77777777-7777-4777-8777-777777777777',
      userId: overrides.id ?? USER_ID,
      expiresAt: new Date(Date.now() + 3600_000),
      token: 'tok',
    },
  };
}

describe('Phase 2 module integration workflows', () => {
  it('supports user profile update, deactivation, and session revocation', async () => {
    let accountStatus: AccountStatus = AccountStatus.ACTIVE;
    const usersService = new UsersService({
      findProfileById: (id) =>
        Promise.resolve({
          id,
          name: 'Asha Driver',
          email: 'driver@ishaara.local',
          emailVerified: true,
          phoneNumber: '+919876543210',
          phoneNumberVerified: true,
          globalRole: GlobalRole.PASSENGER,
          accountStatus,
          image: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          agencyMemberships: [],
        }),
      updateSelfProfile: (id, data) =>
        Promise.resolve({
          id,
          name: data.name ?? 'Asha Driver',
          email: 'driver@ishaara.local',
          emailVerified: true,
          phoneNumber: '+919876543210',
          phoneNumberVerified: true,
          globalRole: GlobalRole.PASSENGER,
          accountStatus,
          image: data.image ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
          agencyMemberships: [],
        }),
      findAccountStatus: (id) =>
        Promise.resolve({
          id,
          accountStatus,
          isActive: accountStatus === AccountStatus.ACTIVE,
          deactivatedAt: null,
          deletionRequestedAt: null,
          deletedAt: null,
        }),
      transitionAccountLifecycle: ({ userId, nextStatus }) => {
        accountStatus = nextStatus;
        return Promise.resolve({
          id: userId,
          accountStatus: nextStatus,
          isActive: false,
          deactivatedAt: new Date(),
          deletionRequestedAt: null,
          deletedAt: null,
        });
      },
      listSessions: () =>
        Promise.resolve([
          {
            id: '77777777-7777-4777-8777-777777777777',
            ipAddress: '127.0.0.1',
            userAgent: 'vitest',
            expiresAt: new Date(Date.now() + 3600_000),
            createdAt: new Date(),
            isCurrent: true,
          },
        ]),
      revokeOwnedSession: () => Promise.resolve(true),
    });

    const app = express();
    app.use(express.json());
    app.use(
      '/api/v1/users',
      createUsersRouter({
        authMiddleware: createRequireAuth(() => Promise.resolve(buildAuth())),
        service: usersService,
      }),
    );
    app.use(errorHandler);

    const patchRes = await request(app).patch('/api/v1/users/me').send({ name: 'Asha Updated' });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.name).toBe('Asha Updated');

    const sessionsRes = await request(app).get('/api/v1/users/me/sessions');
    expect(sessionsRes.status).toBe(200);
    expect(sessionsRes.body.data).toHaveLength(1);

    const deactivateRes = await request(app)
      .post('/api/v1/users/me/deactivate')
      .send({ reason: 'Taking a break' });
    expect(deactivateRes.status).toBe(200);
    expect(deactivateRes.body.data.accountStatus).toBe(AccountStatus.DEACTIVATED);
    expect(deactivateRes.body.data.isActive).toBe(false);
  });

  it('supports passenger profile completion and driver onboarding + document submission', async () => {
    const passengersService = new PassengersService({
      findByUserId: () => Promise.resolve(null),
      isOwnedUploadedObject: () => Promise.resolve(true),
      upsertProfile: ({ userId, data, isProfileCompleted }) =>
        Promise.resolve({
          id: '88888888-8888-4888-8888-888888888888',
          userId,
          profilePhotoObjectKey: data.profilePhotoObjectKey ?? null,
          emergencyContactName: data.emergencyContactName ?? null,
          emergencyContactPhone: data.emergencyContactPhone ?? null,
          preferences: data.preferences ?? null,
          isProfileCompleted,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
    });

    const driversService = new DriversService({
      findByUserId: () =>
        Promise.resolve({
          id: DRIVER_PROFILE_ID,
          userId: USER_ID,
          driverCategory: DriverCategory.INDIVIDUAL,
          profilePhotoObjectKey: null,
          verificationStatus: VerificationStatus.UNVERIFIED,
          workflowStatus: WorkflowVerificationStatus.NOT_SUBMITTED,
          onboardingStatus: DriverOnboardingStatus.PROFILE_COMPLETED,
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
      upsertOnboarding: ({ userId, input }) =>
        Promise.resolve({
          id: DRIVER_PROFILE_ID,
          userId,
          driverCategory: input.driverCategory,
          profilePhotoObjectKey: null,
          verificationStatus: VerificationStatus.UNVERIFIED,
          workflowStatus: WorkflowVerificationStatus.NOT_SUBMITTED,
          onboardingStatus: DriverOnboardingStatus.PROFILE_COMPLETED,
          licenceReference: input.licenceReference ?? null,
          licenceExpiresAt: null,
          isPlatformApproved: false,
          approvedAt: null,
          rejectionReason: null,
          isAvailable: false,
          agencyAssociations: [],
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      updateProfile: () => Promise.resolve(null),
      getVerificationView: () =>
        Promise.resolve({
          driverProfileId: DRIVER_PROFILE_ID,
          workflowStatus: WorkflowVerificationStatus.PENDING_REVIEW,
          onboardingStatus: DriverOnboardingStatus.DOCUMENTS_SUBMITTED,
          isPlatformApproved: false,
          rejectionReason: null,
          activeCaseId: CASE_ID,
          documents: [],
        }),
      submitDocument: ({ driverProfileId, input }) =>
        Promise.resolve({
          driverProfileId,
          workflowStatus: WorkflowVerificationStatus.PENDING_REVIEW,
          onboardingStatus: DriverOnboardingStatus.DOCUMENTS_SUBMITTED,
          isPlatformApproved: false,
          rejectionReason: null,
          activeCaseId: CASE_ID,
          documents: [
            {
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              documentType: input.documentType,
              storageObjectId: input.storageObjectId,
              expiresAt: null,
              status: WorkflowVerificationStatus.PENDING_REVIEW,
              rejectionReason: null,
              createdAt: new Date(),
            },
          ],
        }),
    });

    const app = express();
    app.use(express.json());
    const auth = createRequireAuth(() => Promise.resolve(buildAuth()));
    app.use(
      '/api/v1/passengers',
      createPassengersRouter({ authMiddleware: auth, service: passengersService }),
    );
    app.use(
      '/api/v1/drivers',
      createDriversRouter({ authMiddleware: auth, service: driversService }),
    );
    app.use(errorHandler);

    const paxRes = await request(app).put('/api/v1/passengers/me').send({
      emergencyContactName: 'Ravi Kumar',
      emergencyContactPhone: '+919811112222',
    });
    expect(paxRes.status).toBe(200);
    expect(paxRes.body.data.isProfileCompleted).toBe(true);

    const onboardRes = await request(app).post('/api/v1/drivers/onboard').send({
      driverCategory: 'INDIVIDUAL',
      licenceReference: 'KA01-2026-0001',
    });
    expect(onboardRes.status).toBe(201);
    expect(onboardRes.body.data.isPlatformApproved).toBe(false);

    const docRes = await request(app).post('/api/v1/drivers/me/documents').send({
      storageObjectId: STORAGE_OBJECT_ID,
      documentType: DocumentType.DRIVING_LICENCE,
      documentNumber: 'KA0120260001',
    });
    expect(docRes.status).toBe(201);
    expect(docRes.body.data.workflowStatus).toBe(WorkflowVerificationStatus.PENDING_REVIEW);
  });

  it('supports agency registration, invitation acceptance, storage signed URLs, verification review, and vehicles', async () => {
    const agenciesService = new AgenciesService({
      createAgencyWithOwner: ({ ownerUserId, slug, input }) =>
        Promise.resolve({
          id: AGENCY_ID,
          name: input.name,
          legalName: input.legalName ?? input.name,
          displayName: input.displayName ?? input.name,
          slug,
          contactEmail: input.contactEmail ?? null,
          contactPhone: input.contactPhone ?? null,
          addressLine1: null,
          city: null,
          state: null,
          postalCode: null,
          country: input.country,
          registrationNumber: null,
          verificationStatus: VerificationStatus.PENDING,
          workflowStatus: WorkflowVerificationStatus.NOT_SUBMITTED,
          operationalStatus: AgencyOperationalStatus.INACTIVE,
          ownerId: ownerUserId,
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      findById: () => Promise.resolve(null),
      updateAgency: () => Promise.resolve(null),
      isStorageObjectReadyForUser: () => Promise.resolve(true),
      getVerificationView: () => Promise.resolve(null),
      submitAgencyDocument: () => Promise.reject(new Error('not used')),
    });

    const invitationsService = new DriverInvitationsService({
      createInvitation: () => Promise.reject(new Error('not used')),
      listByAgency: () => Promise.resolve([]),
      resendInvitation: () => Promise.resolve(null),
      revokeInvitation: () => Promise.resolve(null),
      findByTokenHash: () =>
        Promise.resolve({
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          agencyId: AGENCY_ID,
          agencyName: 'Metro Travels',
          agencySlug: 'metro-travels-123abc',
          phoneNumber: '+919876543210',
          email: null,
          targetRole: AgencyRole.AGENCY_DRIVER,
          status: InvitationStatus.PENDING,
          expiresAt: new Date(Date.now() + 3600_000),
          acceptedByUserId: null,
        }),
      markExpired: () => Promise.resolve(),
      acceptInvitation: ({ invitationId, userId }) =>
        Promise.resolve({
          invitationId,
          agencyId: AGENCY_ID,
          membershipId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          role: AgencyRole.AGENCY_DRIVER,
          driverProfileId: DRIVER_PROFILE_ID,
          alreadyAccepted: userId === 'already',
        }),
      rejectInvitation: () => Promise.resolve(),
    });

    // Real S3CompatibleStorageProvider with real S3Client (presigned URLs are signed locally offline)
    const realS3Client = new S3Client({
      region: 'ap-south-1',
      endpoint: 'https://proj.supabase.co/storage/v1/s3',
      forcePathStyle: true,
      credentials: { accessKeyId: 'test-access', secretAccessKey: 'test-secret' },
    });

    const s3Provider = new S3CompatibleStorageProvider(
      {
        providerName: 'supabase',
        bucket: 'ishaara-private',
        region: 'ap-south-1',
        endpoint: 'https://proj.supabase.co/storage/v1/s3',
        accessKeyId: 'test-access',
        secretAccessKey: 'test-secret',
      },
      realS3Client,
    );

    const docsService = new DocumentsService(
      {
        canUploadForScope: () => Promise.resolve({ authorized: true, resolvedOwnerId: USER_ID }),
        createPendingStorageObject: ({
          ownerUserId,
          objectKey,
          bucket,
          mimeType,
          fileExtension,
          sizeBytes,
        }) =>
          Promise.resolve({
            id: STORAGE_OBJECT_ID,
            objectKey,
            bucket,
            ownerUserId,
            mimeType,
            fileExtension,
            sizeBytes,
            uploadStatus: StorageUploadStatus.PENDING_UPLOAD,
            uploadedAt: null,
          }),
        findStorageObjectById: () =>
          Promise.resolve({
            storageObject: {
              id: STORAGE_OBJECT_ID,
              objectKey: 'private/drivers/u/kyc/doc.pdf',
              bucket: 'ishaara-private',
              ownerUserId: USER_ID,
              mimeType: 'application/pdf',
              fileExtension: '.pdf',
              sizeBytes: 2048,
              uploadStatus: StorageUploadStatus.UPLOADED,
              uploadedAt: new Date(),
            },
            documentRecord: null,
          }),
        markUploaded: () =>
          Promise.resolve({
            id: STORAGE_OBJECT_ID,
            objectKey: 'private/drivers/u/kyc/doc.pdf',
            bucket: 'ishaara-private',
            ownerUserId: USER_ID,
            mimeType: 'application/pdf',
            fileExtension: '.pdf',
            sizeBytes: 2048,
            uploadStatus: StorageUploadStatus.UPLOADED,
            uploadedAt: new Date(),
          }),
        isAgencyManagerOrOwner: () => Promise.resolve(false),
      },
      () => s3Provider,
    );

    const verificationService = new VerificationService({
      findCaseById: () => Promise.resolve(null),
      canUserViewCase: () => Promise.resolve(true),
      transitionCase: ({ caseId, targetStatus, reviewerUserId }) =>
        Promise.resolve({
          updatedCase: {
            id: caseId,
            ownerType: DocumentOwnerType.DRIVER,
            driverProfileId: DRIVER_PROFILE_ID,
            agencyId: null,
            vehicleId: null,
            status: targetStatus,
            submittedByUserId: USER_ID,
            submittedAt: new Date(),
            reviewerId: reviewerUserId,
            reviewedAt: new Date(),
            rejectionReason: null,
            resubmissionNotes: null,
            documents: [],
            reviewHistory: [],
          },
        }),
    });

    const vehiclesService = new VehiclesService({
      isAgencyManagerOrOwner: () => Promise.resolve(true),
      isAgencyMember: () => Promise.resolve(true),
      findDriverProfileIdByUserId: () => Promise.resolve(DRIVER_PROFILE_ID),
      isDriverInAgency: () => Promise.resolve(true),
      findById: () =>
        Promise.resolve({
          id: VEHICLE_ID,
          agencyId: AGENCY_ID,
          ownerDriverProfileId: null,
          ownerUserId: null,
          registrationNumber: 'KA01AB9999',
          category: VehicleCategory.SUV,
          manufacturer: 'Mahindra',
          model: 'XUV700',
          manufacturingYear: 2024,
          seatingCapacity: 6,
          fuelType: FuelType.DIESEL,
          verificationStatus: WorkflowVerificationStatus.APPROVED,
          operationalStatus: VehicleOperationalStatus.ACTIVE,
          isActive: true,
          activeAssignment: null,
          documents: [],
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      createVehicle: ({ agencyId, input }) =>
        Promise.resolve({
          id: VEHICLE_ID,
          agencyId,
          ownerDriverProfileId: null,
          registrationNumber: input.registrationNumber,
          category: input.category,
          manufacturer: input.manufacturer,
          model: input.model,
          manufacturingYear: input.manufacturingYear,
          seatingCapacity: input.seatingCapacity,
          fuelType: input.fuelType,
          verificationStatus: WorkflowVerificationStatus.NOT_SUBMITTED,
          operationalStatus: VehicleOperationalStatus.INACTIVE,
          isActive: true,
          activeAssignment: null,
          documents: [],
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      updateVehicle: () => Promise.reject(new Error('not used')),
      assignDriver: ({ vehicleId, driverProfileId, agencyId, actorUserId }) =>
        Promise.resolve({
          id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          vehicleId,
          driverProfileId,
          agencyId,
          assignedByUserId: actorUserId,
          isActive: true,
          assignedAt: new Date(),
          unassignedAt: null,
          unassignmentReason: null,
        }),
      unassignDriver: () => Promise.reject(new Error('not used')),
      isStorageObjectReadyForUser: () => Promise.resolve(true),
      submitDocument: () => Promise.reject(new Error('not used')),
    });

    const app = express();
    app.use(express.json());
    let activeUser = buildAuth();
    const auth = createRequireAuth(() => Promise.resolve(activeUser));

    app.use(
      '/api/v1/agencies',
      createAgenciesRouter({ authMiddleware: auth, service: agenciesService }),
    );
    app.use(
      '/api/v1/invitations',
      createPublicInvitationsRouter({ authMiddleware: auth, service: invitationsService }),
    );
    app.use(
      '/api/v1/documents',
      createDocumentsRouter({ authMiddleware: auth, documentsService: docsService }),
    );
    app.use(
      '/api/v1/verification',
      createVerificationRouter({ authMiddleware: auth, verificationService }),
    );
    app.use(
      '/api/v1/vehicles',
      createVehiclesRouter({ authMiddleware: auth, service: vehiclesService }),
    );
    app.use(errorHandler);

    const agencyRes = await request(app).post('/api/v1/agencies').send({ name: 'Metro Travels' });
    expect(agencyRes.status).toBe(201);
    expect(agencyRes.body.data.id).toBe(AGENCY_ID);

    const acceptRes = await request(app).post('/api/v1/invitations/valid-raw-token-12345/accept');
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data.membershipId).toBeDefined();

    const presignRes = await request(app).post('/api/v1/documents/presign-upload').send({
      scope: 'drivers',
      category: 'driving_licence',
      purpose: 'KYC_DOCUMENT',
      fileName: 'dl.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
    });
    expect(presignRes.status).toBe(201);
    expect(presignRes.body.data.uploadUrl).toContain('X-Amz-Signature');

    const dlUrlRes = await request(app).get(`/api/v1/documents/${STORAGE_OBJECT_ID}/download-url`);
    expect(dlUrlRes.status).toBe(200);
    expect(dlUrlRes.body.data.downloadUrl).toContain('X-Amz-Signature');

    activeUser = buildAuth({ id: REVIEWER_ID, isPlatformReviewer: true });
    const approveRes = await request(app)
      .post(`/api/v1/verification/cases/${CASE_ID}/approve`)
      .send({ notes: 'Verified' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.status).toBe(WorkflowVerificationStatus.APPROVED);

    activeUser = buildAuth();
    const vehicleRes = await request(app).post('/api/v1/vehicles').send({
      agencyId: AGENCY_ID,
      registrationNumber: 'KA 01 AB 9999',
      category: 'SUV',
      manufacturer: 'Mahindra',
      model: 'XUV700',
      manufacturingYear: 2024,
      seatingCapacity: 6,
      fuelType: 'DIESEL',
    });
    expect(vehicleRes.status).toBe(201);
    expect(vehicleRes.body.data.registrationNumber).toBe('KA01AB9999');

    const assignRes = await request(app)
      .post(`/api/v1/vehicles/${VEHICLE_ID}/assign-driver`)
      .send({ driverProfileId: DRIVER_PROFILE_ID });
    expect(assignRes.status).toBe(201);
    expect(assignRes.body.data.driverProfileId).toBe(DRIVER_PROFILE_ID);
  });
});
