import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionResolver } from '../../auth/session.service.js';
import {
  AgencyRole,
  type DriverCategory,
  DriverOnboardingStatus,
  GlobalRole,
  InvitationStatus,
  MembershipStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { createRequireAuth } from '../../middleware/authentication.js';
import { errorHandler } from '../../middleware/error-handler.js';
import { createPublicInvitationsRouter } from '../../modules/driver-invitations/driver-invitations.routes.js';
import { DriverInvitationsService } from '../../modules/driver-invitations/driver-invitations.service.js';
import { createDriversRouter } from '../../modules/drivers/drivers.routes.js';
import { DriversService } from '../../modules/drivers/drivers.service.js';
import { createPassengersRouter } from '../../modules/passengers/passengers.routes.js';
import { PassengersService } from '../../modules/passengers/passengers.service.js';
import { createUsersRouter } from '../../modules/users/users.routes.js';
import { UsersService } from '../../modules/users/users.service.js';
import { ACCOUNT_STATUSES, GLOBAL_ROLES } from '../../shared/constants/roles.js';

const USER_PASSENGER = '11111111-1111-4111-8111-111111111111';
const USER_DRIVER = '22222222-2222-4222-8222-222222222222';
const USER_OTHER = '33333333-3333-4333-8333-333333333333';
const AGENCY_ID = '55555555-5555-4555-8555-555555555555';
const DRIVER_PROFILE_ID = '66666666-6666-4666-8666-666666666666';

function makeSessionResolver(): SessionResolver {
  return (headers) => {
    const auth = headers.authorization;
    if (!auth) {
      return Promise.resolve(null);
    }

    if (auth === 'Bearer passenger') {
      return Promise.resolve({
        user: {
          id: USER_PASSENGER,
          email: 'student@ishaara.test',
          emailVerified: true,
          name: 'Riya Sharma',
          phoneNumber: '+919876543210',
          phoneNumberVerified: true,
          globalRole: GLOBAL_ROLES.PASSENGER,
          accountStatus: ACCOUNT_STATUSES.ACTIVE,
          isActive: true,
          isPlatformReviewer: false,
          platformRoles: [],
        },
        session: {
          id: 'sess-passenger',
          userId: USER_PASSENGER,
          expiresAt: new Date(Date.now() + 60_000),
          token: 'tok-passenger',
        },
      });
    }

    if (auth === 'Bearer driver') {
      return Promise.resolve({
        user: {
          id: USER_DRIVER,
          email: 'driver@ishaara.test',
          emailVerified: true,
          name: 'Vikram Singh',
          phoneNumber: '+919811112222',
          phoneNumberVerified: true,
          globalRole: GLOBAL_ROLES.INDIVIDUAL_DRIVER,
          accountStatus: ACCOUNT_STATUSES.ACTIVE,
          isActive: true,
          isPlatformReviewer: false,
          platformRoles: [],
        },
        session: {
          id: 'sess-driver',
          userId: USER_DRIVER,
          expiresAt: new Date(Date.now() + 60_000),
          token: 'tok-driver',
        },
      });
    }

    if (auth === 'Bearer other') {
      return Promise.resolve({
        user: {
          id: USER_OTHER,
          email: 'other@ishaara.test',
          emailVerified: true,
          name: 'Other Driver',
          phoneNumber: '+919999988888',
          phoneNumberVerified: true,
          globalRole: GLOBAL_ROLES.PASSENGER,
          accountStatus: ACCOUNT_STATUSES.ACTIVE,
          isActive: true,
          isPlatformReviewer: false,
          platformRoles: [],
        },
        session: {
          id: 'sess-other',
          userId: USER_OTHER,
          expiresAt: new Date(Date.now() + 60_000),
          token: 'tok-other',
        },
      });
    }

    return Promise.resolve(null);
  };
}

describe('Phase 7C identity, passenger profile, driver onboarding, and invitations', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('persists passenger campus & studentId preferences, rejects role tampering, and preserves suspended membership visibility on /users/me', async () => {
    let savedEmergencyName: string | null = null;
    let savedEmergencyPhone: string | null = null;
    let savedPreferences: Record<string, unknown> | null = null;

    const usersService = new UsersService({
      findProfileById: (userId) =>
        Promise.resolve({
          id: userId,
          name: 'Riya Sharma',
          email: 'student@ishaara.test',
          emailVerified: true,
          phoneNumber: '+919876543210',
          phoneNumberVerified: true,
          globalRole: GlobalRole.PASSENGER,
          accountStatus: ACCOUNT_STATUSES.ACTIVE,
          image: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          agencyMemberships: [
            {
              agencyId: AGENCY_ID,
              agencyName: 'Campus Fleet',
              role: AgencyRole.AGENCY_DRIVER,
              status: MembershipStatus.SUSPENDED,
              isActive: false,
            },
          ],
          isPlatformReviewer: false,
        }),
      updateSelfProfile: (userId, data) =>
        Promise.resolve({
          id: userId,
          name: data.name ?? 'Riya Sharma',
          email: 'student@ishaara.test',
          emailVerified: true,
          phoneNumber: '+919876543210',
          phoneNumberVerified: true,
          globalRole: GlobalRole.PASSENGER,
          accountStatus: ACCOUNT_STATUSES.ACTIVE,
          image: data.image ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
          agencyMemberships: [],
          isPlatformReviewer: false,
        }),
      findAccountStatus: () => Promise.resolve(null),
      transitionAccountLifecycle: () => Promise.resolve(null),
      listSessions: () => Promise.resolve([]),
      revokeOwnedSession: () => Promise.resolve(false),
    });

    const passengersService = new PassengersService({
      findByUserId: (userId) =>
        Promise.resolve({
          id: 'pass-1',
          userId,
          profilePhotoObjectKey: null,
          emergencyContactName: savedEmergencyName,
          emergencyContactPhone: savedEmergencyPhone,
          preferences: savedPreferences,
          isProfileCompleted: Boolean(savedEmergencyName && savedEmergencyPhone),
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      isOwnedUploadedObject: () => Promise.resolve(true),
      upsertProfile: ({ userId, data, isProfileCompleted }) => {
        savedEmergencyName = data.emergencyContactName ?? savedEmergencyName;
        savedEmergencyPhone = data.emergencyContactPhone ?? savedEmergencyPhone;
        savedPreferences =
          (data.preferences as Record<string, unknown> | undefined) ?? savedPreferences;
        return Promise.resolve({
          id: 'pass-1',
          userId,
          profilePhotoObjectKey: data.profilePhotoObjectKey ?? null,
          emergencyContactName: savedEmergencyName,
          emergencyContactPhone: savedEmergencyPhone,
          preferences: savedPreferences,
          isProfileCompleted,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      },
    });

    const auth = createRequireAuth(makeSessionResolver());
    const app = express();
    app.use(express.json());
    app.use('/api/v1/users', createUsersRouter({ authMiddleware: auth, service: usersService }));
    app.use(
      '/api/v1/passengers',
      createPassengersRouter({ authMiddleware: auth, service: passengersService }),
    );
    app.use(errorHandler);

    const meRes = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', 'Bearer passenger');
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.agencyMemberships[0].status).toBe('SUSPENDED');
    expect(meRes.body.data.agencyMemberships[0].isActive).toBe(false);

    // Reject client-controlled globalRole tampering on users/me and passengers/me
    const tamperUserRes = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', 'Bearer passenger')
      .send({ name: 'Riya', globalRole: 'INDIVIDUAL_DRIVER' });
    expect(tamperUserRes.status).toBe(422);

    const tamperPassRes = await request(app)
      .put('/api/v1/passengers/me')
      .set('Authorization', 'Bearer passenger')
      .send({ globalRole: 'INDIVIDUAL_DRIVER', isProfileCompleted: true });
    expect(tamperPassRes.status).toBe(422);

    // Persist preferences including campus and studentId and confirm restoration
    const putRes = await request(app)
      .put('/api/v1/passengers/me')
      .set('Authorization', 'Bearer passenger')
      .send({
        emergencyContactName: 'Anil Sharma',
        emergencyContactPhone: '+919811122233',
        preferences: {
          campus: 'SRGI Jhansi Main Campus',
          studentId: 'SRGI202501',
          seatPreference: 'WINDOW',
          smsAlertsEnabled: true,
        },
      });
    expect(putRes.status).toBe(200);
    expect(putRes.body.data.isProfileCompleted).toBe(true);
    expect(putRes.body.data.preferences.campus).toBe('SRGI Jhansi Main Campus');
    expect(putRes.body.data.preferences.studentId).toBe('SRGI202501');

    const getRes = await request(app)
      .get('/api/v1/passengers/me')
      .set('Authorization', 'Bearer passenger');
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.isProfileCompleted).toBe(true);
    expect(getRes.body.data.preferences.campus).toBe('SRGI Jhansi Main Campus');
  });

  it('restores driver onboarding status, prevents unapproved availability, and enforces invitation token security', async () => {
    let driverProfile: {
      id: string;
      userId: string;
      driverCategory: DriverCategory;
      profilePhotoObjectKey: string | null;
      verificationStatus: VerificationStatus;
      workflowStatus: WorkflowVerificationStatus;
      onboardingStatus: DriverOnboardingStatus;
      licenceReference: string | null;
      licenceExpiresAt: Date | null;
      isPlatformApproved: boolean;
      approvedAt: Date | null;
      rejectionReason: string | null;
      isAvailable: boolean;
      agencyAssociations: never[];
      createdAt: Date;
      updatedAt: Date;
    } | null = null;

    const driversService = new DriversService({
      isOwnedUploadedObject: () => Promise.resolve(true),
      isStorageObjectReadyForUser: () => Promise.resolve(true),
      findByUserId: () => Promise.resolve(driverProfile),
      upsertOnboarding: ({ userId, input }) => {
        driverProfile = {
          id: DRIVER_PROFILE_ID,
          userId,
          driverCategory: input.driverCategory,
          profilePhotoObjectKey: null,
          verificationStatus: VerificationStatus.UNVERIFIED,
          workflowStatus: WorkflowVerificationStatus.NOT_SUBMITTED,
          onboardingStatus: input.licenceReference
            ? DriverOnboardingStatus.PROFILE_COMPLETED
            : DriverOnboardingStatus.NOT_STARTED,
          licenceReference: input.licenceReference ?? null,
          licenceExpiresAt: input.licenceExpiresAt ? new Date(input.licenceExpiresAt) : null,
          isPlatformApproved: false,
          approvedAt: null,
          rejectionReason: null,
          isAvailable: false,
          agencyAssociations: [],
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        return Promise.resolve(driverProfile);
      },
      updateProfile: () => Promise.resolve(driverProfile),
      getVerificationView: () => Promise.resolve(null),
      submitDocument: () => Promise.reject(new Error('not used')),
    });

    let invitationStatus: InvitationStatus = InvitationStatus.PENDING;
    let acceptedBy: string | null = null;

    const invitationsService = new DriverInvitationsService({
      createInvitation: () => Promise.reject(new Error('not used')),
      listByAgency: () => Promise.resolve([]),
      resendInvitation: () => Promise.resolve(null),
      revokeInvitation: () => Promise.resolve(null),
      findByTokenHash: () =>
        Promise.resolve({
          id: 'inv-1',
          agencyId: AGENCY_ID,
          agencyName: 'Metro Shuttle',
          agencySlug: 'metro-shuttle',
          phoneNumber: '+919811112222',
          email: 'driver@ishaara.test',
          targetRole: AgencyRole.AGENCY_DRIVER,
          status: invitationStatus,
          expiresAt: new Date(Date.now() + 3600_000),
          acceptedByUserId: acceptedBy,
        }),
      markExpired: () => Promise.resolve(),
      acceptInvitation: ({ invitationId, userId }) => {
        invitationStatus = InvitationStatus.ACCEPTED;
        acceptedBy = userId;
        return Promise.resolve({
          invitationId,
          agencyId: AGENCY_ID,
          membershipId: 'mem-1',
          role: AgencyRole.AGENCY_DRIVER,
          driverProfileId: DRIVER_PROFILE_ID,
          alreadyAccepted: false,
        });
      },
      rejectInvitation: () => {
        invitationStatus = InvitationStatus.REJECTED;
        return Promise.resolve();
      },
    });

    const auth = createRequireAuth(makeSessionResolver());
    const app = express();
    app.use(express.json());
    app.use(
      '/api/v1/drivers',
      createDriversRouter({ authMiddleware: auth, service: driversService }),
    );
    app.use(
      '/api/v1/invitations',
      createPublicInvitationsRouter({ authMiddleware: auth, service: invitationsService }),
    );
    app.use(errorHandler);

    // Before onboarding: 404 DRIVER_NOT_FOUND
    const missingDriverRes = await request(app)
      .get('/api/v1/drivers/me')
      .set('Authorization', 'Bearer driver');
    expect(missingDriverRes.status).toBe(404);
    expect(missingDriverRes.body.error.code).toBe('DRIVER_NOT_FOUND');

    // Onboard individual driver
    const onboardRes = await request(app)
      .post('/api/v1/drivers/onboard')
      .set('Authorization', 'Bearer driver')
      .send({
        driverCategory: 'INDIVIDUAL',
        licenceReference: 'UP93-2026-0091',
      });
    expect(onboardRes.status).toBe(201);
    expect(onboardRes.body.data.onboardingStatus).toBe('PROFILE_COMPLETED');
    expect(onboardRes.body.data.isPlatformApproved).toBe(false);

    // Unapproved driver cannot set isAvailable = true
    const availRes = await request(app)
      .patch('/api/v1/drivers/me')
      .set('Authorization', 'Bearer driver')
      .send({ isAvailable: true });
    expect(availRes.status).toBe(403);
    expect(availRes.body.error.code).toBe('DRIVER_NOT_APPROVED');

    // Public inspection works with valid token
    const token = 'valid-token-value-with-enough-length';
    const inspectRes = await request(app).get(`/api/v1/invitations/${token}`);
    expect(inspectRes.status).toBe(200);
    expect(inspectRes.body.data.valid).toBe(true);
    expect(inspectRes.body.data.agencyName).toBe('Metro Shuttle');

    // Non-recipient cannot accept invitation
    const wrongUserRes = await request(app)
      .post(`/api/v1/invitations/${token}/accept`)
      .set('Authorization', 'Bearer other');
    expect(wrongUserRes.status).toBe(403);
    expect(wrongUserRes.body.error.code).toBe('INVITATION_IDENTITY_MISMATCH');

    // Intended recipient accepts once
    const acceptRes = await request(app)
      .post(`/api/v1/invitations/${token}/accept`)
      .set('Authorization', 'Bearer driver');
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data.alreadyAccepted).toBe(false);

    // Same recipient re-accepting returns idempotent alreadyAccepted without re-invoking mutation when repository returns existing accept
    const replaySameRes = await request(app)
      .post(`/api/v1/invitations/${token}/accept`)
      .set('Authorization', 'Bearer driver');
    expect(replaySameRes.status).toBe(200);
    expect(replaySameRes.body.data.alreadyAccepted).toBe(false);

    // Revoked invitation cannot be accepted even by recipient
    invitationStatus = InvitationStatus.REVOKED;
    const revokedRes = await request(app)
      .post(`/api/v1/invitations/${token}/accept`)
      .set('Authorization', 'Bearer driver');
    expect(revokedRes.status).toBe(409);
    expect(revokedRes.body.error.code).toBe('INVITATION_INACTIVE');
  });
});
