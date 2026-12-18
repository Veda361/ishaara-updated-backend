import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import type { SessionResolver } from '../../auth/session.service.js';
import {
  AccountStatus,
  DocumentOwnerType,
  DocumentType,
  DriverCategory,
  GlobalRole,
  PlatformRole,
  StorageUploadStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { createRequireAuth } from '../../middleware/authentication.js';
import { errorHandler } from '../../middleware/error-handler.js';
import {
  adminDriverVerificationService,
  maskPhoneNumber,
  summarizeCaseDocuments,
} from '../../modules/admin/admin-driver-verification.service.js';
import { DocumentsService } from '../../modules/verification/documents.service.js';
import {
  createDocumentsRouter,
  createVerificationRouter,
} from '../../modules/verification/verification.routes.js';
import { VerificationService } from '../../modules/verification/verification.service.js';
import { DisabledStorageProvider } from '../../providers/storage/storage.provider.js';
import { BadRequestError, ConflictError } from '../../shared/errors/app-error.js';

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const PASSENGER_ID = '22222222-2222-4222-8222-222222222222';
const SUPPORT_ID = '33333333-3333-4333-8333-333333333333';
const DRIVER_PROFILE_ID = '44444444-4444-4444-8444-444444444444';
const AGENCY_A_ID = '55555555-5555-4555-8555-555555555555';
const CASE_ID = '66666666-6666-4666-8666-666666666666';
const STORAGE_ID = '77777777-7777-4777-8777-777777777777';
const DOC_DL_ID = '88888888-8888-4888-8888-888888888888';

function makeSessionResolver(): SessionResolver {
  return (headers) => {
    const auth = headers.authorization;
    if (auth === 'Bearer admin') {
      return Promise.resolve({
        user: {
          id: ADMIN_ID,
          email: 'admin@ishaara.local',
          emailVerified: true,
          name: 'Platform Admin',
          phoneNumber: null,
          phoneNumberVerified: false,
          globalRole: GlobalRole.PASSENGER,
          accountStatus: AccountStatus.ACTIVE,
          isActive: true,
          // Explicit test of AdminRoleAssignment without legacy isPlatformReviewer flag
          isPlatformReviewer: false,
          platformRoles: [PlatformRole.PLATFORM_ADMIN],
        },
        session: {
          id: 'sess-admin',
          userId: ADMIN_ID,
          expiresAt: new Date(Date.now() + 60_000),
          token: 'tok-admin',
        },
      });
    }

    if (auth === 'Bearer support') {
      return Promise.resolve({
        user: {
          id: SUPPORT_ID,
          email: 'support@ishaara.local',
          emailVerified: true,
          name: 'Support Agent',
          phoneNumber: null,
          phoneNumberVerified: false,
          globalRole: GlobalRole.PASSENGER,
          accountStatus: AccountStatus.ACTIVE,
          isActive: true,
          isPlatformReviewer: false,
          platformRoles: [PlatformRole.SUPPORT_AGENT],
        },
        session: {
          id: 'sess-support',
          userId: SUPPORT_ID,
          expiresAt: new Date(Date.now() + 60_000),
          token: 'tok-support',
        },
      });
    }

    if (auth === 'Bearer passenger') {
      return Promise.resolve({
        user: {
          id: PASSENGER_ID,
          email: 'passenger@ishaara.local',
          emailVerified: true,
          name: 'Passenger User',
          phoneNumber: null,
          phoneNumberVerified: false,
          globalRole: GlobalRole.PASSENGER,
          accountStatus: AccountStatus.ACTIVE,
          isActive: true,
          isPlatformReviewer: false,
          platformRoles: [],
        },
        session: {
          id: 'sess-passenger',
          userId: PASSENGER_ID,
          expiresAt: new Date(Date.now() + 60_000),
          token: 'tok-passenger',
        },
      });
    }

    return Promise.resolve(null);
  };
}

describe('Admin Driver Verification API, RBAC, Document Summary & Resubmission Flows', () => {
  const app = createApp({
    mountBetterAuth: false,
    sessionResolver: makeSessionResolver(),
    checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
    checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('masks phone numbers and summarizes uploaded/missing/rejected documents accurately', () => {
    expect(maskPhoneNumber('+919876543210')).toBe('+91******3210');
    expect(maskPhoneNumber('9876543210')).toBe('******3210');
    expect(maskPhoneNumber(null)).toBeNull();

    const now = new Date();
    const older = new Date(now.getTime() - 10_000);
    const summary = summarizeCaseDocuments([
      // Older rejected DRIVING_LICENCE superseded by newer UPLOADED submission
      {
        documentType: DocumentType.DRIVING_LICENCE,
        status: WorkflowVerificationStatus.RESUBMISSION_REQUIRED,
        createdAt: older,
        storageObject: { uploadStatus: StorageUploadStatus.UPLOADED },
      },
      {
        documentType: DocumentType.DRIVING_LICENCE,
        status: WorkflowVerificationStatus.PENDING_REVIEW,
        createdAt: now,
        storageObject: { uploadStatus: StorageUploadStatus.UPLOADED },
      },
    ]);

    expect(summary.submittedCount).toBe(1);
    expect(summary.requiredCount).toBe(2);
    expect(summary.missingCount).toBe(1);
    expect(summary.missingRequiredTypes).toEqual([DocumentType.IDENTITY_CARD]);
    expect(summary.rejectedCount).toBe(0);
  });

  it('enforces RBAC (401/403) and allows authorized PLATFORM_ADMIN to list, inspect, and review drivers', async () => {
    const unauthRes = await request(app).get('/api/v1/admin/verifications/drivers');
    expect(unauthRes.status).toBe(401);

    const passengerRes = await request(app)
      .get('/api/v1/admin/verifications/drivers')
      .set('Authorization', 'Bearer passenger');
    expect(passengerRes.status).toBe(403);

    const supportRes = await request(app)
      .get('/api/v1/admin/verifications/drivers')
      .set('Authorization', 'Bearer support');
    expect(supportRes.status).toBe(403);

    const listSpy = vi
      .spyOn(adminDriverVerificationService, 'listDriverVerifications')
      .mockResolvedValueOnce({
        items: [
          {
            driverProfileId: DRIVER_PROFILE_ID,
            userId: PASSENGER_ID,
            caseId: CASE_ID,
            fullName: 'Ramesh Driver',
            email: 'ramesh@ishaara.test',
            maskedPhoneNumber: '+91******4321',
            profileImage: null,
            driverType: DriverCategory.AGENCY,
            agencyId: AGENCY_A_ID,
            agencyName: 'City Shuttle Travels',
            agencyApprovalStatus: 'PENDING',
            submittedAt: '2026-12-16T08:00:00.000Z',
            reviewedAt: null,
            workflowStatus: WorkflowVerificationStatus.PENDING_REVIEW,
            onboardingStatus: 'DOCUMENTS_SUBMITTED',
            verificationStatus: 'PENDING',
            isPlatformApproved: false,
            accountStatus: AccountStatus.ACTIVE,
            isUserActive: true,
            documentSummary: {
              submittedCount: 2,
              requiredCount: 2,
              missingCount: 0,
              rejectedCount: 0,
              resubmissionCount: 0,
              uploadedTypes: [DocumentType.IDENTITY_CARD, DocumentType.DRIVING_LICENCE],
              missingRequiredTypes: [],
            },
          },
        ],
        total: 1,
        summary: {
          totalApplications: 1,
          pendingReview: 1,
          underReview: 0,
          approved: 0,
          rejected: 0,
          resubmissionRequested: 0,
          suspended: 0,
        },
      });

    const adminListRes = await request(app)
      .get(
        '/api/v1/admin/verifications/drivers?status=PENDING_REVIEW&driverType=AGENCY&search=Ramesh&page=1&limit=10',
      )
      .set('Authorization', 'Bearer admin');
    expect(adminListRes.status).toBe(200);
    expect(adminListRes.body.data).toHaveLength(1);
    expect(adminListRes.body.data[0].driverType).toBe('AGENCY');
    expect(adminListRes.body.data[0].agencyName).toBe('City Shuttle Travels');
    expect(adminListRes.body.meta.pagination.total).toBe(1);
    expect(adminListRes.body.meta.summary.pendingReview).toBe(1);
    expect(listSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 1,
        limit: 10,
        status: WorkflowVerificationStatus.PENDING_REVIEW,
        driverType: DriverCategory.AGENCY,
        search: 'Ramesh',
      }),
    );

    // Rejection requires a valid reason (Zod validation returns 422)
    const invalidReject = await request(app)
      .post(`/api/v1/admin/verifications/drivers/${DRIVER_PROFILE_ID}/reject`)
      .set('Authorization', 'Bearer admin')
      .send({ reason: 'No' });
    expect(invalidReject.status).toBe(422);

    // Approval handles eligibility/conflict errors cleanly
    vi.spyOn(adminDriverVerificationService, 'transitionByDriverProfile').mockRejectedValueOnce(
      new BadRequestError('Missing required docs', [], 'MISSING_REQUIRED_DOCUMENTS'),
    );
    const missingDocsApprove = await request(app)
      .post(`/api/v1/admin/verifications/drivers/${DRIVER_PROFILE_ID}/approve`)
      .set('Authorization', 'Bearer admin')
      .send({ notes: 'Checking docs' });
    expect(missingDocsApprove.status).toBe(400);
    expect(missingDocsApprove.body.error.code).toBe('MISSING_REQUIRED_DOCUMENTS');

    // Targeted resubmission passes documentIds through cleanly
    const transitionSpy = vi
      .spyOn(adminDriverVerificationService, 'transitionByDriverProfile')
      .mockResolvedValueOnce({
        id: CASE_ID,
        ownerType: DocumentOwnerType.DRIVER,
        driverProfileId: DRIVER_PROFILE_ID,
        agencyId: AGENCY_A_ID,
        vehicleId: null,
        status: WorkflowVerificationStatus.RESUBMISSION_REQUIRED,
        submittedByUserId: PASSENGER_ID,
        submittedAt: new Date(),
        reviewerId: ADMIN_ID,
        reviewedAt: new Date(),
        rejectionReason: null,
        resubmissionNotes: 'Upload a clearer licence scan',
        documents: [],
        reviewHistory: [],
      });

    const resubRes = await request(app)
      .post(`/api/v1/admin/verifications/drivers/${DRIVER_PROFILE_ID}/request-resubmission`)
      .set('Authorization', 'Bearer admin')
      .send({
        reason: 'Upload a clearer licence scan',
        documentIds: [DOC_DL_ID],
      });
    expect(resubRes.status).toBe(200);
    expect(resubRes.body.data.status).toBe(WorkflowVerificationStatus.RESUBMISSION_REQUIRED);
    expect(transitionSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        driverProfileId: DRIVER_PROFILE_ID,
        targetStatus: WorkflowVerificationStatus.RESUBMISSION_REQUIRED,
        reason: 'Upload a clearer licence scan',
        documentIds: [DOC_DL_ID],
      }),
    );

    // Duplicate transition conflict maps cleanly to 409
    vi.spyOn(adminDriverVerificationService, 'transitionByDriverProfile').mockRejectedValueOnce(
      new ConflictError(
        'Invalid verification status transition from APPROVED to APPROVED',
        'INVALID_VERIFICATION_TRANSITION',
      ),
    );
    const dupApprove = await request(app)
      .post(`/api/v1/admin/verifications/drivers/${DRIVER_PROFILE_ID}/approve`)
      .set('Authorization', 'Bearer admin')
      .send({});
    expect(dupApprove.status).toBe(409);
  });

  it('grants PLATFORM_ADMIN (via AdminRoleAssignment with isPlatformReviewer=false) access to case details and blocks unauthorized cross-agency document download', async () => {
    const authUser = {
      id: ADMIN_ID,
      email: 'admin@ishaara.local',
      emailVerified: true,
      name: 'Platform Admin',
      phoneNumber: null,
      phoneNumberVerified: false,
      globalRole: GlobalRole.PASSENGER,
      accountStatus: AccountStatus.ACTIVE,
      isActive: true,
      isPlatformReviewer: false,
      platformRoles: [PlatformRole.PLATFORM_ADMIN],
    };

    let isAdminAuth = true;
    const routerApp = express();
    routerApp.use(express.json());
    const authMw = createRequireAuth(() =>
      Promise.resolve({
        user: isAdminAuth
          ? authUser
          : {
              ...authUser,
              id: '99999999-9999-4999-8999-999999999999',
              platformRoles: [],
            },
        session: {
          id: 'sess-1',
          userId: ADMIN_ID,
          expiresAt: new Date(Date.now() + 60_000),
          token: 'tok-1',
        },
      }),
    );

    const mockStorage = Object.assign(new DisabledStorageProvider(), {
      name: 'mock-s3',
      createPresignedDownloadUrl: () =>
        Promise.resolve({
          url: 'https://storage.example/signed-copy',
          key: 'private/drivers/doc.pdf',
          expiresInSeconds: 180,
        }),
    });

    const docsService = new DocumentsService(
      {
        canUploadForScope: () => Promise.resolve({ authorized: false, resolvedOwnerId: '' }),
        createPendingStorageObject: () => Promise.reject(new Error('not used')),
        findStorageObjectById: () =>
          Promise.resolve({
            storageObject: {
              id: STORAGE_ID,
              objectKey: 'private/drivers/doc.pdf',
              bucket: 'ishaara-private',
              ownerUserId: PASSENGER_ID,
              mimeType: 'application/pdf',
              fileExtension: '.pdf',
              sizeBytes: 1024,
              uploadStatus: StorageUploadStatus.UPLOADED,
              uploadedAt: new Date(),
            },
            documentRecord: {
              ownerType: DocumentOwnerType.DRIVER,
              ownerUserId: PASSENGER_ID,
              agencyId: AGENCY_A_ID,
              vehicleId: null,
            },
          }),
        markUploaded: () => Promise.reject(new Error('not used')),
        isAgencyManagerOrOwner: () => Promise.resolve(false),
      },
      () => mockStorage,
    );

    const verifService = new VerificationService({
      findCaseById: () =>
        Promise.resolve({
          id: CASE_ID,
          ownerType: DocumentOwnerType.DRIVER,
          driverProfileId: DRIVER_PROFILE_ID,
          agencyId: AGENCY_A_ID,
          vehicleId: null,
          status: WorkflowVerificationStatus.PENDING_REVIEW,
          submittedByUserId: PASSENGER_ID,
          submittedAt: new Date(),
          reviewerId: null,
          reviewedAt: null,
          rejectionReason: null,
          resubmissionNotes: null,
          documents: [],
          reviewHistory: [],
        }),
      canUserViewCase: () => Promise.resolve(false),
      transitionCase: () => Promise.reject(new Error('not used')),
    });

    routerApp.use(
      '/api/v1/documents',
      createDocumentsRouter({ authMiddleware: authMw, documentsService: docsService }),
    );
    routerApp.use(
      '/api/v1/verification',
      createVerificationRouter({ authMiddleware: authMw, verificationService: verifService }),
    );
    routerApp.use(errorHandler);

    // PLATFORM_ADMIN succeeds on both case read and download URL even with isPlatformReviewer=false
    const adminCaseRes = await request(routerApp).get(`/api/v1/verification/cases/${CASE_ID}`);
    expect(adminCaseRes.status).toBe(200);

    const adminDlRes = await request(routerApp).get(`/api/v1/documents/${STORAGE_ID}/download-url`);
    expect(adminDlRes.status).toBe(200);
    expect(adminDlRes.body.data.downloadUrl).toContain('signed-copy');

    // Other agency / non-admin user is denied with 403
    isAdminAuth = false;
    const outsiderCaseRes = await request(routerApp).get(`/api/v1/verification/cases/${CASE_ID}`);
    expect(outsiderCaseRes.status).toBe(403);

    const outsiderDlRes = await request(routerApp).get(
      `/api/v1/documents/${STORAGE_ID}/download-url`,
    );
    expect(outsiderDlRes.status).toBe(403);
    expect(outsiderDlRes.body.error.code).toBe('DOCUMENT_ACCESS_DENIED');
  });
});
